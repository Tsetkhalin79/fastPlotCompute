"""Collect actual license texts from the locked normal-dependency Cargo graph."""
import json
from pathlib import Path
import re
import subprocess
import sys


def generate(root: Path, destination: Path) -> None:
    if sys.platform == "darwin":
        # Preserve the pre-Unix-release macOS metadata command until native validation is available.
        raw = subprocess.check_output(["cargo", "metadata", "--locked", "--offline", "--format-version", "1",
                                       "--manifest-path", str(root / "Cargo.toml")])
    else:
        rustc_info = subprocess.check_output(["rustc", "-vV"], text=True)
        host = next((line.removeprefix("host: ") for line in rustc_info.splitlines() if line.startswith("host: ")), None)
        if host is None:
            raise RuntimeError("Rust host target is unavailable")
        # The wheel is built for the host; filtering avoids fetching unrelated
        # target/dev crates solely to collect licenses for the native artifact.
        raw = subprocess.check_output(["cargo", "metadata", "--locked", "--offline", "--format-version", "1",
                                       "--filter-platform", host, "--manifest-path", str(root / "Cargo.toml")])
    metadata = json.loads(raw)
    packages = {p["id"]: p for p in metadata["packages"]}
    nodes = {n["id"]: n for n in metadata["resolve"]["nodes"]}
    pending = [p["id"] for p in packages.values() if p["name"] == "fastplotcompute-core"]
    seen = set()
    while pending:
        key = pending.pop()
        if key in seen:
            continue
        seen.add(key)
        pending.extend(d["pkg"] for d in nodes[key]["deps"] if any(k["kind"] is None for k in d["dep_kinds"]))
    output = ["RUST THIRD-PARTY LICENSES FOR FASTPLOTCOMPUTE NATIVE ARTIFACT", "Generated from the locked normal-dependency graph.", ""]
    for p in sorted((packages[k] for k in seen if packages[k].get("source", "") and packages[k]["source"].startswith("registry+")), key=lambda p: (p["name"], p["version"])):
        directory = Path(p["manifest_path"]).parent
        files = sorted(f for f in directory.iterdir() if f.is_file() and re.match(r"^(LICENSE|LICENCE|COPYING|NOTICE|COPYRIGHT)([.-]|$)", f.name, re.I))
        if not files:
            raise RuntimeError(f"missing license files: {p['name']}")
        output.extend(["=" * 79, f"{p['name']}@{p['version']} | {p['license']}", "=" * 79])
        for f in files:
            output.extend([f.name, f.read_text(encoding="utf-8").rstrip(), ""])
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text("\n".join(output) + "\n", encoding="utf-8")
