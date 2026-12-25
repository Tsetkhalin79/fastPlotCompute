import { extract, prepare } from "./geometry";
import { field, fieldAxes } from "./field";
import type { Plan } from "./graph";
import { allocate, Budget, gap } from "./safety";
import type { Result, ImplicitSource } from "./types";
export function implicit(
  plan: Plan,
  s: ImplicitSource,
  parents: Result[],
  b: Budget,
  strict: boolean,
) {
  const { level, ...rest } = s;
  const r = field(plan, { ...rest, kind: "scalarField" }, parents, b, strict);
  b.charge(r.x.length * 4);
  b.space(r.x.length * 64);
  const { x, y } = fieldAxes(r);
  const grid = {
    x: Array.from(x),
    y: Array.from(y),
    values: Array.from(r.y, (z, i) => (r.mask[i] ? null : z)),
  };
  const paths =
    r.gaps === r.x.length
      ? []
      : extract(grid, prepare(grid, { levels: [level] })).lines[0];
  const n =
    paths.reduce((sum, p) => sum + p.length, 0) + Math.max(0, paths.length - 1);
  b.reserve(n);
  const out = allocate(
    r.id,
    new Float64Array(n),
    new Float64Array(n).fill(level),
  );
  out.level = level;
  out.components = paths.map((p) => p.length);
  out.evaluations = r.evaluations;
  if (!n)
    out.diagnostics.push({
      code: "NO_CONTOUR",
      sourceId: r.id,
      path: "source",
      start: 0,
      end: 0,
      message: "No contour detected at this resolution",
    });
  let i = 0;
  for (const path of paths) {
    if (i) {
      out.x[i] = path[0][0];
      gap(out, i++, b, false, "BREAK");
    }
    for (const [x, y] of path) {
      out.x[i] = x;
      out.y[i++] = y;
    }
  }
  return out;
}
