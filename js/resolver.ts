import { recurrence } from "./recurrence";
import { implicit } from "./implicit";
import { field } from "./field";
import {
  Budget,
  check,
  ComputeError,
  allocate,
  gap,
  keys,
  scope,
} from "./safety";
import { Compiler } from "./fpel";
import { graph, type Plan } from "./graph";
import { adaptive } from "./adaptive";
import { sample } from "./fixed";
import { sequence } from "./sequence";
import { derive } from "./derive";
import type { Recipe, Settings, Result, Snapshot } from "./types";

function compute(
  plan: Plan,
  parents: Result[],
  plans: Map<string, Plan>,
  recipe: Recipe,
  b: Budget,
  memo: Map<string, Float64Array>,
  prefix?: Result,
) {
  const input = plan.input,
    strict = input.errors === "strict";
  if ("source" in input) {
    const s = input.source;
    if (s.kind === "implicit") return implicit(plan, s, parents, b, strict);
    if (s.kind === "scalarField" || s.kind === "measuredField")
      return field(plan, s, parents, b, strict);
    check(
      !parents.some((p) => p.shape),
      "GRID",
      "A field requires a field consumer",
    );
    if (s.kind === "recurrence")
      return recurrence(plan, s, parents[0], b, strict, prefix);
    if (s.kind === "derived")
      return derive(plan, s.alignment, parents, plans, b, memo, strict);
    if (s.kind === "transform")
      return sequence(input.id, s, parents[0], b, strict);
    return s.sampling.mode === "adaptive"
      ? adaptive(
          input.id,
          s.domain,
          s.sampling,
          plan.fn!,
          b,
          strict,
          recipe.view ?? {},
        )
      : sample(
          input.id,
          s.domain,
          s.sampling,
          plan.fn!,
          b,
          s.kind === "discrete",
          strict,
          parents[0],
        );
  }
  const n = "columns" in input ? input.columns.x.length : input.data.length;
  check(n > 0, "GRID", "Empty raw series");
  b.reserve(n);
  b.charge(n);
  const r = allocate(input.id, new Float64Array(n));
  for (let i = 0; i < n; i++) {
    b.poll(i);
    let x, y;
    if ("columns" in input) {
      x = input.columns.x[i];
      y = input.columns.mask?.[i] ? null : input.columns.y[i];
    } else {
      const row = input.data[i];
      keys(row, "x y", "x y");
      x = row.x;
      y = row.y;
    }
    check(
      Number.isFinite(x) && (y === null || typeof y === "number"),
      "GRID",
      "Invalid raw data",
    );
    r.x[i] = x;
    if (y === null || !Number.isFinite(y)) gap(r, i, b, strict);
    else r.y[i] = y;
  }
  return r;
}
type Entry = { plan: Plan; result: Result };
export function createResolver(settings: Settings = {}) {
  const compiler = new Compiler();
  let revision = 0,
    previous = new Map<string, Entry>(),
    disposed = false;
  const options = { ...settings, limits: { ...settings.limits } };
  function resolve(recipe: Recipe): Snapshot {
    check(!disposed, "DESTROYED", "Resolver destroyed");
    const b = new Budget(options);
    const { plans, order, children } = graph(
      recipe,
      b,
      compiler,
      !!options.local,
    );
    const next = new Map<string, Entry>(),
      dirty = new Set<string>(),
      memo = new Map<string, Float64Array>();
    let limited = false;
    for (const name of order) {
      const plan = plans.get(name)!;
      const prior = previous.get(name);
      let result: Result;
      try {
        if (
          prior &&
          prior.plan.signature === plan.signature &&
          prior.plan.identity === plan.identity &&
          prior.plan.arguments === plan.arguments &&
          !plan.ids.some((p) => dirty.has(p)) &&
          prior.result.status === "OK"
        ) {
          result = prior.result;
          if (result.shape) b.field(result.x.length);
          else b.reserve(result.x.length);
        } else {
          const parents = plan.ids.map((p) => next.get(p)!.result);
          result = scope(name, "source", () =>
            compute(
              plan,
              parents,
              plans,
              recipe,
              b,
              memo,
              plan.prefix &&
                prior?.plan.prefix === plan.prefix &&
                !plan.ids.some((p) => dirty.has(p))
                ? prior.result
                : undefined,
            ),
          );
          result.revision = revision + 1;
          result.dependencies = plan.ids;
          if (parents.some((p) => p.status === "LIMITED"))
            result.status = "LIMITED";
          dirty.add(name);
        }
      } catch (err) {
        if (err instanceof ComputeError) {
          const affected = new Set([name]);
          for (const node of affected)
            for (const child of children.get(node)!) affected.add(child);
          err.affected = [...affected];
        }
        throw err;
      }
      limited ||= result.status === "LIMITED";
      next.set(name, { plan, result });
    }
    b.poll();
    previous = next;
    return {
      series: recipe.sources.map((s) => next.get(s.id)!.result),
      revision: ++revision,
      order,
      recomputed: [...dirty],
      evaluations: b.calls,
      work: b.work,
      bytes: b.bytes,
      status: limited ? "LIMITED" : "OK",
    };
  }
  return {
    resolve,
    get compilations() {
      return compiler.compilations;
    },
    destroy() {
      previous.clear();
      compiler.clear();
      disposed = true;
    },
  };
}
export function resolveSources(recipe: Recipe, settings: Settings = {}) {
  return createResolver(settings).resolve(recipe);
}
