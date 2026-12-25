import { MESH as D } from "./defaults";
export type ScalarField = { x: number[]; y: number[]; z: (number | null)[][] };
export type ContourOptions = {
  levels?: number[];
  count?: number;
  step?: number;
};
export type Grid = { x: number[]; y: number[]; values: (number | null)[] };
export type Point = [number, number];
type Edge = [number, number];
export type Paths = Point[][];
export type Geometry = { levels: number[]; lines: Paths[]; bands: Paths[] };
export function ordered(v: number[], min: number, max: number) {
  if (
    v.length < min ||
    v.length > max ||
    !v.every((a, i) => Number.isFinite(a) && (!i || a > v[i - 1])) ||
    !Number.isFinite(v[v.length - 1] - v[0])
  )
    throw Error("Expected strictly increasing finite values");
}
export function flattenField({ x, y, z }: ScalarField): Grid {
  if (z.length !== y.length || x.length * y.length > D.maxNodes || z.some((row) => row.length !== x.length))
    throw Error("Field shape");
  return { x, y, values: z.flat() };
}
export function prepare(g: Grid, o: ContourOptions) {
  const { x, y, values: v } = g;
  ordered(x, 2, D.maxNodes);
  ordered(y, 2, D.maxNodes);
  if (x.length * y.length !== v.length || v.length > D.maxNodes) throw Error("Grid size");
  let lo = Infinity,
    hi = -Infinity;
  for (const a of v)
    if (a !== null) {
      if (!Number.isFinite(a)) throw Error("Nonfinite node");
      lo = Math.min(lo, a);
      hi = Math.max(hi, a);
    }
  if (!Number.isFinite(hi - lo)) throw Error("Empty or invalid range");
  if ([o.levels, o.count, o.step].filter((a) => a !== undefined).length > 1)
    throw Error("Choose one level mode");
  const n = o.count ?? D.levels;
  if (!Number.isInteger(n) || n < 1 || n > D.maxLevels) throw Error("Invalid level count");
  let levels: number[] = [];
  if (o.levels !== undefined) {
    ordered(o.levels, 1, D.maxLevels);
    levels = o.levels;
  } else if (o.step !== undefined) {
    const s = o.step;
    if (!Number.isFinite(s) || s <= 0 || (hi - lo) / s > D.maxLevels + 1) throw Error("Invalid step");
    for (let i = 1; i <= D.maxLevels + 1; i++) {
      const t = lo + s * i;
      if (t >= hi) break;
      levels.push(t);
    }
    if (levels.length) ordered(levels, 1, D.maxLevels);
  } else
    for (let i = 1; i <= n; i++) {
      const t = lo + (hi - lo) * (i / (n + 1));
      if (t > (levels[levels.length - 1] ?? lo) && t < hi) levels.push(t);
    }
  if (v.length * Math.max(1, levels.length) > D.maxWork) throw Error("Grid work limit");
  return levels;
}
// Exact crossings share a node ID. Other crossings are keyed by level and oriented grid edge.
function stitch(edges: Edge[], points: Map<number, Point>, closed: boolean): Paths {
  const adj = new Map<number, number[]>(),
    used = new Set<number>(),
    out: Paths = [];
  const add = (a: number, i: number) => {
    const arr = adj.get(a);
    if (arr) arr.push(i);
    else adj.set(a, [i]);
  };
  edges.forEach(([a, b], i) => {
    if (a !== b) {
      add(a, i);
      add(b, i);
    }
  });
  function walk(start: number) {
    let p = start;
    const stack: number[] = [],
      at = new Map<number, number>();
    for (;;) {
      const old = at.get(p);
      if (old !== undefined) {
        if (stack.length - old >= 3) out.push([...stack.slice(old), p].map((k) => points.get(k)!));
        while (stack.length > old) at.delete(stack.pop()!);
      }
      at.set(p, stack.length);
      stack.push(p);
      const list = adj.get(p)!;
      while (list.length && used.has(list[list.length - 1])) list.pop();
      if (!list.length) break;
      const k = list.pop()!;
      used.add(k);
      const [a, b] = edges[k];
      p = p === a ? b : a;
    }
    if (stack.length > 1) {
      if (closed) throw Error("Open band");
      out.push(stack.map((k) => points.get(k)!));
    }
  }
  for (const [k, v] of adj) if (v.length % 2) walk(k);
  for (const [k, v] of adj) if (v.length) walk(k);
  return out;
}
export function extract(g: Grid, levels: number[]) {
  const { x, y, values: v } = g,
    w = x.length,
    n = v.length;
  const points = new Map<number, Point>(),
    edges: Edge[][] = levels.map(() => []);
  let size = 0;
  function node(i: number) {
    if (!points.has(i)) points.set(i, [x[i % w], y[Math.floor(i / w)]]);
    return i;
  }
  function cross(i: number, j: number, k: number) {
    const a = v[i]!,
      b = v[j]!,
      t = levels[k];
    if (a === t) return node(i);
    if (b === t) return node(j);
    const id = n + 2 * (n * k + i) + (j === i + 1 ? 0 : 1);
    if (!points.has(id)) {
      const f = (t - a) / (b - a),
        u = i % w,
        r = Math.floor(i / w);
      points.set(id, [x[u] + (x[j % w] - x[u]) * f, y[r] + (y[Math.floor(j / w)] - y[r]) * f]);
    }
    return id;
  }
  const valid = new Uint8Array(n);
  for (let i = 0; i < n - w; i++) {
    if (i % w === w - 1 || v[i] === null || v[i + 1] === null || v[i + w] === null || v[i + w + 1] === null)
      continue;
    valid[i] = 1;
    const a = v[i]!,
      b = v[i + 1]!,
      c = v[i + w + 1]!,
      d = v[i + w]!;
    for (let k = 0; k < levels.length; k++) {
      const t = levels[k];
      const mask = +(a >= t) + 2 * +(b >= t) + 4 * +(c >= t) + 8 * +(d >= t);
      if (!mask || mask === 15) continue;
      const cut: number[] = [];
      if (a >= t !== b >= t) cut.push(cross(i, i + 1, k));
      if (b >= t !== c >= t) cut.push(cross(i + 1, i + 1 + w, k));
      if (d >= t !== c >= t) cut.push(cross(i + w, i + 1 + w, k));
      if (a >= t !== d >= t) cut.push(cross(i, i + w, k));
      if (cut.length === 4) {
        const s = Math.max(Math.abs(a - t), Math.abs(b - t), Math.abs(c - t), Math.abs(d - t));
        if (((a - t) / s) * ((c - t) / s) < ((b - t) / s) * ((d - t) / s)) cut.push(cut.shift()!);
        edges[k].push([cut[2], cut[3]]);
      }
      edges[k].push([cut[0], cut[1]]);
      size += cut.length / 2;
      if (size > D.maxSegments) throw Error("Contour segment limit");
    }
  }
  return {
    levels,
    edges,
    points,
    valid,
    node,
    cross,
    size,
    g,
    lines: edges.map((e) => stitch(e, points, false)),
  };
}

