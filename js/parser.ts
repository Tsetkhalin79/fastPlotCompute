import { fail, limit } from "./safety";
import type { Limits } from "./types";

type Token = { s: string; at: number };
export type Tree = { token: Token; args: Tree[]; call: boolean; depth: number };
export function error(t: Token, code: string, message: string): never {
  return fail(code, message, t.at, t.at + t.s.length);
}
export function tokenize(text: string, caps: Limits) {
  const tokens: Token[] = [];
  limit(text.length <= caps.length, "expression length");
  const word =
    /[A-Za-z_][a-zA-Z0-9_]*|[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|<=|>=|==|!=|[(),+*/%^<>-]/y;
  let at = 0;
  while (at < text.length) {
    if (" \n\r\t".includes(text[at])) {
      at++;
      continue;
    }
    word.lastIndex = at;
    const s = word.exec(text)?.[0];
    if (!s)
      fail(
        "TOKEN",
        "Invalid character",
        at,
        at +
          new TextEncoder().encode(String.fromCodePoint(text.codePointAt(at)!))
            .length,
      );
    limit(tokens.length < caps.tokens, "tokens");
    if (/^[a-zA-Z_]/.test(s))
      limit(s.length <= caps.names, "identifier length");
    tokens.push({ s, at });
    at += s.length;
  }
  tokens.push({ s: "", at });
  return tokens;
}
const priority = new Map<string, number>([
  ["or", 1],
  ["and", 2],
  ["==", 4],
  ["!=", 4],
  ["<", 4],
  [">", 4],
  ["<=", 4],
  [">=", 4],
  ["+", 5],
  ["-", 5],
  ["*", 6],
  ["/", 6],
  ["%", 6],
  ["^", 8],
]);
export function parse(tokens: Token[], caps: Limits) {
  let i = 0,
    count = 0;
  const peek = () => tokens[i].s;
  function expect(s: string) {
    if (peek() !== s) error(tokens[i], "SYNTAX", "Expected " + s);
    i++;
  }
  function node(token: Token, args: Tree[] = [], call = false): Tree {
    const depth = 1 + Math.max(0, ...args.map((a) => a.depth));
    limit(++count <= caps.nodes && depth <= caps.depth, "AST size or depth");
    return { token, args, call, depth };
  }
  function expr(min: number, depth: number): Tree {
    limit(depth <= caps.depth, "nesting");
    const tok = tokens[i++],
      s = tok.s;
    let left: Tree;
    if (s === "(") {
      left = expr(1, depth + 1);
      expect(")");
    } else if (s === "+" || s === "-" || (s === "not" && min <= 3)) {
      left = node(tok, [expr(s === "not" ? 3 : 7, depth + 1)]);
    } else if (/^[0-9]/.test(s)) left = node(tok);
    else if (/^[A-Za-z_]/.test(s) && !["and", "or", "not"].includes(s)) {
      if (peek() === "(") {
        i++;
        const args: Tree[] = [];
        if (peek() !== ")")
          while (true) {
            if (args.length >= 3)
              error(tok, "ARITY", "At most three arguments");
            args.push(expr(1, depth + 1));
            if (peek() !== ",") break;
            i++;
          }
        expect(")");
        left = node(tok, args, true);
      } else left = node(tok);
    } else return error(tok, "SYNTAX", "Expected expression");
    let comparison = false;
    for (;;) {
      const p = priority.get(peek()) ?? 0;
      if (p < min) return left;
      const op = tokens[i++];
      if (p === 4 && comparison) error(op, "SYNTAX", "Chained comparison");
      comparison = p === 4;
      left = node(op, [left, expr(p === 8 ? 7 : p + 1, depth + 1)]);
    }
  }
  const tree = expr(1, 1);
  if (peek()) error(tokens[i], "SYNTAX", "Unexpected trailing input");
  return tree;
}
