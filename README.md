# FastPlotCompute

## Overview

FastPlotCompute is a standalone numerical computation library for mathematical expressions, computed data sources, dependency graphs, adaptive sampling, scalar fields, implicit functions, and recurrent sequences.

## Features

FastPlotCompute evaluates real scalar expressions, generates numerical sequences and coordinates, resolves dependency graphs and extracts implicit curves. It returns numerical columns, masks and diagnostics. Applications such as FastPlot choose how to visualize or export them. No server, renderer, account or network is required to evaluate a model.

## Installation

Choose a language. Neither package requires a charting library.

```sh
npm install fastplotcompute@0.1.0
python -m pip install fastplotcompute==0.1.0
```

[JavaScript package](https://www.npmjs.com/package/fastplotcompute) · [Python package](https://pypi.org/project/fastplotcompute/) · [Releases](https://github.com/Tsetkhalin79/fastPlotCompute/releases)

Python requires 3.11 or newer. Windows x64 and Linux x64 wheels were tested with Python 3.12. Other platforms have not been verified. A supported wheel requires no Rust compiler or Node.js. Source builds require Cargo.

## JavaScript Quick Start

```js
import { createResolver, evaluateExpression, resolveSources } from "fastplotcompute"
const sources = [{id:"wave",source:{
  kind:"function",language:"fpel",languageVersion:1,
  domain:[0,10],sampling:{mode:"fixed",count:1000},expression:"sin(k*x)"
}}]
console.log(evaluateExpression("2^3"))
console.log(resolveSources({sources,parameters:{k:1}}).series[0].y[1])
const plan = createResolver()
const first = plan.resolve({sources,parameters:{k:2}})
const next = plan.resolve({sources,parameters:{k:3}})
console.log(next.recomputed, next.series[0].y[0])
plan.destroy()
```

For a single calculation call resolveSources with the same object. TypeScript runs in browsers and Node without WebAssembly. Result.x, y and argument are Float64Array, mask is Uint8Array. Treat session output as immutable. For a trusted local function use createResolver({local:true}) with a source containing evaluate instead of expression and language. Never accept executable callbacks from a document. The optional module is built separately with cargo build --locked --release --target wasm32-unknown-unknown. Supply the trusted compiled fastplotcompute_core.wasm to createWasmResolver(new WebAssembly.Module(bytes)). This backend accepts portable data only and performs no fetch or fallback.

## Python Quick Start

```python
from array import array
from fastplotcompute import Session, evaluate_expression, resolve_sources
print(evaluate_expression("sqrt(9)"))
sources = [{"id": "wave", "source": {
    "kind": "function", "language": "fpel", "languageVersion": 1,
    "expression": "sin(k*x)", "domain": [0, 10],
    "sampling": {"mode": "fixed", "count": 1000}}}]
print(resolve_sources(sources, {"k": 1})["series"][0]["y"][1])
with Session() as session:
    result = session.evaluate("sin(k*x)", array("d", [0, 1, 2]), {"k": 2})
    print(result["y"], result["mask"])
```

Use resolve_sources(sources, parameters, view=view) directly or on Session. Contiguous native-endian float64 buffers, including NumPy, are accepted by evaluate. One copy enters native memory. Returned arrays belong to Python and can outlive a session. The ctypes call releases the GIL. Each session serializes access, and cancel signals a running computation. Close or use a context manager. LocalFunction samples a trusted Python callable locally. Only share the resulting numbers.

## Rust Quick Start

Use the repository crate as a path dependency. The JSON example uses serde_json and reads the included fixture relative to the repository root.

```rust
use fastplotcompute_core::{compile, Session};
let expr = compile("x^2", &["x".into()]).unwrap();
assert_eq!(expr.evaluate(&[3.0]), Some(9.0));
let docs: serde_json::Value = serde_json::from_str(include_str!("examples/sources.json")).unwrap();
let mut session = Session::default();
let out = session.resolve(&docs["flow"], false).unwrap();
assert_eq!(out.series.last().unwrap().mask[0], 1);
```

Source contract 2, FPEL 1 and C ABI 1 are distinct from package versions. The Rust session compiles expressions against ordered slots and resolves a validated graph. Reuse a session for parameter changes. Each call checks source IDs and dependencies, invalidates descendants, and reports changed nodes. Increase revision when mutating raw buffers in place. Drop the session to release native resources. See src/bridge.rs for pointer lifetimes. Applications should use the typed bindings.

## FPEL

FastPlot Expression Language v1 is a bounded scalar language with an allowlist of names and operators. Expressions cannot import modules, access files or execute host code. See the [grammar](spec/FPEL.md) and [conformance vectors](spec/fixtures.json).

## Computational Sources

Run node examples/numeric.mjs or python examples/numeric.py after installation. Both use examples/sources.json. Each source has a unique ASCII id and either data or a source descriptor. The example set covers discrete samples, a parametric circle, model residuals on measured X coordinates, shared dependencies, moving averages, derivative and integral, a Gaussian temperature field, a residual field, an implicit circle and recurrence. The flow recipe uses synthetic litres per second sampled once per second. It integrates by trapezoids, averages three trailing cumulative volumes and subtracts the matching mean for a constant 2 L/s model. The first two results are masked. Pass valid X/Y rows and null gaps to an external chart or report. No hard real-time guarantees.

## Scalar Fields

A scalarField uses increasing axes and packs X fastest. For shape [nx,ny], x and argument are coordinates, y holds the value. Derived fields require identical axes.

## Implicit Functions

The implicit extractor returns ordered paths, component lengths and gap separators. Missing cells are skipped.

## Recurrence

A recurrence uses n, prev1 through prev16 and optional input u. Its initial vector sets the order. Extending an unchanged recurrence computes only the tail. Seeds and coefficients invalidate that history.

## Backend Selection

The default JS backend uses TypeScript. For an explicit local WASM backend, pass a compiled fastplotcompute_core.wasm module to createWasmResolver. Python uses the native Rust library. Rust applications can use the crate without either language runtime.

## Resource Limits

Use adaptive sampling with a numeric view, scales, tolerancePx and declared breaks. Undersampled spikes, narrow loops and poles may escape detection. Check LIMITED and masks. Use fixed samples for exchange between backends. Unknown identifiers and malformed plans fail closed. See the [FPEL reference](spec/FPEL.md), [sampling notes](spec/SEMANTICS.md) and [limits](spec/BUDGETS.md). The historical schema subset is illustrative. The shipped types and validators cover the complete source contract.

## Build and verification

Run cargo test --locked, npm ci, npm run build, npm test and npm pack. Build the wheel with python -m build, then install it outside the checkout and run python -m unittest discover -s tests. Source builds require the respective development tools and cached or downloadable dependencies. Offline use applies after installation. The same locked Rust source builds the wheel and optional WASM module. Third-party Rust notices ship with the wheel. See LICENSE for the MIT terms. The original implementation was developed by Artem Tsetkhalin at Intellisys Software.

## Integration and compatibility

The numerical API is a preview. Check the JS contract object or Python FPEL_VERSION, SOURCE_VERSION and ABI_VERSION at integration time. The native and WASM bindings require a matching ABI before opening a session. The package version identifies the tested code. Treat newer package pairs as unverified until the shared vectors and integration tests pass.

## Dependency Graphs

Build models from the [sample catalog](examples/sources.json). Use data for observations and source for generators. A transform references a predecessor by input. A derived source maps variable names to input IDs through sources. Specify index, exact, reference or supported resampling alignment explicitly. Cycles, missing parents and excess work fail validation. A masked value is missing even when its stored y is finite. Select strict error handling when a gap must fail the operation. Propagate validity masks to downstream consumers.

## Incremental Computing

For a headless client reuse a single session for consecutive parameter updates. Inspect order and recomputed to distinguish scheduled dependencies from changed nodes. Keep numerical snapshots read-only. Independent sessions share no project data. Use the same backend and pinned build for reproducible outputs sensitive to floating-point rounding.

The neutral mesh is maintained in src/geometry.rs and js/geometry.ts. Downstream offline copies must track an exact revision and verify both source and extracted section hashes. Their public style, scene and colour contracts stay downstream.

## FastPlot Integration

Send numerical columns to FastPlotJS or FastPlotPy, or keep the editable model and call the optional chart adapter. See the [computational guide](https://fastplotjs.com/computational.html) and the [Cloud API](https://app.fastplotjs.com/api-docs#computed-data). Studio provides the editor. FastPlot Cloud provides REST rendering. None of these is needed for computation.

```sh
npm install fastplotjs@0.11.0 fastplotcompute@0.1.0
python -m pip install "fastplotpy[computational]==0.6.0a1"
```

## Benchmarks

After building the JavaScript package, run `node benchmarks/resolve.mjs` to measure a fixed function and a repeated plan. Times are local medians in milliseconds.

## Optional WASM

Build with `cargo build --locked --release --target wasm32-unknown-unknown` after installing the Rust target. The optional module is also available with the [v0.1.0 release](https://github.com/Tsetkhalin79/fastPlotCompute/releases/tag/v0.1.0). Load it explicitly with `createWasmResolver` using a compiled WebAssembly.Module. The portable TypeScript backend needs no WASM.

## License

MIT. See [LICENSE](LICENSE). Native wheels include third-party Rust notices.
