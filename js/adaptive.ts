import { SAMPLING as D } from "./defaults";
import type { Domain, Sampling, View } from "./types";
import { allocate, Budget, check, gap, keys, limit } from "./safety";
import { domain, interpolate, type PointFn } from "./fixed";
type Point = { t: number; x: number; y: number; ok: boolean };
type Part = {
  a: Point;
  b: Point;
  depth: number;
  priority: number;
  mid?: Point;
  breakLine: boolean;
};

// Max heap. Ties follow the traversal direction even on descending domains.
function queue(direction: number) {
  const heap: Part[] = [];
  const before = (a: Part, b: Part) =>
    a.priority === b.priority
      ? direction * (a.a.t - b.a.t) < 0
      : a.priority > b.priority;
  return {
    heap,
    push(p: Part) {
      let i = heap.length;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (!before(p, heap[parent])) break;
        heap[i] = heap[parent];
        i = parent;
      }
      heap[i] = p;
    },
    pop() {
      const first = heap[0],
        last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        while (2 * i + 1 < heap.length) {
          let j = 2 * i + 1;
          if (j + 1 < heap.length && before(heap[j + 1], heap[j])) j++;
          if (!before(heap[j], last)) break;
          heap[i] = heap[j];
          i = j;
        }
        heap[i] = last;
      }
      return first;
    },
  };
}
export function validateView(v: View) {
  keys(v, "x y width height dpr logX logY");
  for (const key of ["x", "y"] as const) {
    const d = v[key],
      log = key === "x" ? v.logX : v.logY;
    if (log !== undefined) check(typeof log === "boolean");
    if (d !== undefined) {
      domain(d);
      check(d[0] < d[1] && (!log || d[0] > 0), "GRID", "Invalid viewport");
    }
  }
  for (const n of [v.width ?? D.width, v.height ?? D.height])
    check(Number.isFinite(n) && n > 0 && n <= D.maxPixels);
  const ratio = v.dpr ?? D.dpr;
  check(Number.isFinite(ratio) && ratio > 0 && ratio <= D.maxDpr);
}
export function adaptive(
  id: string,
  d: Domain,
  s: Extract<Sampling, { mode: "adaptive" }>,
  fn: PointFn,
  b: Budget,
  strict: boolean,
  v: View,
) {
  keys(s, "mode tolerancePx breaks intervals");
  const tol = s.tolerancePx ?? D.tolerancePx;
  check(Number.isFinite(tol) && tol > 0, "GRID", "Invalid tolerance");
  let [start, end] = d;
  const dir = start < end ? 1 : -1;
  if (!fn.x && v.x) {
    const lo = Math.max(Math.min(start, end), v.x[0]),
      hi = Math.min(Math.max(start, end), v.x[1]);
    check(lo < hi, "GRID", "Viewport outside domain");
    [start, end] = dir === 1 ? [lo, hi] : [hi, lo];
  }
  const span = Math.abs(end - start);
  check(span > 0 && Number.isFinite(span), "GRID", "Invalid adaptive span");
  const breaks = s.breaks ?? [];
  check(
    Array.isArray(breaks) &&
      breaks.length <= D.intervals &&
      breaks.every(Number.isFinite),
  );
  const intervals = s.intervals;
  if (intervals !== undefined) {
    check(
      Array.isArray(intervals) &&
        intervals.length > 0 &&
        intervals.length <= D.intervals,
      "GRID",
    );
    intervals.forEach((v, i) => {
      domain(v);
      check(v[0] < v[1] && (!i || intervals[i - 1][1] < v[0]), "GRID");
    });
  }
  const grid = new Set<number>(
    breaks.filter((t) => (t - start) * dir > 0 && (end - t) * dir > 0),
  );
  for (let i = 0; i <= D.intervals; i++)
    grid.add(interpolate(start, end, i / D.intervals));
  if (intervals)
    for (const [i, [l, h]] of intervals.entries()) {
      for (const t of i
        ? [l, h, interpolate(intervals[i - 1][1], l, 0.5)]
        : [l, h])
        if ((t - start) * dir > 0 && (end - t) * dir > 0) grid.add(t);
    }
  limit(
    grid.size >= 2 && grid.size <= b.caps.points - b.points,
    "initial grid",
  );
  const cache = new Map<number, Point>();
  const calls = b.calls;
  function point(t: number) {
    const old = cache.get(t);
    if (old) return old;
    if (
      breaks.includes(t) ||
      (intervals && !intervals.some(([l, h]) => t >= l && t <= h))
    ) {
      const p = { t, x: t, y: NaN, ok: false };
      cache.set(t, p);
      return p;
    }
    if (
      b.calls + fn.calls > b.caps.evaluations ||
      b.work + fn.cost > b.caps.work
    )
      return;
    b.poll(cache.size);
    b.charge(fn.cost, fn.calls);
    b.space(192);
    const x = fn.x ? fn.x(t) : t,
      y = fn.y(t);
    const ok =
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      (!v.logX || x > 0) &&
      (!v.logY || y > 0) &&
      !breaks.includes(t);
    check(ok || !strict || breaks.includes(t), "EVALUATION", "Invalid sample");
    const p = { t, x, y, ok };
    cache.set(t, p);
    return p;
  }
  const initial = [...grid]
    .sort((a, b) => dir * (a - b))
    .map((t) => {
      const p = point(t);
      limit(p, "initial evaluations");
      return p;
    });
  // Lock the display transform after a single prepass.
  function project(axis: "x" | "y", size: number, log?: boolean) {
    const map = log ? Math.log : (n: number) => n;
    const valid = initial.filter((p) => p.ok).map((p) => map(p[axis]));
    const bounds = v[axis];
    const lo = bounds ? map(bounds[0]) : Math.min(...valid),
      hi = bounds ? map(bounds[1]) : Math.max(...valid);
    const scale = (size * (v.dpr ?? D.dpr)) / (hi > lo ? hi - lo : 1);
    return (p: Point) =>
      (map(p[axis]) - (Number.isFinite(lo) ? lo : 0)) * scale;
  }
  const px = project("x", v.width ?? D.width, v.logX),
    py = project("y", v.height ?? D.height, v.logY);
  const pending = queue(dir),
    done: Part[] = [];
  let limited = false;
  function consider(a: Point, z: Point, depth: number) {
    b.space(160);
    const width = Math.abs(z.t - a.t);
    const part: Part = { a, b: z, depth, priority: 0, breakLine: false };
    const m = point(interpolate(a.t, z.t, 0.5));
    const q = point(interpolate(a.t, z.t, 0.25)),
      r = point(interpolate(a.t, z.t, 0.75));
    if (!m || !q || !r) {
      limited = true;
      part.breakLine = true;
      done.push(part);
      return;
    }
    part.mid = m;
    const five = [a, q, m, r, z];
    if (five.every((p) => !p.ok)) {
      done.push(part);
      return;
    }
    const invalid = five.some((p) => !p.ok);
    let error = 0;
    if (!invalid) {
      const x = px(a),
        y = py(a),
        u = px(z),
        w = py(z);
      for (let j = 1; j < 4; j++)
        error = Math.max(
          error,
          Math.hypot(
            px(five[j]) - interpolate(x, u, j / 4),
            py(five[j]) - interpolate(y, w, j / 4),
          ),
        );
      if (!Number.isFinite(error)) error = Infinity;
      const jump = Math.hypot(u - x, w - y);
      part.breakLine =
        jump >
          Math.max(v.width ?? D.width, v.height ?? D.height) *
            (v.dpr ?? D.dpr) && error > tol;
    } else part.breakLine = a.ok && z.ok;
    part.priority = invalid
      ? Infinity
      : Math.max(error / tol, width / (span * D.maxFraction));
    // A masked boundary is localized once its entire X interval is subpixel.
    // Viewport heuristic is only used for same-side offscreen probes.
    if (!fn.x && invalid && Math.abs(px(a) - px(z)) <= tol) {
      done.push(part);
      return;
    }
    if (
      !fn.x &&
      !invalid &&
      v.y &&
      width <= span * D.maxFraction &&
      (five.every((p) => p.y < v.y![0]) || five.every((p) => p.y > v.y![1]))
    ) {
      done.push(part);
      return;
    }
    if (part.priority <= 1) {
      done.push(part);
      return;
    }
    if (
      depth >= D.depth ||
      width <= span * D.minFraction ||
      a === m ||
      m === z
    ) {
      limited = true;
      done.push(part);
      return;
    }
    pending.push(part);
  }
  for (let i = 1; i < initial.length; i++)
    consider(initial[i - 1], initial[i], 0);
  let emitted = initial.length;
  while (pending.heap.length) {
    b.poll(b.splits);
    if (
      b.splits >= b.caps.subdivisions ||
      b.points + emitted >= b.caps.points ||
      b.work + 6 * fn.cost > b.caps.work ||
      b.calls + 6 * fn.calls > b.caps.evaluations
    ) {
      limited = true;
      done.push(...pending.heap);
      break;
    }
    const p = pending.pop();
    b.splits++;
    emitted++;
    consider(p.a, p.mid!, p.depth + 1);
    consider(p.mid!, p.b, p.depth + 1);
  }
  done.sort((a, b) => dir * (a.a.t - b.a.t));
  b.reserve(emitted);
  const result = allocate(
    id,
    new Float64Array(emitted),
    new Float64Array(emitted),
  );
  result.evaluations = b.calls - calls;
  for (let i = 0; i < emitted; i++) {
    const p = i ? done[i - 1].b : initial[0];
    result.argument[i] = p.t;
    if (p.ok) {
      result.x[i] = p.x;
      result.y[i] = p.y;
    } else {
      if (!fn.x) result.x[i] = p.t;
      gap(result, i, b);
    }
    if (i && done[i - 1].breakLine) gap(result, i, b, false, "BREAK");
  }
  if (limited) result.status = "LIMITED";
  return result;
}
