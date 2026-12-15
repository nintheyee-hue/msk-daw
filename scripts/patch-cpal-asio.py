"""Make cpal's ASIO host start only the driver Infinite Audios asks for.

cpal's ASIO device iterator loads every registered driver, in registry order, until it
reaches the one we want. A Focusrite USB ASIO driver whose interface is unplugged (or
left behind by an old Focusrite Control install) breaks that walk, and "Focusrite"
sorts before "Universal Audio", so an Apollo could never open.

This copies the cpal crate cargo already fetched into crates/vendor/cpal, filters its
driver-name list by the INFINITE_ASIO_ONLY environment variable (set by audio-io right
before it opens a device), and points [patch.crates-io] at the copy. It also exports
INFINITE_CPAL_PATCHED=1 so audio-io knows at compile time that the filter is there.

If anything does not match, it changes nothing and the build goes on with the old
behaviour (audio-io then keeps refusing opens that would walk through the Focusrite).

It also makes asio-sys build against Steinberg's ASIO SDK 2.3.5 (2026-12-10) and later: their
headers include each other by paths from the SDK's top folder ("host/pc/asiolist.h"), which
asio-sys 0.4.0 does not put on the compiler's include path. A copy in crates/vendor/asio-sys
adds that folder (for the C++ library and for bindgen); older SDKs build as before. It also
lets bindgen read a newer MSVC standard library than its clang knows (GitHub's VS 2026 image).

Run after `cargo fetch`, from the repository root, on the Windows build only.
"""

import glob
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEST = os.path.join(ROOT, "crates", "vendor", "cpal")


def warn(msg):
    print(f"::warning::patch-cpal-asio: {msg} (ASIO keeps the old driver walk)")
    sys.exit(0)


def locked_version(name):
    lock = open(os.path.join(ROOT, "Cargo.lock"), encoding="utf-8").read()
    m = re.search(r'name = "' + re.escape(name) + r'"\nversion = "([^"]+)"\nsource = "registry', lock)
    return m.group(1) if m else None


def cpal_version():
    return locked_version("cpal")


def registry_src(name, ver):
    home = os.environ.get("CARGO_HOME") or os.path.join(os.path.expanduser("~"), ".cargo")
    found = sorted(glob.glob(os.path.join(home, "registry", "src", "*", f"{name}-{ver}")))
    return found[0] if found else None


def add_patch(name, comment):
    """Point [patch.crates-io] at crates/vendor/<name> (once)."""
    entry = f'{name} = {{ path = "crates/vendor/{name}" }}'
    toml_path = os.path.join(ROOT, "Cargo.toml")
    toml = open(toml_path, encoding="utf-8").read()
    if entry in toml:
        return
    line = f"# {comment} (scripts/patch-cpal-asio.py)\n{entry}\n"
    if "[patch.crates-io]\n" in toml:
        toml = toml.replace("[patch.crates-io]\n", "[patch.crates-io]\n" + line, 1)
    else:
        toml = toml.rstrip("\n") + "\n\n[patch.crates-io]\n" + line
    with open(toml_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(toml)


def patch_asio_sys():
    """Put the ASIO SDK's top folder on asio-sys's include paths (SDK 2.3.5 needs it)."""
    ver = locked_version("asio-sys")
    src = registry_src("asio-sys", ver) if ver else None
    if not src:
        print(f"::warning::patch-cpal-asio: asio-sys {ver} source not found; ASIO SDK 2.3.5 will not build")
        return
    build_rs = os.path.join(src, "build.rs")
    text = open(build_rs, encoding="utf-8").read()
    lib_old = '.include(format!("{}/{}", cpal_asio_dir.display(), "host"))'
    gen_old = '.clang_arg(format!("-I{}/{}", cpal_asio_dir.display(), "host/pc"))'
    if text.count(lib_old) != 1 or text.count(gen_old) != 1:
        print("::warning::patch-cpal-asio: asio-sys build.rs changed; its include paths were left alone")
        return
    text = text.replace(lib_old, '.include(cpal_asio_dir)\n        ' + lib_old)
    # bindgen's clang is older than the MSVC standard library on GitHub's VS 2026 image, whose headers
    # stop it (STL1000 "expected Clang 22 or newer"); bindgen only reads declarations, so skip the check
    text = text.replace(
        gen_old,
        '.clang_arg(format!("-I{}", cpal_asio_dir.display()))\n'
        '        .clang_arg("-D_ALLOW_COMPILER_AND_STL_VERSION_MISMATCH")\n        ' + gen_old,
    )
    dest = os.path.join(ROOT, "crates", "vendor", "asio-sys")
    if os.path.exists(dest):
        shutil.rmtree(dest)
    shutil.copytree(src, dest)
    with open(os.path.join(dest, "build.rs"), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    add_patch("asio-sys", "ASIO SDK 2.3.5+: the SDK's top folder on the include path")
    print(f"patch-cpal-asio: asio-sys {ver} patched (SDK top folder on the include path)")


def main():
    # first, and on its own: without it the ASIO build fails, whatever happens to the cpal patch
    patch_asio_sys()
    ver = cpal_version()
    if not ver:
        warn("cpal not found in Cargo.lock")
    home = os.environ.get("CARGO_HOME") or os.path.join(os.path.expanduser("~"), ".cargo")
    found = sorted(glob.glob(os.path.join(home, "registry", "src", "*", f"cpal-{ver}")))
    if not found:
        warn(f"cpal-{ver} source not found under {home} (did `cargo fetch` run?)")
    src = found[0]

    dev_rs = os.path.join(src, "src", "host", "asio", "device.rs")
    text = open(dev_rs, encoding="utf-8").read()
    pat = re.compile(r"([A-Za-z_][\w.]*)\.driver_names\(\)")

    def repl(m):
        return (
            "{ let mut __inf_names: Vec<String> = " + m.group(1) + ".driver_names(); "
            'if let Ok(__inf_only) = ::std::env::var("INFINITE_ASIO_ONLY") { '
            "if !__inf_only.is_empty() { __inf_names.retain(|d| d.eq_ignore_ascii_case(&__inf_only)); } } "
            "__inf_names }"
        )

    patched, n = pat.subn(repl, text)
    if n == 0:
        warn("driver_names() call not found in cpal's asio/device.rs")

    if os.path.exists(DEST):
        shutil.rmtree(DEST)
    shutil.copytree(src, DEST)
    with open(os.path.join(DEST, "src", "host", "asio", "device.rs"), "w", encoding="utf-8", newline="\n") as f:
        f.write(patched)

    toml_path = os.path.join(ROOT, "Cargo.toml")
    toml = open(toml_path, encoding="utf-8").read()
    if 'cpal = { path = "crates/vendor/cpal" }' not in toml:
        line = '# ASIO: start only the driver audio-io names (scripts/patch-cpal-asio.py)\ncpal = { path = "crates/vendor/cpal" }\n'
        if "[patch.crates-io]\n" in toml:
            toml = toml.replace("[patch.crates-io]\n", "[patch.crates-io]\n" + line, 1)
        else:
            toml = toml.rstrip("\n") + "\n\n[patch.crates-io]\n" + line
        with open(toml_path, "w", encoding="utf-8", newline="\n") as f:
            f.write(toml)

    env = os.environ.get("GITHUB_ENV")
    if env:
        with open(env, "a", encoding="utf-8") as f:
            f.write("INFINITE_CPAL_PATCHED=1\n")
    print(f"patch-cpal-asio: cpal {ver} patched ({n} driver_names call(s) filtered)")


if __name__ == "__main__":
    main()
