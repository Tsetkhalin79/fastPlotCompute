import { check, limit, record } from "./safety";
import { SAMPLING, DOCUMENT_LIMITS } from "./defaults";
import type { Snapshot, Result } from "./types";
export function portable(value: unknown) {
  let items = 0;
  function visit(o: unknown, depth: number) {
    limit(
      depth <= DOCUMENT_LIMITS.depth && ++items <= DOCUMENT_LIMITS.items,
      "JSON",
    );
    if (
      o === null ||
      typeof o === "boolean" ||
      typeof o === "string" ||
      Number.isFinite(o)
    )
      return;
    if (Array.isArray(o)) {
      limit(o.length <= DOCUMENT_LIMITS.items, "array");
      for (const x of o) visit(x, depth + 1);
    } else {
      check(
        record(o),
        "UNSUPPORTED_SOURCE",
        "Only portable JSON sources can be saved",
      );
      for (const k of Object.keys(o)) {
        check(!["__proto__", "prototype", "constructor"].includes(k));
        visit(o[k], depth + 1);
      }
    }
  }
  visit(value, 0);
  const text = JSON.stringify(value);
  limit(
    text.length <= SAMPLING.inputBytes &&
      new TextEncoder().encode(text).length <= SAMPLING.inputBytes,
    "JSON size",
  );
  return text;
}
export function rows(r: Result) {
  return Array.from(r.x, (x, j) => ({
    x: Number.isFinite(x) ? x : r.argument[j],
    y: r.mask[j] ? null : r.y[j],
  }));
}
export function inspectPoint(snapshot: Snapshot, id: string, index: number) {
  const r = snapshot.series.find((s) => s.id === id);
  check(
    r && Number.isInteger(index) && index >= 0 && index < r.x.length,
    "INDEX",
    "Unknown point",
  );
  return {
    id,
    index,
    x: r.x[index],
    y: r.mask[index] ? null : r.y[index],
    argument: r.argument[index],
    dependencies: r.dependencies,
    sourceIndex: r.provenance?.[index],
    revision: r.revision,
  };
}
