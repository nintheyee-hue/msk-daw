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


def cpal_version():
    lock = open(os.path.join(ROOT, "Cargo.lock"), encoding="utf-8").read()
    m = re.search(r'name = "cpal"\nversion = "([^"]+)"\nsource = "registry', lock)
    return m.group(1) if m else None


def main():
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
