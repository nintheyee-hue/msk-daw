"""Cloud stem separation for Infinite Audios — the server half of "Extract stems → Cloud".

A serverless GPU worker on Modal (https://modal.com) that runs HTDemucs so the model's weights
never ship to the user's machine (that is the whole point: a from-source build can strip a client
check, but it cannot reach a model it does not have). It speaks the exact protocol the desktop app
expects — see `app/src/stems_actions.rs`, module "Cloud separation":

    POST  https://<this-app>.modal.run/?stems=drums,bass,other,vocals&sr=44100
      Authorization: Bearer <account access token>     (the Supabase session JWT the app holds)
      Content-Type:  audio/wav                          (16-bit PCM stereo — the clip's region)
    200 -> { "stems": [ { "id": "drums", "url": "https://…/drums.wav" }, … ] }
    4xx/5xx -> { "error": "…" }                          (shown to the user, verbatim-ish)

The URL this endpoint is deployed at is what you bake into the official build as
`SYNKOPA_STEMS_CLOUD_URL` (see server/stems/README.md). Builds without it never offer the toggle.

Before any GPU work the worker verifies the caller: it validates the JWT against Supabase Auth and
then confirms, with the service-role key, that the account has an *active, unexpired* licence
(the per-device seat limit is enforced by the app at activation; here we only gate on "is this a
paying account"). An unverified or unlicensed caller gets 401/403 and no compute is spent.

Deploy:   modal deploy server/stems/modal_app.py
Secrets:  modal secret create infinite-supabase  SUPABASE_URL=… SUPABASE_ANON_KEY=… SUPABASE_SERVICE_KEY=…
          modal secret create infinite-r2        R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=…
Nothing secret lives in this file or the repo.
"""

from __future__ import annotations

import io
import json
import os
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone

import modal
from fastapi import Request, Response  # ships with the `modal` client, so `modal deploy` has it

# HTDemucs's four stems, in the model's own order. Must match STEMS in app/src/stems_actions.rs.
STEMS = ("drums", "bass", "other", "vocals")

# A ceiling on the upload so a bad caller can't tie up a GPU: ~30 min of 16-bit stereo at 48 kHz is
# ~330 MB, which is also the app's own clip cap (STEMS_MAX_S). Anything larger is refused with 413.
MAX_UPLOAD_BYTES = 360 * 1024 * 1024

# How long the download URLs we hand back stay valid. The app fetches them immediately.
URL_TTL_S = 60 * 60

MODEL_NAME = "htdemucs"


def _download_model() -> None:
    """Bake the HTDemucs weights into the image so cold starts don't fetch them."""
    from demucs.pretrained import get_model

    get_model(MODEL_NAME)


# Torch + demucs from the CUDA wheels; ffmpeg for torchaudio's decode path; boto3 for R2 (S3 API).
# numpy pinned <2 to stay ABI-compatible with this torch. Bump deliberately, then redeploy.
image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install("torch==2.1.2", "torchaudio==2.1.2", index_url="https://download.pytorch.org/whl/cu121")
    .pip_install("demucs==4.0.1", "numpy==1.26.4", "soundfile==0.12.1", "boto3==1.34.131", "fastapi==0.111.0")
    .run_function(_download_model)
)

app = modal.App("infinite-stems")


