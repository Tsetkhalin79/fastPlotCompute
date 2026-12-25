import type { Alignment, Result } from "./types";
import { allocate, Budget, check, gap } from "./safety";
import { fixedGrid, interpolate } from "./fixed";
import type { Plan } from "./graph";

function ordered(r: Result) {
  for (let i = 1; i < r.x.length; i++)
    check(
      r.x[i] > r.x[i - 1],
      "GRID",
      "Expected strictly increasing X in " + r.id,
    );
}
function grid(a: Alignment, ref: Result, parents: Result[], b: Budget) {
  if (a.mode === "resample") return fixedGrid(a.domain, a.sampling, b).x;
  if (a.mode === "union" || a.mode === "intersection") {
    const counts = new Map<number, number>();
    for (const p of parents) {
      ordered(p);
      b.space(p.x.length * 64);
      for (const x of p.x) counts.set(x, (counts.get(x) ?? 0) + 1);
    }
    const xs = Array.from(counts.keys()).filter(
      (x) => a.mode === "union" || counts.get(x) === parents.length,
    );
    check(xs.length, "GRID", "No common coordinates");
    b.reserve(xs.length);
    b.charge(counts.size + xs.length * Math.ceil(Math.log2(xs.length)));
    return Float64Array.from(xs).sort();
  }
  b.reserve(ref.x.length);
  return ref.x;
}
function lookup(r: Result, method?: string) {
  const { x, y, mask } = r;
  return (key: number) => {
    let lo = 0,
      hi = x.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (x[mid] < key) lo = mid + 1;
      else hi = mid;
    }
    if (x[lo] === key) return mask[lo] ? NaN : y[lo];
    if (!method || !lo || lo >= x.length || mask[lo] || mask[lo - 1])
      return NaN;
    const dx = key - x[lo - 1];
    if (method === "step") return y[lo - 1];
    if (method === "nearest") return dx <= x[lo] - key ? y[lo - 1] : y[lo];
    return interpolate(y[lo - 1], y[lo], dx / (x[lo] - x[lo - 1]));
  };
}
export function derive(
  plan: Plan,
  a: Alignment,
  parents: Result[],
  plans: Map<string, Plan>,
  b: Budget,
  memo: Map<string, Float64Array>,
  strict: boolean,
) {
  const k = a.mode === "reference" ? plan.alias!.indexOf(a.reference) : 0;
  const ref = parents[k];
  const x = grid(a, ref, parents, b),
    n = x.length;
  const expr = plan.expr!,
    slots = plan.slots!;
  b.charge(n * (expr.cost + parents.length), n);
  const out = allocate(plan.input.id, x);
  out.evaluations = n;
  if (a.mode === "reference" || a.mode === "index" || a.mode === "exact") {
    b.space(n * 4);
    out.provenance = Int32Array.from(x, (_, i) => i);
  }
  const access = parents.map((r, j) => {
    const node = plans.get(r.id)!;
    const spec = "source" in node.input ? node.input.source : undefined;
    if (j === k && out.provenance)
      return (i: number) => (r.mask[i] ? NaN : r.y[i]);
    if (a.mode === "index" || a.mode === "exact") {
      check(
        r.x.length === n && x.every((v, i) => r.x[i] === v),
        "GRID",
        "Coordinates differ",
      );
      if (a.mode === "exact") {
        ordered(r);
        ordered(ref);
      }
      return (i: number) => (r.mask[i] ? NaN : r.y[i]);
    }
    if (a.mode === "reference" && spec?.kind === "function") {
      const name = r.id + ":" + ref.id;
      let values = memo.get(name);
      if (!values) {
        const fn = node.fn!;
        b.charge(n * fn.cost, n);
        b.space(n * 8);
        values = new Float64Array(n);
        const low = Math.min(...spec.domain),
          high = Math.max(...spec.domain);
        for (let i = 0; i < n; i++) {
          b.poll(i);
          const t = x[i];
          values[i] = t < low || t > high ? NaN : fn.y(t);
        }
        memo.set(name, values);
      }
      return (i: number) => values[i];
    }
    check(
      spec?.kind !== "parametric",
      "GRID",
      "Parametric inversion is not supported",
    );
    ordered(r);
    b.charge(n * Math.ceil(Math.log2(1 + r.x.length)));
    const at = lookup(r, a.mode === "resample" ? a.method : undefined);
    return (i: number) => at(x[i]);
  });
  for (let i = 0; i < n; i++) {
    b.poll(i);
    let ok = true;
    for (let j = 0; j < access.length; j++) {
      slots[j] = access[j](i);
      if (!Number.isFinite(slots[j])) {
        ok = false;
        break;
      }
    }
    const value = ok ? expr.run(slots) : NaN;
    if (Number.isFinite(value)) out.y[i] = value;
    else gap(out, i, b, strict);
  }
  return out;
}
