"""Build the native library inside the wheel, never at import time."""
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from setuptools import Distribution, setup
from setuptools.command.build_py import build_py
from wheel.bdist_wheel import bdist_wheel


class PlatformDistribution(Distribution):
    def has_ext_modules(self):
        # A wheel that may contain a native DLL must never be tagged py3-none-any.
        return True


class PlatformWheel(bdist_wheel):
    def get_tag(self):
        # The optional Rust library is a plain C ABI loaded with ctypes; it
        # does not import or link to CPython's extension-module ABI.
        _, _, platform_tag = super().get_tag()
        return "py3", "none", platform_tag


class Native(build_py):
    def run(self):
        super().run()
        root = Path(__file__).resolve().parent
        subprocess.run(["cargo", "build", "--release", "--locked", "--lib"], cwd=root, check=True)
        filename = "fastplotcompute_core.dll" if sys.platform == "win32" else "libfastplotcompute_core.dylib" if sys.platform == "darwin" else "libfastplotcompute_core.so"
        target = root / os.environ.get("CARGO_TARGET_DIR", "target") / "release" / filename
        dest = Path(self.build_lib) / "fastplotcompute/assets/native"
        dest.mkdir(exist_ok=True, parents=True)
        shutil.copy2(target, dest / filename)
        runpy.run_path(str(root / "notices.py"))["generate"](root, dest / "RUST-THIRD-PARTY-LICENSES.txt")


setup(distclass=PlatformDistribution, cmdclass={"bdist_wheel": PlatformWheel, "build_py": Native})
