# Sampling, alignment and graph semantics — draft

Field rows vary fastest in X. Derived fields require identical axes. Implicit components have gap separators. Recurrence uses bounded previous samples and can propagate missing values. See the [implementation guide](../README.md) for current behavior. The design record below describes the earlier proposal.

## Stable mathematical inputs

- Domain [a,b] contains finite endpoints. Default include both, direction follows endpoints. Fixed count ≥2 for distinct endpoints uses a+(b−a)i/(count−1) with overflow-safe interpolation, exact endpoints, no repeated additions. Singleton a=b requires count 1. Step is a positive magnitude. Emit start and full steps, then the exact end once if needed, marking a short last interval. Never take both count and step. Precheck count and adjacent representability, reject stagnation and overflow.
- Discrete n requires safe integers and an integer step with exact terminal reach, no adaptive interpolation. Recurrence later emits seed at n0, then state from the previous complete state only. Explicit finite state schema, maximum iterations and stop rule. A failed state terminates the suffix with status, never guesses a replacement.
- Parametric P(t) preserves t order including folds, loops and reversed intervals. x=f(y) is a projection. Polar r(theta) projects to x=r cos(theta), y=r sin(theta), without reinterpreting windrose categories. Negative r follows the formula. No connecting invalid intervals. Keep original input indices and parameter coordinates in the result mapping.
- Field values use row-major [iy,ix], explicit monotone coordinate vectors and checked products before allocation. A missing corner suppresses the affected cell unless the existing family demands stricter behavior. Test saddle cases and the existing contour convention before adopting level zero for implicit curves. For a new adapter use a bilinear asymptotic decider with a specified tie diagonal. Never substitute a 1D sampler. Mesh requires explicit validated topology.
- Generated numeric output becomes a bounded x/y column with a gap mask only when the line path supports the exact semantics. Mixed XY uses existing rows, native XY uses traces[].points with existing null conventions. Raw buffers remain caller-owned under their current snapshot/borrow rules. Do not pass an adaptive polyline to downstream math as raw input.

## Adaptive display

Use physical pixels after transforming axes, subplot, aspect ratio, DPR and clipping. Start with a bounded uniform grid and explicit breakpoints. Probe quarters and midpoint, cache shared evaluations, measure the largest distance from the projected chord and check direction changes, invalid transforms and clipped excursions. Refine in descending error order, tie by parameter interval ordinal, emit in original parameter order. Constrain interval width even when probes agree. A suspected discontinuity at the depth, width or work cap creates a gap and LIMITED status. Smooth under-resolution produces a marked approximation. No invisible fallback to straight bridges. Explicit breakpoints can split one-sided intervals. Finite probes cannot guarantee detection of every pole, oscillation or narrow peak. Interval enclosures for a restricted subset are deferred.

Only y=f(x) may intersect a declared domain with an explicit bounded viewport. Recompute parametric t over its own interval. Explicit ranges win. Automatic bounds allow one bounded prepass and one refinement with locked transform, never a layout loop. Snapshots record domain, axes, output dimensions, DPR, tolerance and revision. Compare adaptive output only with identical settings. Downsampling remains an independent renderer optimization. Validate against dense independent references including discontinuities, log axes and extrema. Hard-cap both evaluations and emitted points.

## Alignment

| Mode | Rule |
|---|---|
| index | Explicit only. Equal lengths, semantics and coordinates required. No implicit zip |
| exact | Match canonical finite numeric values, UTC ticks in declared units or stable category keys. No hidden epsilon, locale conversion or extrapolation |
| reference | Keep declared reference order. For an explicit function evaluate at each actual reference X in domain. Outside → gap. Parametric inversion rejected unless using a separately specified t strategy |
| union or intersection | Sorted unique keys in one declared axis system, gaps for missing operands. Categories follow explicit category order. Reject conflicting units |
| resample | Explicit fixed grid and method. Linear only between valid neighbors, step holds previous in range, nearest breaks ties toward smaller X. No crossing gaps or extrapolation |

Reject ambiguous duplicate or unsorted coordinates for search/interpolation unless an explicit stable ordering and duplicate policy is selected. Preserve reference row identity when repeated samples evaluate a function directly. Calendar months are not fixed durations. Numeric time conversion must be lossless. Gaps propagate by default. A mask keeps positions and records exclusions. Filtering that changes length creates new coordinates and a reverse index.

## Graph

IDs are stable, unique within a chart and independent of labels and indices. Anonymous raw traces cannot be referenced. Only derived inputs request a DAG. Index IDs once, validate forward references and shapes, resolve aliases, reject missing, duplicate, self or cyclic dependencies before running. Topological order uses declaration order as tie breaker. Compute shared diamond parents once per revision and grid. A hidden dependency stays alive for visible consumers, without contributing extra bounds or legend entries. Deletion requires a coherent replacement graph in one transaction.

Cache by node version, parent revisions, operation, parameters, grid and error policy. Only adaptive geometry depends on viewport, axis transform and DPI. No array hashing per frame. Mutable external values and closures require explicit revision increments. Coalesce successive gestures, discard obsolete completions, publish coherent revisions atomically and release handles on destroy. Invalid revisions leave the last valid frame with diagnostic status. Independent errors can be inspected but partial output cannot be exported as complete.

## Sequence operators

Pointwise offset and scale preserve X. Trailing moving average with integer window w emits gaps until w consecutive valid samples and resets after a gap. Lag k references i−k only within the same contiguous run. Difference subtracts lag. Cumulative sum restarts after gaps and uses compensated summation. Backward derivative uses actual Δx, marks first point missing, requires increasing X and changes units. Trapezoidal integral starts at zero per valid run, records segment identity. Preserve masks. Full recomputation is the streaming reference. Optimize incrementally only after equivalence across block splits. Later EMA, rolling variance, convolution, correlation, resampling and spectra require explicit policies for edges, precision, units, window, padding, uniform sampling and bins.

[Fixtures](fixtures.json) include residuals and spiral vertices. The spiral ratio is 4/5, angle atan(3/4), multiplier (16+12i)/25. P(n+1) is orthogonal to P(n)−P(n+1) because the real part of the multiplier equals its squared modulus. Keep equal axis scales and test every vertex through n=40.
