import type { Domain, Fixed, Result, Sampling } from "./types";
import { allocate, Budget, check, fail, gap, keys } from "./safety";

export function domain(d: Domain, discrete = false) {
  check(
    Array.isArray(d) &&
      d.length === 2 &&
      Number.isFinite(d[0]) &&
      Number.isFinite(d[1]) &&
      (!discrete || d.every(Number.isSafeInteger)),
    "GRID",
    "Invalid domain",
  );
}
export function interpolate(a: number, b: number, f: number) {
  return Math.sign(a) === Math.sign(b) ? a + (b - a) * f : a * (1 - f) + b * f;
}
export function fixedGrid(
  d: Domain,
  s: Exclude<Sampling, { mode: "adaptive" }>,
  budget: Budget,
  discrete = false,
  reference?: Result,
) {
  domain(d, discrete);
  const [a, b] = d;
  const direction = a > b ? -1 : 1;
  let n = 0,
    step = 0,
    shortLast = false;
  if (s.mode === "values" || s.mode === "reference") {
    keys(s, s.mode === "values" ? "mode values" : "mode input");
    if (s.mode === "values") check(Array.isArray(s.values), "GRID");
    const values = s.mode === "values" ? s.values : reference?.x;
    check(values && values.length, "GRID", "Empty or missing arguments");
    budget.reserve(values.length);
    const x = new Float64Array(values.length);
    for (let i = 0; i < values.length; i++) {
      budget.poll(i);
      const v = values[i];
      check(
        Number.isFinite(v) && (!discrete || Number.isSafeInteger(v)),
        "GRID",
        "Invalid argument",
      );
      x[i] = v;
    }
    return { x, shortLast };
  }
  check(s.mode === "fixed", "GRID", "Unknown sampling mode");
  const span = Math.abs(b - a);
  if ("count" in s) {
    keys(s, "mode count");
    n = s.count;
    check(
      Number.isSafeInteger(n) && (a === b ? n === 1 : n >= 2),
      "GRID",
      "Invalid count for domain",
    );
    if (discrete && n > 1) {
      step = span / (n - 1);
      check(
        Number.isSafeInteger(step) && Number.isSafeInteger(span),
        "GRID",
        "Non-integral sequence",
      );
    }
  } else {
    keys(s, "mode step");
    step = s.step;
    check(
      Number.isFinite(step) &&
        step > 0 &&
        (!discrete || Number.isSafeInteger(step)),
      "GRID",
      "Step must be positive",
    );
    const q = span / step;
    const round = Math.round(q);
    const close = round > 0 && Math.abs(q - round) <= Number.EPSILON * q * 2;
    if (discrete)
      check(
        Number.isSafeInteger(span) && span % step === 0,
        "GRID",
        "Step does not reach endpoint",
      );
    n = a === b ? 1 : 1 + (close ? round : Math.max(1, Math.ceil(q)));
    shortLast = a !== b && !close;
  }
  budget.reserve(n);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    budget.poll(i);
    const value =
      i === 0
        ? a
        : i === n - 1
          ? b
          : step
            ? a + direction * i * step
            : interpolate(a, b, i / (n - 1));
    check(
      Number.isFinite(value) && (!i || direction * (value - x[i - 1]) > 0),
      "GRID",
      "Grid stagnates",
    );
    x[i] = value;
  }
  return { x, shortLast };
}

export type PointFn = {
  cost: number;
  calls: number;
  x?: (t: number) => number;
  y: (t: number) => number;
};
export function sample(
  id: string,
  d: Domain,
  s: Fixed | Extract<Sampling, { mode: "reference" | "values" }>,
  fn: PointFn,
  b: Budget,
  discrete: boolean,
  strict: boolean,
  reference?: Result,
) {
  const { x: args, shortLast } = fixedGrid(d, s, b, discrete, reference);
  b.charge(fn.cost * args.length, fn.calls * args.length);
  const r = allocate(id, fn.x ? new Float64Array(args.length) : args, args);
  r.shortLast = shortLast;
  const lo = Math.min(...d),
    hi = Math.max(...d);
  for (let i = 0; i < args.length; i++) {
    b.poll(i);
    const t = args[i];
    if (t < lo || t > hi) {
      gap(r, i, b, strict);
      continue;
    }
    const x = fn.x ? fn.x(t) : t,
      y = fn.y(t);
    r.evaluations += fn.calls;
    if (!Number.isFinite(x) || !Number.isFinite(y)) gap(r, i, b, strict);
    else {
      r.x[i] = x;
      r.y[i] = y;
    }
  }
  return r;
}
export function trusted(
  fn: unknown,
  params: Record<string, number>,
  parametric: boolean,
): PointFn {
  check(typeof fn === "function", "CALLBACK", "Expected a local function");
  const call = fn;
  const p = Object.freeze({ ...params });
  function run(t: number) {
    try {
      return call(t, p);
    } catch {
      fail("CALLBACK", "Local callback failed");
    }
  }
  let y = 0;
  if (parametric)
    return {
      cost: 2,
      calls: 1,
      x(t) {
        const pair = run(t);
        check(
          Array.isArray(pair) &&
            pair.length === 2 &&
            pair.every((v) => typeof v === "number"),
          "CALLBACK",
          "Expected a coordinate pair",
        );
        y = pair[1];
        return pair[0];
      },
      y: () => y,
    };
  return {
    cost: 1,
    calls: 1,
    y(t) {
      const v = run(t);
      check(typeof v === "number", "CALLBACK", "Expected a synchronous number");
      return v;
    },
  };
}
