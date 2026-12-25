import type { Result, Transform } from "./types";
import { allocate, Budget, check, gap } from "./safety";

export function sequence(
  id: string,
  t: Transform,
  parent: Result,
  b: Budget,
  strict: boolean,
) {
  const { x, y, mask } = parent,
    n = x.length;
  b.reserve(n);
  b.charge(n * 8);
  b.space(n * 4);
  const out = allocate(id, x, parent.argument);
  const segments = (out.segments = new Uint32Array(n));
  let run = 0,
    total = 0,
    corr = 0,
    segment = 0;
  function add(value: number) {
    const corrected = value - corr;
    const next = total + corrected;
    corr = next - total - corrected;
    total = next;
  }
  for (let i = 0; i < n; i++) {
    b.poll(i);
    const v = y[i];
    if (mask[i]) {
      run = total = corr = 0;
      gap(out, i, b);
      continue;
    }
    if (!run) segment++;
    segments[i] = segment;
    run++;
    let z: number;
    switch (t.operator) {
      case "offset":
        z = v + t.value;
        break;
      case "scale":
        z = v * t.value;
        break;
      case "movingAverage":
        if (run > t.window) add(-y[i - t.window]);
        add(v);
        if (run < t.window) {
          gap(out, i, b);
          continue;
        }
        z = total / t.window;
        break;
      case "difference":
      case "lag":
        if (run <= t.window) {
          gap(out, i, b);
          continue;
        }
        z = t.operator === "lag" ? y[i - t.window] : v - y[i - t.window];
        break;
      case "cumulative":
        add(v);
        z = total;
        break;
      case "derivative":
      case "integral": {
        if (run === 1) {
          if (t.operator === "derivative") gap(out, i, b);
          continue;
        }
        const dx = x[i] - x[i - 1];
        check(dx > 0 && Number.isFinite(dx), "GRID", "Increasing X required");
        if (t.operator === "derivative") z = (v - y[i - 1]) / dx;
        else {
          add((y[i - 1] / 2 + v / 2) * dx);
          z = total;
        }
        break;
      }
    }
    if (!Number.isFinite(z)) {
      gap(out, i, b, strict);
      run = total = corr = 0;
    } else out.y[i] = z;
  }
  return out;
}
