"""Numeric sources and reusable sessions backed by the local FastPlotCompute Core ABI."""
from __future__ import annotations
import sys
from dataclasses import dataclass
import json
import math
import ctypes
from functools import lru_cache
from array import array
from threading import Lock
from weakref import finalize
from pathlib import Path
from typing import Any, Callable, Literal, Mapping, NotRequired, Required, TypedDict


ABI_VERSION = 1
FPEL_VERSION = 1
SOURCE_VERSION = 2
COMPUTATION_MAX_BYTES = 2097152


class NumericResult(TypedDict):
    id: str
    x: array
    y: array
    argument: array
    mask: array
    length: int
    gaps: int
    diagnostics: list[dict[str, Any]]
    components: NotRequired[list[int]]
    shape: NotRequired[list[int]]


class Snapshot(TypedDict):
    series: list[NumericResult]
    status: Literal["OK", "LIMITED"]
    evaluations: int
    recomputed: list[str]


class Sampling(TypedDict, total=False):
    mode: Required[Literal["fixed", "values", "reference", "adaptive"]]
    count: int
    step: float
    values: list[float]
    input: str
    tolerancePx: float
    intervals: list[list[float]]
    breaks: list[float]


class UniformAxis(TypedDict):
    domain: list[float]
    count: int


class Grid(TypedDict, total=False):
    x: list[float] | UniformAxis
    y: list[float] | UniformAxis
    input: str


class Source(TypedDict, total=False):
    grid: Grid
    values: list[float | None]
    level: float
    count: int
    initial: list[float]
    kind: Required[Literal["function", "parametric", "discrete", "derived", "transform", "scalarField", "implicit", "measuredField", "recurrence"]]
    language: Literal["fpel"]
    languageVersion: Literal[1]
    variable: str
    parameters: dict[str, float]
    domain: list[float]
    sampling: Sampling
    expressions: dict[str, str]
    expression: str
    sources: dict[str, str]
    alignment: dict[str, Any]
    operator: str
    window: int
    value: float
    input: str


class Series(TypedDict, total=False):
    id: Required[str]
    source: Source
    data: list[dict[str, float | None]]
    errors: Literal["strict", "gap"]


class ComputationError(ValueError):
    def __init__(self, diagnostic: dict[str, Any]):
        self.diagnostic = diagnostic
        super().__init__(diagnostic["code"] + ": " + diagnostic["message"])


@lru_cache(maxsize=1)
def _library():
    filename = "fastplotcompute_core.dll" if sys.platform == "win32" else "libfastplotcompute_core.dylib" if sys.platform == "darwin" else "libfastplotcompute_core.so"
    dll = ctypes.CDLL(str(Path(__file__).with_name("assets") / "native" / filename))
    u, n, flag = ctypes.c_uint32, ctypes.c_size_t, ctypes.c_bool
    dll.fp_abi_version.argtypes = []
    dll.fp_abi_version.restype = u
    if dll.fp_abi_version() != ABI_VERSION:
        raise ImportError("Incompatible FastPlotCompute Core ABI")
    for name, result, args in [
        ("open", u, []), ("close", flag, [u]), ("cancel", flag, [u]),
        ("input", n, [u, n]), ("batch", n, [u, n]), ("run", n, [u, n]),
        ("metadata", n, [u]), ("column", n, [u, n, u, n]),
    ]:
        fn = getattr(dll, "fp_" + name)
        fn.argtypes, fn.restype = args, result
    return dll


def _check(condition: bool, code: str = "INVALID_SOURCE") -> None:
    if not condition:
        raise ComputationError({"code": code, "message": code})


