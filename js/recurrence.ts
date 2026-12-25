import type { Plan } from "./graph";
import { allocate, Budget, check, gap } from "./safety";
import type { Recurrence, Result } from "./types";
export function recurrence(
  plan: Plan,
  s: Recurrence,
  parent: Result | undefined,
  b: Budget,
  strict: boolean,
  prefix?: Result,
) {
  const n = s.count,
    m = s.initial.length,
    slots = plan.slots!,
    expr = plan.expr!;
  check(
    !parent ||
      (parent.x.length >= n &&
        parent.x.subarray(0, n).every((x, i) => x === i)),
    "GRID",
    "Expected input at n=0..count-1",
  );
  b.reserve(n);
  const r = allocate(plan.input.id, new Float64Array(n)),
    start = Math.min(prefix?.x.length ?? 0, n);
  if (prefix) {
    r.x.set(prefix.x.subarray(0, start));
    r.y.set(prefix.y.subarray(0, start));
    r.mask.set(prefix.mask.subarray(0, start));
    r.gaps = r.mask.subarray(0, start).reduce((a, v) => a + v, 0);
    r.diagnostics = prefix.diagnostics.filter((d) => d.index! < start);
  }
  r.evaluations = n - Math.max(start, m);
  b.charge(r.evaluations * (expr.cost + m), r.evaluations);
  for (let i = start; i < n; i++) {
    b.poll(i);
    r.x[i] = i;
    if (i < m) {
      r.y[i] = s.initial[i];
      continue;
    }
    slots[0] = i;
    let valid = true;
    for (let j = 1; j <= m; j++) {
      slots[j] = r.y[i - j];
      if (r.mask[i - j]) valid = false;
    }
    if (parent) {
      slots[m + 1] = parent.y[i];
      if (parent.mask[i]) valid = false;
    }
    const value = valid ? expr.run(slots) : NaN;
    if (Number.isFinite(value)) r.y[i] = value;
    else gap(r, i, b, strict);
  }
  return r;
}
