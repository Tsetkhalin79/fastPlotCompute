import type { Plan } from "./graph";
import { domain, interpolate } from "./fixed";
import { allocate, Budget, check, gap, keys, limit } from "./safety";
import type { Result, FieldSource, GridAxis } from "./types";
function axis(a: GridAxis, b: Budget) {
  let n: number, at: (i: number) => number;
  if ("count" in a) {
    keys(a, "domain count");
    domain(a.domain);
    n = a.count;
    const [l, h] = a.domain;
    at = (i) =>
      i === 0 ? l : i === n - 1 ? h : interpolate(l, h, i / (n - 1));
  } else {
    check(Array.isArray(a), "GRID");
    n = a.length;
    at = (i) => a[i];
  }
  limit(
    Number.isSafeInteger(n) && n >= 2 && n <= b.caps.coordinates,
    "coordinates",
  );
  const data = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    data[i] = at(i);
    check(Number.isFinite(data[i]) && (!i || data[i] > data[i - 1]), "GRID");
  }
  check(Number.isFinite(data[n - 1] - data[0]), "GRID");
  return data;
}
export function fieldAxes(r: Result) {
  check(r.shape, "GRID", "Field required");
  const [nx, ny] = r.shape;
  return {
    x: r.x.slice(0, nx),
    y: Float64Array.from({ length: ny }, (_, j) => r.argument[j * nx]),
  };
}
export function field(
  plan: Plan,
  s: FieldSource,
  parents: Result[],
  b: Budget,
  strict: boolean,
) {
  let axes;
  if (parents.length) axes = fieldAxes(parents[0]);
  else {
    check(
      s.grid && typeof s.grid === "object" && "x" in s.grid && "y" in s.grid,
      "GRID",
    );
    keys(s.grid, "x y");
    check(
      s.grid.x &&
        s.grid.y &&
        typeof s.grid.x === "object" &&
        typeof s.grid.y === "object",
      "GRID",
    );
    axes = { x: axis(s.grid.x, b), y: axis(s.grid.y, b) };
  }
  const { x, y } = axes,
    nx = x.length,
    ny = y.length,
    n = nx * ny;
  b.field(n);
  for (const p of parents) {
    check(
      p.shape &&
        p.shape[0] === nx &&
        p.shape[1] === ny &&
        x.every((v, i) => v === p.x[i]) &&
        y.every((v, j) => v === p.argument[j * nx]),
      "GRID",
      "Fields must share coordinates",
    );
  }
  const raw = s.kind === "measuredField",
    aliases = !raw && s.sources !== undefined;
  if (raw) check(s.values.length === n, "GRID");
  b.charge(n * ((plan.expr?.cost ?? 1) + parents.length), raw ? 0 : n);
  const r = allocate(plan.input.id, new Float64Array(n), new Float64Array(n)),
    slots = plan.slots!;
  r.shape = [nx, ny];
  r.evaluations = raw ? 0 : n;
  for (let k = 0; k < n; k++) {
    b.poll(k);
    r.x[k] = x[k % nx];
    r.argument[k] = y[Math.floor(k / nx)];
    let z: number | null;
    if (raw) {
      z = s.values[k];
      check(z === null || Number.isFinite(z), "NUMBER");
    } else {
      slots[0] = r.x[k];
      slots[1] = r.argument[k];
      let ok = true;
      if (aliases)
        for (let j = 0; j < parents.length; j++) {
          const p = parents[j];
          if (p.mask[k]) ok = false;
          slots[j + 2] = p.y[k];
        }
      z = ok ? plan.expr!.run(slots) : null;
    }
    if (z !== null && Number.isFinite(z)) r.y[k] = z;
    else gap(r, k, b, strict);
  }
  return r;
}

export function scalarField(r: Result) {
  const axes = fieldAxes(r),
    nx = axes.x.length;
  return {
    x: Array.from(axes.x),
    y: Array.from(axes.y),
    z: Array.from(axes.y, (_, j) =>
      Array.from(axes.x, (_, i) =>
        r.mask[j * nx + i] ? null : r.y[j * nx + i],
      ),
    ),
  };
}
