import { SAMPLING, PORTABLE_LIMITS } from "./defaults";
import { check, fail, id, limit } from "./safety";
import { parse, tokenize, error, type Tree } from "./parser";
import type { Limits } from "./types";
type Op = (a: number, b: number, c: number) => number;
const unary = new Map<string, (a: number) => number>([
  ["sin", Math.sin],
  ["cos", Math.cos],
  ["tan", Math.tan],
  ["asin", Math.asin],
  ["acos", Math.acos],
  ["atan", Math.atan],
  ["sinh", Math.sinh],
  ["cosh", Math.cosh],
  ["tanh", Math.tanh],
  ["sqrt", Math.sqrt],
  ["cbrt", Math.cbrt],
  ["exp", Math.exp],
  ["ln", Math.log],
  ["log2", Math.log2],
  ["log10", Math.log10],
  ["abs", Math.abs],
  ["sign", Math.sign],
  ["round", (a) => (a < 0 ? -Math.round(-a) : Math.round(a))],
  ["floor", Math.floor],
  ["ceil", Math.ceil],
  ["trunc", Math.trunc],
]);
const binary = new Map<string, Op>([
  ["atan2", (a, b) => (a === 0 && b === 0 ? NaN : Math.atan2(a, b))],
  ["pow", Math.pow],
  ["min", (a, b) => Math.min(a, b)],
  ["max", (a, b) => Math.max(a, b)],
]);
const ops = new Map<string, Op>([
  ["+", (a, b) => a + b],
  ["-", (a, b) => a - b],
  ["*", (a, b) => a * b],
  ["/", (a, b) => a / b],
  ["%", (a, b) => a % b],
  ["^", Math.pow],
  ["==", (a, b) => +(a === b)],
  ["!=", (a, b) => +(a !== b)],
  ["<", (a, b) => +(a < b)],
  ["<=", (a, b) => +(a <= b)],
  [">", (a, b) => +(a > b)],
  [">=", (a, b) => +(a >= b)],
]);
const constants = new Map([
  ["pi", Math.PI],
  ["e", Math.E],
  ["true", 1],
  ["false", 0],
]);
const reserved = new Set([
  ...constants.keys(),
  ...unary.keys(),
  ...binary.keys(),
  "and",
  "or",
  "not",
  "clamp",
  "if",
]);
export function binding(name: string) {
  id(name);
  check(!reserved.has(name), "UNBOUND", "Reserved name " + name);
}
type Run = (slots: Float64Array) => number;
type Term = { run: Run; bool: boolean; cost: number };
const finite = (v: number) => (Number.isFinite(v) ? v : NaN);
export type Program = Readonly<{
  run: Run;
  cost: number;
  used: readonly string[];
}>;
export function lower(tree: Tree, names: string[]): Program {
  const used = new Set<string>();
  const slots = new Map(names.map((s, i) => [s, i]));
  function visit(t: Tree): Term {
    const { token, call } = t,
      op = token.s;
    const args = t.args.map(visit);
    const [a, b, c] = args;
    const cost = 1 + args.reduce((n, k) => n + k.cost, 0);
    const arity = (n: number) => {
      if (n !== args.length)
        error(token, "ARITY", op + " expects " + n + " arguments");
    };
    const types = (ok: boolean) => {
      if (!ok) error(token, "TYPE", "Incompatible operands for " + op);
    };
    if (!a && !call) {
      if (/^[0-9]/.test(op)) {
        const value = Number(op);
        if (!Number.isFinite(value))
          error(token, "NONFINITE_LITERAL", "Nonfinite literal");
        return { run: () => value, bool: false, cost };
      }
      const constant = constants.get(op);
      if (constant !== undefined)
        return {
          run: () => constant,
          bool: op === "true" || op === "false",
          cost,
        };
      const index = slots.get(op);
      if (index === undefined)
        return error(token, "UNBOUND", "Unknown identifier " + op);
      used.add(op);
      return { run: (v) => v[index], bool: false, cost };
    }
    if (call && op === "if") {
      arity(3);
      types(a.bool && b.bool === c.bool);
      return {
        bool: b.bool,
        cost: 1 + a.cost + Math.max(b.cost, c.cost),
        run: (v) => {
          const condition = a.run(v);
          return Number.isNaN(condition)
            ? NaN
            : condition
              ? b.run(v)
              : c.run(v);
        },
      };
    }
    if (!call && (op === "and" || op === "or")) {
      types(a.bool && b.bool);
      return {
        bool: true,
        cost,
        run: (v) => {
          const x = a.run(v);
          return Number.isNaN(x) || x === (op === "or" ? 1 : 0) ? x : b.run(v);
        },
      };
    }
    if (!call && !b) {
      types((op === "not") === a.bool);
      return {
        bool: a.bool,
        cost,
        run:
          op === "not"
            ? (v) => 1 - a.run(v)
            : op === "-"
              ? (v) => -a.run(v)
              : a.run,
      };
    }
    if (call && unary.has(op)) {
      arity(1);
      types(!a.bool);
      const fn = unary.get(op)!;
      return {
        bool: false,
        cost: cost + SAMPLING.transcendentalCost - 1,
        run: (v) => finite(fn(a.run(v))),
      };
    }
    if (call && op === "clamp") {
      arity(3);
      types(!a.bool && !b.bool && !c.bool);
      return {
        bool: false,
        cost,
        run: (v) => {
          const x = a.run(v),
            l = b.run(v),
            h = c.run(v);
          return l <= h ? Math.max(l, Math.min(h, x)) : NaN;
        },
      };
    }
    const fn = (call ? binary : ops).get(op);
    if (!fn) return error(token, "FUNCTION", "Unknown function " + op);
    arity(2);
    types(op === "==" || op === "!=" ? a.bool === b.bool : !a.bool && !b.bool);
    return {
      bool: !call && /[<>=!]/.test(op),
      cost: cost + (op === "^" || call ? SAMPLING.transcendentalCost - 1 : 0),
      run: (v) => {
        const x = a.run(v),
          y = b.run(v);
        return Number.isNaN(x) || Number.isNaN(y) ? NaN : finite(fn(x, y, 0));
      },
    };
  }
  const term = visit(tree);
  if (term.bool) error(tree.token, "TYPE", "Expected numeric result");
  return Object.freeze({
    cost: term.cost,
    run: term.run,
    used: Object.freeze([...used]),
  });
}
export class Compiler {
  private cache = new Map<string, Program>();
  compilations = 0;
  clear() {
    this.cache.clear();
  }
  compile(text: string, names: string[], caps: Limits = PORTABLE_LIMITS) {
    check(typeof text === "string", "SYNTAX", "Expected expression text");
    limit(text.length <= caps.length, "expression length");
    names.forEach(binding);
    check(new Set(names).size === names.length, "UNBOUND", "Duplicate binding");
    const key = JSON.stringify([
      1,
      text,
      names,
      caps.depth,
      caps.nodes,
      caps.names,
      caps.tokens,
    ]);
    const old = this.cache.get(key);
    if (old) return old;
    const program = lower(parse(tokenize(text, caps), caps), names);
    this.compilations++;
    while (this.cache.size >= caps.cache)
      this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, program);
    return program;
  }
}
export function evaluateExpression(
  text: string,
  values: Record<string, number> = {},
): number | null {
  const names = Object.keys(values);
  limit(names.length <= PORTABLE_LIMITS.parameters, "bindings");
  const slots = Float64Array.from(names, (n) => values[n]);
  if (!Object.values(values).every(Number.isFinite))
    fail("TYPE", "Expected finite numbers");
  const v = new Compiler().compile(text, names).run(slots);
  return Number.isFinite(v) ? v : null;
}
