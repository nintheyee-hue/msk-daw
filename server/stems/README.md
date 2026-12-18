# Cloud stem separation (server)

The server half of **Extract stems → Cloud**. It runs HTDemucs on a serverless GPU so the model's
weights never ship to anyone's machine, and it only works for a signed-in account with an active
licence. The desktop client half is already in the app ([`app/src/stems_actions.rs`](../../app/src/stems_actions.rs),
module *Cloud separation*); it stays dormant until a build is pointed at a deployed endpoint.

This runs on [Modal](https://modal.com) (A10G GPU, scale-to-zero — you pay per second of
separation, nothing while idle). Returned stems are stored in your existing Cloudflare **R2**
bucket and handed back as short-lived presigned URLs.

## What it speaks

```
POST  https://<app>.modal.run/?stems=drums,bass,other,vocals&sr=44100
  Authorization: Bearer <account access token>     # the Supabase session JWT the app holds
  Content-Type:  audio/wav                          # 16-bit PCM stereo, the clip's region
200 -> { "stems": [ { "id": "drums", "url": "https://…/drums.wav" }, … ] }
4xx/5xx -> { "error": "…" }
```

Before any GPU work it validates the JWT against Supabase Auth and confirms the account has an
active, unexpired licence (`activations` → `licenses`, service role). The per-device seat limit is
enforced by the app at activation; the endpoint only gates on "is this a paying account".

## One-time setup

1. **Install Modal and sign in**
   ```sh
   pip install modal
   modal token new
   ```

2. **Create the two secrets** (nothing goes in the repo). Use the *publishable* anon key and the
   *service-role* key from your Supabase project (Settings → API), and your R2 S3 credentials
   (Cloudflare → R2 → Manage R2 API Tokens, plus the bucket name and account id):
   ```sh
   modal secret create infinite-supabase \
     SUPABASE_URL=https://aswwqjqtnspthkgeextf.supabase.co \
     SUPABASE_ANON_KEY=sb_publishable_… \
     SUPABASE_SERVICE_KEY=…service-role-key…

   modal secret create infinite-r2 \
     R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=infinite-stems
   ```
   The service-role key is powerful — it lives only in the Modal secret, never in the app, the
   repo, or chat.

3. **Deploy**
   ```sh
   modal deploy server/stems/modal_app.py
   ```
   Modal prints the endpoint URL, e.g. `https://yourname--infinite-stems-separate.modal.run`.

4. **Point the official build at it.** Set the env var at build time (locally or in CI) so it is
   baked into the app:
   ```sh
   SYNKOPA_STEMS_CLOUD_URL="https://yourname--infinite-stems-separate.modal.run" cargo build --release
   ```
   A build without this var never offers the Local/Cloud toggle and only separates locally — so
   open-source and from-source builds are unaffected.

## Trying it without the app

```sh
# a signed-in session's access token (from the app, or a Supabase sign-in call)
TOKEN="eyJ…"
curl -s -X POST "https://<app>.modal.run/?stems=vocals,drums&sr=44100" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: audio/wav" \
  --data-binary @region.wav
# -> {"stems":[{"id":"drums","url":"https://…"},{"id":"vocals","url":"https://…"}]}
```

## Cost and tuning

- **GPU**: `A10G` separates a few minutes of audio in seconds; a full 30-minute clip (the app's
  cap) in a minute or two. Change `gpu="A10G"` in [`modal_app.py`](modal_app.py) for a bigger card.
- **Idle**: `scaledown_window=60` keeps a warm container for 60 s after a job; raise it to cut cold
  starts if separations come in bursts, at the cost of idle GPU time. The HTDemucs weights are baked
  into the image, so a cold start only pays for container boot, not a model download.
- **R2 lifecycle**: stems sit under `stems/<random>/…`; add an R2 lifecycle rule to delete objects
  older than a day — the presigned URLs expire after an hour and the app downloads them at once.

## Updating the model

[`modal_app.py`](modal_app.py) pins `demucs==4.0.1` and the HTDemucs weights. To move to a newer
separator, bump the pins and `MODEL_NAME`, keep the four stem ids (`drums, bass, other, vocals`) in
the same order as `STEMS` in [`app/src/stems_actions.rs`](../../app/src/stems_actions.rs), and
redeploy.
