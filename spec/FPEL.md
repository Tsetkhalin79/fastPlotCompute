# FastPlot Expression Language v1

Portable, deterministic scalar expressions only. No host code. JSON supplies language "fpel", languageVersion 1, shape-specific expression fields and finite numeric parameters. Source text stays unchanged across round trips. Locale affects editor hints only.

## Grammar

Read maximal tokens. Outside numeric literals skip space U+0020, tab, LF and CR. Only ASCII syntax. No comments. One complete expression followed by end of input. A leading sign is an operator except inside the exponent. Dot requires digits on both sides. Examples 0.5, 1.2e-6 and 01 are legal decimal literals. Names are case sensitive. Keywords match complete identifiers.

```ebnf
input      = expr, EOF ;
expr       = disj ;
disj       = conj, { "or", conj } ;
conj       = neg, { "and", neg } ;
neg        = "not", neg | comparison ;
comparison = sum, [ ("==" | "!=" | "<=" | ">=" | "<" | ">"), sum ] ;
sum        = product, { ("+" | "-"), product } ;
product    = unary, { ("*" | "/" | "%"), unary } ;
unary      = ("+" | "-"), unary | power ;
power      = primary, [ "^", unary ] ;
primary    = number | "true" | "false" | name, [ "(", [args], ")" ] | "(", expr, ")" ;
args       = expr, { ",", expr } ;
number     = digits, [ ".", digits ], [ ("e" | "E"), [ "+" | "-" ], digits ] ;
digits     = digit, { digit } ;
name       = (letter | "_"), { letter | digit | "_" } ;
letter     = ? ASCII A-Z or a-z ? ;
digit      = ? ASCII 0-9 ? ;
EOF        = ? end of input ? ;
```

Power associates right, unary signs bind on its right as well. Left fold the other arithmetic operators. No chained comparison. No implicit multiplication. Parse 2x as trailing input. All branches resolve and type-check even when not taken.

## Names, arity and numeric semantics

| Reserved names | Arguments and result |
|---|---|
| pi, e, true, false | Constants, no call. Binary64 π and Euler's number, or Boolean |
| sin cos tan asin acos atan sinh cosh tanh | One number → number. Radians. asin/acos domain [−1,1] |
| sqrt cbrt exp ln log2 log10 abs sign round floor ceil trunc | One number → number. Principal real root, real cube root, positive log argument |
| atan2 pow min max | Exactly two numbers. atan2(y,x) uses signed axes, reject origin. pow equals ^ |
| clamp | Exactly three numbers (value, low, high), require low ≤ high |
| if | Exactly Boolean condition and two branches of the same type. Evaluate only the chosen branch |
| not and or | Boolean operators only. and/or short-circuit |

Arithmetic and ordering require numbers. Equality compares same types only. No truthiness. Scalar output is numeric unless the operation explicitly requests a Boolean mask. Integer-looking numbers are binary64. Bind x for explicit functions, t for parametric, n for discrete, x and y for fields and implicit curves. Recurrence binds n, prev1 through the declared history length (at most prev16) and optional u. Derived expressions bind only declared aliases and any explicitly specified coordinate. No global reservation of inactive variables. Identifiers must be distinct across active bindings, aliases and parameters. Reject all reserved names, __proto__, constructor and prototype as bindings. Resolve only in own-key dictionaries.

For finite operands use round-to-nearest-even binary64 for basic arithmetic. round(x) chooses the nearest integer with half ties **away from zero**, independent of JS and Python defaults. Remainder follows dividend sign, equivalent to fmod. Preserve signed zero within evaluation, min selects −0 and max +0 on mixed zero ties. sign(±0) preserves its input. Equality treats both zeros as equal. Canonical output zero is +0 for JSON. Division or remainder by zero, negative base with nonintegral power, zero to negative power and invalid real domains yield a point error. Define 0^0 = 1. Nonfinite literal or parameter invalidates the descriptor. Nonfinite intermediate output yields a point error. No epsilon-based pole detection in tan. Sampling treats suspicious segments separately.

## Pipeline and containment

Tokenize → parse → resolve names and types → estimate worst-case work → evaluate checked AST. Cache by language/version, expression text and typed scope. Values are bound separately. No AST accepted from a document. Enforce [budgets](BUDGETS.md) while reading, before recursion and before allocation. Reserve the cost of the longest branch, charge executed operations as well. No eval, source translation, assignment, property access, strings, indexes, arbitrary calls, imports, recursion, loops, time, randomness, I/O or implicit host bindings.

Diagnostics contain code, sourceId, JSON path, start and end (zero-based half-open UTF-8 bytes) and safe summary. EOF has zero length. Report the first invalid character, second comparison operator, unknown token or offending function name for arity. Syntax, version, unsupported name and scope are validation failures. Runtime errors at valid points produce a masked gap or strict failure according to descriptor policy. Never emit NaN/Infinity to JSON. Index diagnostics are bounded and accompanied by total counts.

## Execution

Both backends parse FPEL directly into bounded programs. TypeScript runs locally in JavaScript hosts. Rust serves native callers, the Python binding and an optional WASM module. Cross-backend equality is numerical for transcendental functions.

[Conformance cases](fixtures.json) are shared by all implementations. Compare shape, masks, errors and integer results exactly. For bounded smooth transcendental examples use absolute 1e−13 plus relative 1e−12 against an independent value. Test ill-conditioned inputs separately. Do not infer bitwise equality across libm.