class Refused(Exception):
    """A caller-facing failure: HTTP `status` and a short message the app shows the user."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def _supabase(path: str, *, bearer: str, apikey: str) -> object:
    """A GET against Supabase, returning parsed JSON, raising Refused(401) on an auth failure."""
    base = os.environ["SUPABASE_URL"].rstrip("/")
    req = urllib.request.Request(f"{base}{path}", headers={"Authorization": bearer, "apikey": apikey})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise Refused(401, "your sign-in could not be verified") from e
        raise Refused(502, "the licence service is unavailable; try again shortly") from e
    except Exception as e:  # noqa: BLE001 — network/DNS/timeout all mean the same to the caller
        raise Refused(502, "the licence service is unavailable; try again shortly") from e


def _require_entitled(authorization: str) -> None:
    """Raise Refused unless `authorization` is a valid session for an account with an active licence.

    Mirrors the `entitlement` Edge Function minus the device filter: the app already enforces the
    per-device seat limit at activation, so here we only need "this account currently pays".
    """
    if not authorization.lower().startswith("bearer "):
        raise Refused(401, "sign in to use cloud separation")
    anon = os.environ["SUPABASE_ANON_KEY"]
    service = os.environ["SUPABASE_SERVICE_KEY"]

    # 1) The JWT is real and names a user.
    user = _supabase("/auth/v1/user", bearer=authorization, apikey=anon)
    uid = user.get("id") if isinstance(user, dict) else None
    if not uid:
        raise Refused(401, "sign in to use cloud separation")

    # 2) That user has an activation on an active, unexpired licence (service role bypasses RLS).
    q = "/rest/v1/activations?" + urllib.parse.urlencode(
        {"user_id": f"eq.{uid}", "select": "licenses(status,expires_at)"}
    )
    rows = _supabase(q, bearer=f"Bearer {service}", apikey=service)
    now = datetime.now(timezone.utc)
    for row in rows if isinstance(rows, list) else []:
        lic = row.get("licenses") if isinstance(row, dict) else None
        if not isinstance(lic, dict) or lic.get("status") != "active":
            continue
        exp = lic.get("expires_at")
        if exp is None:
            return
        try:
            if datetime.fromisoformat(exp.replace("Z", "+00:00")) > now:
                return
        except ValueError:
            continue
    raise Refused(403, "this account has no active cloud licence")


def _separate(wav_bytes: bytes, which: list[int]) -> dict[int, bytes]:
    """Run HTDemucs on the uploaded WAV and return {stem index: float-WAV bytes} for `which`.

    The stems come back at the model's 44.1 kHz, same duration as the input; the app places them by
    time, so a sample-rate difference from the source clip is fine (the local path does the same).
    """
    import soundfile as sf
    import torch
    from demucs.apply import apply_model
    from demucs.audio import convert_audio
    from demucs.pretrained import get_model

    data, in_sr = sf.read(io.BytesIO(wav_bytes), dtype="float32", always_2d=True)  # (frames, channels)
    if data.size == 0:
        raise Refused(400, "the uploaded audio was empty")

    model = get_model(MODEL_NAME)
    model.eval()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)

    wav = torch.from_numpy(data.T.copy())  # (channels, frames), contiguous
    wav = convert_audio(wav, in_sr, model.samplerate, model.audio_channels)  # (2, n) @ 44.1 kHz

    # HTDemucs expects per-input standardisation; undo it on the way out (as demucs's own CLI does).
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std()
    if float(std) == 0.0:
        std = torch.tensor(1.0)
    wav = (wav - mean) / std

    with torch.no_grad():
        sources = apply_model(model, wav[None].to(device), split=True, overlap=0.25, progress=False)[0]
    sources = sources.cpu() * std + mean  # back on the CPU, where mean/std live  (n_sources, 2, n)

    order = list(model.sources)  # ['drums','bass','other','vocals']
    out: dict[int, bytes] = {}
    for i in which:
        src_idx = order.index(STEMS[i])
        buf = io.BytesIO()
        sf.write(buf, sources[src_idx].cpu().numpy().T, model.samplerate, subtype="FLOAT", format="WAV")
        out[i] = buf.getvalue()
    return out


def _upload_and_sign(job: str, files: dict[int, bytes]) -> list[dict[str, str]]:
    """Put each stem in R2 under an unguessable job folder and return per-stem presigned GET URLs."""
    import boto3
    from botocore.config import Config

    account = os.environ["R2_ACCOUNT_ID"]
    bucket = os.environ["R2_BUCKET"]
    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{account}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )
    stems: list[dict[str, str]] = []
    for i, body in files.items():
        key = f"stems/{job}/{STEMS[i]}.wav"
        s3.put_object(Bucket=bucket, Key=key, Body=body, ContentType="audio/wav")
        url = s3.generate_presigned_url("get_object", Params={"Bucket": bucket, "Key": key}, ExpiresIn=URL_TTL_S)
        stems.append({"id": STEMS[i], "url": url})
    return stems


@app.function(
    image=image,
    gpu="A10G",
    timeout=900,
    scaledown_window=60,  # keep a warm container 60 s after a job, then scale to zero
    secrets=[
        modal.Secret.from_name("infinite-supabase"),
        modal.Secret.from_name("infinite-r2"),
    ],
)
@modal.fastapi_endpoint(method="POST")
async def separate(request: Request):
    def err(status: int, message: str) -> Response:
        return Response(json.dumps({"error": message}), status_code=status, media_type="application/json")

    try:
        _require_entitled(request.headers.get("authorization", ""))

        want = request.query_params.get("stems", ",".join(STEMS))
        which = [i for i, s in enumerate(STEMS) if s in {w.strip().lower() for w in want.split(",") if w.strip()}]
        if not which:
            raise Refused(400, "no stems were requested")

        body = await request.body()
        if not body:
            raise Refused(400, "no audio was uploaded")
        if len(body) > MAX_UPLOAD_BYTES:
            raise Refused(413, "the clip is too long to separate in the cloud; split it first")

        files = _separate(body, which)
        stems = _upload_and_sign(uuid.uuid4().hex, files)
        return Response(json.dumps({"stems": stems}), media_type="application/json")
    except Refused as e:
        return err(e.status, e.message)
    except Exception as e:  # noqa: BLE001 — never leak a stack trace to the client
        print("stem separation failed:", repr(e))
        return err(500, "cloud stem separation failed; try again")
