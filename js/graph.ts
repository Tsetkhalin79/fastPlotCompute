import type {
  Input,
  Recipe,
  Parameters,
  Sampling,
  Transform,
  Alignment,
  Limits,
} from "./types";
import { Budget, keys, limit, check, id, record, scope, fail } from "./safety";
import { binding, Compiler, type Program } from "./fpel";
import { domain, type PointFn, trusted } from "./fixed";
import { validateView } from "./adaptive";
export type Plan = {
  input: Input;
  ids: string[];
  signature: string;
  prefix?: string;
  fn?: PointFn;
  expr?: Program;
  slots?: Float64Array;
  adaptive?: boolean;
  alias?: string[];
  identity?: unknown;
  arguments?: unknown;
};
const formula = "kind parameters language languageVersion";
const sourceKeys = "id revision errors";
function parameters(p: Parameters | undefined, c: Limits) {
  if (p === undefined) return;
  check(record(p));
  limit(Object.keys(p).length <= c.parameters, "parameters");
  for (const [k, v] of Object.entries(p)) {
    binding(k);
    check(Number.isFinite(v), "TYPE", "Invalid parameter " + k);
  }
}
function sampling(s: Sampling, c: Limits) {
  check(record(s), "GRID", "Missing sampling");
  switch (s.mode) {
    case "adaptive":
      keys(s, "mode tolerancePx breaks intervals");
      if (s.breaks !== undefined)
        check(
          Array.isArray(s.breaks) &&
            s.breaks.length <= 32 &&
            s.breaks.every(Number.isFinite),
        );
      if (s.tolerancePx !== undefined)
        check(Number.isFinite(s.tolerancePx) && s.tolerancePx > 0);
      break;
    case "fixed":
      if ("count" in s) {
        keys(s, "mode count");
        check(
          Number.isSafeInteger(s.count) && s.count > 0,
          "GRID",
          "Invalid count",
        );
        limit(s.count <= c.points, "points");
      } else {
        keys(s, "mode step");
        check(Number.isFinite(s.step) && s.step > 0, "GRID", "Invalid step");
      }
      break;
    case "reference":
      keys(s, "mode input");
      id(s.input);
      break;
    case "values":
      keys(s, "mode values");
      check(Array.isArray(s.values));
      limit(s.values.length <= c.points, "arguments");
      break;
    default:
      fail("GRID", "Unknown sampling mode");
  }
}
function alignment(a: Alignment, aliases: string[], c: Limits) {
  check(record(a), "GRID", "Missing alignment");
  if (a.mode === "reference") {
    keys(a, "mode reference modelEvaluation missing");
    check(
      aliases.includes(a.reference) &&
        a.modelEvaluation === "exact" &&
        a.missing === "gap",
      "REFERENCE",
      "Unknown reference alias or policy",
    );
  } else if (a.mode === "resample") {
    keys(a, "mode method domain sampling");
    check(
      ["linear", "nearest", "step"].includes(a.method) &&
        a.sampling?.mode === "fixed",
      "GRID",
      "Invalid interpolation",
    );
    domain(a.domain);
    sampling(a.sampling, c);
  } else {
    keys(a, "mode");
    check(
      ["exact", "union", "intersection", "index"].includes(a.mode),
      "GRID",
      "Unknown alignment",
    );
  }
}
function transform(t: Transform, c: Limits) {
  id(t.input);
  const fields = "kind operator input edge missing";
  check(
    (t.missing === undefined || t.missing === "reset") &&
      (t.edge === undefined || t.edge === "gap"),
  );
  switch (t.operator) {
    case "lag":
    case "difference":
    case "movingAverage":
      keys(t, fields + " window");
      check(
        Number.isSafeInteger(t.window) && t.window >= 1 && t.window <= c.points,
      );
      break;
    case "offset":
    case "scale":
      keys(t, fields + " value");
      check(Number.isFinite(t.value));
      break;
    case "derivative":
    case "cumulative":
    case "integral":
      keys(t, fields);
      break;
    default:
      fail("UNSUPPORTED_SOURCE", "Unknown transform");
  }
}
function prepare(
  input: Input,
  recipe: Recipe,
  compiler: Compiler,
  b: Budget,
  local: boolean,
): Plan {
  const c = b.caps;
  const plan: Plan = { input, ids: [], signature: "" };
  const rev = input.revision ?? 0;
  check(Number.isSafeInteger(rev) && rev >= 0);
  if (input.errors !== undefined)
    check(input.errors === "gap" || input.errors === "strict");
  if ("data" in input || "columns" in input) {
    if ("data" in input) {
      keys(input, sourceKeys + " data");
      check(Array.isArray(input.data));
      limit(input.data.length <= c.points, "raw points");
      plan.identity = input.data;
    } else {
      keys(input, sourceKeys + " columns");
      check(local, "UNSUPPORTED_SOURCE", "Columns are local only");
      const { x, y, mask } = input.columns;
      check(
        x instanceof Float64Array &&
          y instanceof Float64Array &&
          x.length === y.length &&
          (!mask || (mask instanceof Uint8Array && mask.length === x.length)),
      );
      limit(x.length <= c.points, "columns");
      plan.identity = input.columns;
    }
    plan.signature = "raw:" + rev + ":" + input.errors;
    return plan;
  }
  keys(input, sourceKeys + " source");
  const s = input.source;
  check(record(s), "UNSUPPORTED_SOURCE", "Invalid source");
  if (s.kind === "measuredField") {
    keys(s, "kind grid values", "kind grid values");
    check(Array.isArray(s.values));
    limit(s.values.length <= c.cells, "cells");
    plan.signature = JSON.stringify([s, rev, input.errors]);
    return plan;
  }
  if (s.kind === "transform") {
    transform(s, c);
    plan.ids = [s.input];
    plan.signature = JSON.stringify([s, input.errors, rev]);
    return plan;
  }
  check(
    [
      "recurrence",
      "implicit",
      "scalarField",
      "derived",
      "function",
      "parametric",
      "discrete",
    ].includes(s.kind),
    "UNSUPPORTED_SOURCE",
    "Unsupported source kind",
  );
  parameters(s.parameters, c);
  const p = { ...recipe.parameters, ...s.parameters };
  parameters(p, c);
  const names = Object.keys(p).sort();
  const callback = "evaluate" in s;
  if (s.kind === "recurrence") {
    keys(s, formula + " initial count input expression");
    check(
      Array.isArray(s.initial) &&
        s.initial.length > 0 &&
        s.initial.length <= c.history &&
        s.initial.every(Number.isFinite),
      "INITIAL",
    );
    limit(
      Number.isSafeInteger(s.count) &&
        s.count >= s.initial.length &&
        s.count <= c.points,
      "steps",
    );
    check(!names.some((k) => /^prev[0-9]+$/.test(k)), "BINDING");
    plan.alias = ["n", ...s.initial.map((_, i) => "prev" + (i + 1))];
    if (s.input !== undefined) {
      id(s.input);
      plan.ids = [s.input];
      plan.alias.push("u");
    }
  } else if (s.kind === "implicit") {
    keys(s, formula + " grid expression level");
    check(Number.isFinite(s.level) && record(s.grid), "GRID");
    plan.alias = ["x", "y"];
    if ("input" in s.grid) {
      keys(s.grid, "input");
      id(s.grid.input);
      plan.ids = [s.grid.input];
    }
  } else if (s.kind === "scalarField") {
    keys(s, formula + " grid expression sources");
    plan.alias = ["x", "y"];
    if (s.sources !== undefined) {
      check(record(s.sources) && s.grid === undefined);
      const aliases = Object.keys(s.sources);
      limit(aliases.length > 0 && aliases.length <= c.aliases, "aliases");
      aliases.forEach(binding);
      plan.alias.push(...aliases);
      plan.ids = Object.values(s.sources);
    } else {
      check(record(s.grid));
      if ("input" in s.grid) {
        keys(s.grid, "input");
        plan.ids = [s.grid.input];
      }
    }
    plan.ids.forEach(id);
  } else if (s.kind === "derived") {
    keys(s, formula + " sources expression alignment");
    check(record(s.sources));
    const alias = Object.keys(s.sources);
    limit(alias.length > 0 && alias.length <= c.aliases, "aliases");
    alias.forEach(binding);
    plan.alias = alias;
    plan.ids = Object.values(s.sources);
    plan.ids.forEach(id);
    alignment(s.alignment, alias, c);
  } else {
    const pair = s.kind === "parametric";
    keys(
      s,
      (callback
        ? "kind parameters evaluate"
        : formula + (pair ? " expressions" : " expression")) +
        " domain sampling variable",
    );
    const variable =
      s.variable ?? (pair ? "t" : s.kind === "discrete" ? "n" : "x");
    binding(variable);
    plan.alias = [variable];
    domain(s.domain, s.kind === "discrete");
    sampling(s.sampling, c);
    if (pair)
      check(
        s.sampling.mode !== "reference",
        "GRID",
        "Parametric grid requires t",
      );
    if (s.sampling.mode === "reference") plan.ids = [s.sampling.input];
    if (s.sampling.mode === "adaptive") {
      check(
        s.kind !== "discrete",
        "GRID",
        "Discrete inputs require fixed arguments",
      );
      plan.adaptive = true;
    }
    if (callback) {
      check(local, "CALLBACK", "Callback is local only");
      plan.fn = trusted(s.evaluate, p, pair);
      plan.identity = s.evaluate;
    }
  }
  const used = new Set<string>();
  if (!callback) {
    check(
      s.language === "fpel" && s.languageVersion === 1,
      "VERSION",
      "Unsupported FPEL version",
    );
    const context = [...plan.alias, ...names];
    const slots = new Float64Array(context.length);
    names.forEach((name, i) => (slots[i + plan.alias!.length] = p[name]));
    function program(text: string, path: string) {
      const pr = scope(input.id, "source." + path, () =>
        compiler.compile(text, context, c),
      );
      pr.used.forEach((n) => used.add(n));
      return pr;
    }
    if (
      s.kind === "derived" ||
      s.kind === "scalarField" ||
      s.kind === "implicit" ||
      s.kind === "recurrence"
    ) {
      plan.expr = program(s.expression, "expression");
      plan.slots = slots;
      if (s.kind === "recurrence")
        check(
          plan.expr.used.includes("prev" + s.initial.length),
          "INITIAL",
          "Initial history must match the largest lag",
        );
    } else {
      if (s.kind === "parametric") keys(s.expressions, "x y", "x y");
      const x =
        s.kind === "parametric"
          ? program(s.expressions.x, "expressions.x")
          : undefined;
      const y =
        s.kind === "parametric"
          ? program(s.expressions.y, "expressions.y")
          : program(s.expression, "expression");
      plan.fn = {
        cost: y.cost + (x?.cost ?? 0),
        calls: x ? 2 : 1,
        x: x
          ? (t) => {
              slots[0] = t;
              return x.run(slots);
            }
          : undefined,
        y: (t) => {
          slots[0] = t;
          return y.run(slots);
        },
      };
    }
  }
  // Exclude styling and unused parameter values from invalidation.
  const descriptor = { ...s, parameters: undefined, evaluate: undefined };
  if ("sampling" in s && s.sampling.mode === "values") {
    plan.arguments = s.sampling.values;
    Object.assign(descriptor, { sampling: { mode: "values" } });
  }
  if (s.kind === "recurrence") Object.assign(descriptor, { count: undefined });
  plan.signature = JSON.stringify([
    rev,
    input.errors,
    descriptor,
    names
      .filter((n) => callback || used.has(n))
      .map((n) => [n, Object.is(p[n], -0) ? "-0" : p[n]]),
    plan.adaptive ? recipe.view : undefined,
  ]);
  if (s.kind === "recurrence") {
    plan.prefix = plan.signature;
    plan.signature += ":" + s.count;
  }
  return plan;
}
export function graph(
  recipe: Recipe,
  b: Budget,
  compiler: Compiler,
  local: boolean,
) {
  const c = b.caps;
  check(
    record(recipe) && Array.isArray(recipe.sources) && recipe.sources.length,
  );
  limit(recipe.sources.length <= c.sources, "sources");
  parameters(recipe.parameters, c);
  validateView(recipe.view ?? {});
  const plans = new Map<string, Plan>(),
    children = new Map<string, string[]>(),
    depth = new Map<string, number>();
  for (const input of recipe.sources) {
    check(record(input));
    id(input.id);
    check(!plans.has(input.id), "DUPLICATE", "Duplicate ID " + input.id);
    const plan = scope(input.id, "source", () =>
      prepare(input as Input, recipe, compiler, b, local),
    );
    plans.set(input.id, plan);
    children.set(input.id, []);
  }
  let edges = 0;
  const count = new Map<string, number>();
  for (const [name, p] of plans) {
    count.set(name, p.ids.length);
    for (const parent of p.ids)
      scope(name, "source", () => {
        const list = children.get(parent);
        check(list, "REFERENCE", "Unknown source " + parent);
        limit(
          ++edges <= c.edges && list.push(name) <= c.fanOut,
          "edges or fan-out",
        );
        const node = plans.get(parent)!;
        if (node.adaptive) {
          const src = "source" in p.input ? p.input.source : undefined;
          check(
            src?.kind === "derived" &&
              src.alignment.mode === "reference" &&
              p.ids[p.alias!.indexOf(src.alignment.reference)] !== parent &&
              node.fn &&
              !node.fn.x,
            "GRID",
            "Adaptive geometry cannot be a data grid",
          );
        }
      });
  }
  const order: string[] = [];
  // Bounded (16 vertices) stable Kahn selection.
  while (order.length < plans.size) {
    const ready = [...count].find(([, n]) => !n);
    if (!ready) {
      const chain: string[] = [];
      let node = count.keys().next().value!;
      while (!chain.includes(node)) {
        chain.push(node);
        node = plans.get(node)!.ids.find((k) => count.has(k))!;
      }
      scope(node, "source", () =>
        fail(
          "CYCLE",
          "Cyclic dependency: " +
            chain.slice(chain.indexOf(node)).concat(node).join(" -> "),
        ),
      );
      break;
    }
    const [name] = ready;
    const level =
      1 + Math.max(0, ...plans.get(name)!.ids.map((p) => depth.get(p)!));
    limit(level <= c.graphDepth, "graph depth");
    depth.set(name, level);
    count.delete(name);
    order.push(name);
    for (const child of children.get(name)!)
      count.set(child, count.get(child)! - 1);
  }
  return { plans, order, children };
}
