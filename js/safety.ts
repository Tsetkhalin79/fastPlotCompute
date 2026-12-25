import {
  LOCAL_LIMITS,
  PORTABLE_LIMITS,
  SAMPLING,
} from "./defaults";
import type { Diagnostic, Limits, Result, Settings } from "./types";

export class ComputeError extends Error {
  affected: string[] = [];
  constructor(public readonly diagnostic: Diagnostic) {
    super(diagnostic.message);
    this.name = "ComputeError";
  }
}
export function fail(
  code: string,
  message: string,
  start = 0,
  end = start,
): never {
  throw new ComputeError({ code, message, start, end, sourceId: "", path: "" });
}
export function check(
  ok: unknown,
  code = "INVALID_SOURCE",
  message = "Invalid source descriptor",
): asserts ok {
  if (!ok) fail(code, message);
}
export function limit(ok: unknown, what: string): asserts ok {
  if (!ok) fail("LIMIT", "Exceeded " + what + " budget");
}
export function record(o: unknown): o is Record<string, unknown> {
  return (
    o !== null &&
    typeof o === "object" &&
    (Object.getPrototypeOf(o) === Object.prototype ||
      Object.getPrototypeOf(o) === null)
  );
}
export function keys(o: unknown, allowed: string, required = "") {
  check(
    record(o) &&
      Object.keys(o).every((k) => allowed.split(" ").includes(k) && k !== "") &&
      (!required ||
        required
          .split(" ")
          .every((k) => Object.prototype.hasOwnProperty.call(o, k))),
  );
}
export function id(name: unknown): asserts name is string {
  check(
    typeof name === "string" &&
      name.length <= PORTABLE_LIMITS.names &&
      /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) &&
      !["__proto__", "constructor", "prototype"].includes(name),
    "INVALID_ID",
    "Invalid or unsafe identifier",
  );
}
export class Budget {
  readonly caps: Limits;
  calls = 0;
  bytes = 0;
  work = 0;
  points = 0;
  cells = 0;
  field(n: number) {
    limit(
      Number.isSafeInteger(n) && n > 0 && (this.cells += n) <= this.caps.cells,
      "cells",
    );
    this.space(n * 25);
  }
  splits = 0;
  private until: number;
  constructor(private options: Settings = {}) {
    const caps: Limits = {
      ...(options.local ? LOCAL_LIMITS : PORTABLE_LIMITS),
    };
    for (const [key, value] of Object.entries(options.limits ?? {})) {
      const k = key as keyof Limits;
      check(
        Object.prototype.hasOwnProperty.call(caps, k) &&
          Number.isSafeInteger(value) &&
          value > 0 &&
          value <= caps[k],
        "LIMIT",
        "Invalid resource limit",
      );
      caps[k] = value;
    }
    this.caps = caps;
    this.until = performance.now() + caps.timeoutMs;
    this.poll();
  }
  poll(i = 0) {
    if (i % SAMPLING.checkpoint === 0) {
      if (this.options.signal?.aborted)
        fail("CANCELLED", "Computation cancelled");
      limit(performance.now() <= this.until, "elapsed time");
    }
  }
  space(n: number) {
    limit(
      Number.isSafeInteger(n) && n >= 0 && (this.bytes += n) <= this.caps.bytes,
      "memory",
    );
  }
  charge(n: number, calls = 0) {
    limit((this.work += n) <= this.caps.work, "work");
    limit((this.calls += calls) <= this.caps.evaluations, "evaluation");
  }
  reserve(n: number) {
    limit(
      Number.isSafeInteger(n) &&
        n >= 0 &&
        (this.points += n) <= this.caps.points,
      "sample",
    );
    this.space(n * 25);
  }
}
export function allocate(id: string, x: Float64Array, argument = x): Result {
  return {
    id,
    x,
    argument,
    y: new Float64Array(x.length),
    mask: new Uint8Array(x.length),
    gaps: 0,
    status: "OK",
    diagnostics: [],
    dependencies: [],
    revision: 0,
    evaluations: 0,
  };
}
export function gap(
  r: Result,
  i: number,
  b: Budget,
  strict = false,
  code = "GAP",
) {
  if (strict) fail("EVALUATION", "Invalid sample at index " + i);
  if (!r.mask[i]) r.gaps++;
  r.mask[i] = 1;
  if (r.diagnostics.length < b.caps.diagnostics)
    r.diagnostics.push({
      code,
      sourceId: r.id,
      index: i,
      path: "source",
      start: 0,
      end: 0,
      message:
        code === "BREAK"
          ? "Suspected discontinuity"
          : "Missing or invalid sample",
    });
}
export function scope<T>(sourceId: string, path: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ComputeError) {
      err.diagnostic.sourceId ||= sourceId;
      err.diagnostic.path ||= path;
    }
    throw err;
  }
}