class Session:
    """One native plan. Calls serialize within a session. Independent sessions may run concurrently."""

    def __init__(self):
        self._lock = Lock()
        self._lib = _library()
        self._id = self._lib.fp_open()
        _check(bool(self._id), "LIMIT")
        self._close = finalize(self, self._lib.fp_close, self._id)

    def close(self):
        with self._lock:
            self._close()

    def cancel(self):
        return self._lib.fp_cancel(self._id)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def _execute(self, request, batch=None):
        data = json.dumps(request, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        _check(len(data) <= COMPUTATION_MAX_BYTES + 64, "LIMIT")
        lib, h = self._lib, self._id
        with self._lock:
            _check(self._close.alive, "CLOSED")
            if batch is not None:
                address = lib.fp_batch(h, len(batch))
                _check(bool(address), "LIMIT")
                # Exactly one copy into session-owned storage. Never retain a host address.
                memoryview((ctypes.c_double * len(batch)).from_address(address)).cast("B")[:] = batch.cast("B")
            ptr = lib.fp_input(h, len(data))
            _check(bool(ptr), "BUFFER")
            ctypes.memmove(ptr, data, len(data))
            length = lib.fp_run(h, len(data))
            ptr = lib.fp_metadata(h)
            _check(bool(length and ptr), "BUFFER")
            result = json.loads(ctypes.string_at(ptr, length))
            if isinstance(result, list):
                return result
            if "error" in result:
                raise ComputationError(result["error"])
            for i, series in enumerate(result["series"]):
                count = series["length"]
                for j, field in enumerate(("x", "y", "argument", "mask")):
                    if count == 0:
                        series[field] = array("B" if field == "mask" else "d")
                        continue
                    ptr = lib.fp_column(h, i, j, count)
                    _check(bool(ptr), "BUFFER")
                    values = array("B" if field == "mask" else "d")
                    values.frombytes(memoryview((ctypes.c_ubyte * (count * values.itemsize)).from_address(ptr)))
                    series[field] = values
                series["id"] = request["document"]["sources"][i]["id"] if batch is None else "batch"
                series["diagnostics"] = [{"code": "GAP", "index": k} for k, flag in enumerate(series["mask"]) if flag][:12] if series["gaps"] else []
            return result

    def resolve_sources(self, sources: list[Series], parameters=None, *, view=None, local=False) -> Snapshot:
        return self._execute({"op": "resolve", "local": local,
                              "document": {"sources": sources, "parameters": parameters, "view": view}})

    def evaluate(self, expression: str, values, parameters=None) -> NumericResult:
        """One-dimensional contiguous native-endian float64 input, including NumPy."""
        view = memoryview(values)
        _check(view.ndim == 1 and view.c_contiguous and view.format == "d", "BUFFER")
        return self._execute({"op": "batch", "length": len(view), "parameters": parameters,
                              "source": {"kind": "function", "language": "fpel", "languageVersion": 1,
                                         "expression": expression}}, view)["series"][0]


def resolve_sources(sources: list[Series], parameters=None, *, view=None, local=False) -> Snapshot:
    with Session() as session:
        return session.resolve_sources(sources, parameters, view=view, local=local)


def _run(request: Mapping[str, Any]) -> Any:
    with Session() as session:
        return session._execute(request)


def evaluate_expression(expression: str, values: Mapping[str, float] | None = None) -> float:
    item = _run({"op": "vectors", "items": [{"text": expression, "values": values}]})[0]
    if "error" in item:
        raise ComputationError(item["error"])
    return item["value"]


@dataclass(frozen=True)
class LocalFunction:
    """Trusted Python only. Explicitly sample to numerical rows before persistence."""
    callback: Callable[[float], float | tuple[float, float]]

    def sample(self, domain: tuple[float, float], count: int) -> list[dict[str, float | None]]:
        grid: list[Series] = [
            {"id": "grid", "source": {"kind": "function", "language": "fpel", "languageVersion": 1,
             "expression": "x", "domain": list(domain), "sampling": {"mode": "fixed", "count": count}}}]
        rows = []
        for t in resolve_sources(grid)["series"][0]["x"]:
            value = self.callback(t)
            x, y = value if isinstance(value, tuple) else (t, value)
            rows.append({"x": x, "y": y} if math.isfinite(x) and math.isfinite(y) else {"x": t, "y": None})
        return rows