// Close each interval only against exposed edges, including internal no-data boundaries.
export function polygons(m: ReturnType<typeof extract>) {
  const {
      g: { x, values: v },
      levels,
      edges,
      points,
      valid,
      node,
      cross,
    } = m,
    w = x.length;
  const rings: Edge[][] = Array.from({ length: levels.length + 1 }, (_, i) => [
    ...(edges[i - 1] ?? []),
    ...(edges[i] ?? []),
  ]);
  let size = m.size;
  function boundary(i: number, j: number) {
    const a = v[i]!,
      b = v[j]!,
      low = Math.min(a, b),
      high = Math.max(a, b);
    let k = 0;
    while (k < levels.length && levels[k] <= low) k++;
    let p = node(a <= b ? i : j);
    while (k < levels.length && levels[k] <= high) {
      const q = cross(i, j, k);
      rings[k++].push([p, q]);
      p = q;
      size++;
    }
    rings[k].push([p, node(a <= b ? j : i)]);
    if (++size > D.maxSegments) throw Error("Band segment limit");
  }
  for (let i = 0; i < valid.length; i++)
    if (valid[i]) {
      if (!valid[i - w]) boundary(i, i + 1);
      if (!valid[i + 1]) boundary(i + 1, i + 1 + w);
      if (!valid[i + w]) boundary(i + w, i + w + 1);
      if (!valid[i - 1]) boundary(i, i + w);
    }
  return rings.map((e) => stitch(e, points, true));
}
