import { it, expect } from "vitest";
import { Budget } from "../js/safety";
import { fixedGrid, sample, trusted } from "../js/fixed";

it("bounds counts, preserves endpoints and parameter order", () => {
  const grid = (a: number, b: number, count: number) =>
    Array.from(fixedGrid([a, b], { mode: "fixed", count }, new Budget()).x);
  expect(grid(-1e308, 1e308, 3)).toEqual([-1e308, 0, 1e308]);
  expect(grid(1, 1, 1)).toEqual([1]);
  expect(grid(4, 0, 3)).toEqual([4, 2, 0]);
  for (const [a, b, n] of [
    [0, 1, 0],
    [0, 1, 1],
    [1, 1, 3],
    [1, 1 + Number.EPSILON, 3],
    [0, 1, 1e12],
  ])
    expect(() => grid(a, b, n)).toThrow();
  for (const step of [0, -1, Number.MIN_VALUE])
    expect(() =>
      fixedGrid([1, 0], { mode: "fixed", step }, new Budget()),
    ).toThrow();
  expect([
    ...fixedGrid([1, 0], { mode: "fixed", step: 0.4 }, new Budget()).x,
  ]).toEqual([1, 0.6, 1 - 0.8, 0]);
  const result = sample(
    "circle",
    [0, 2 * Math.PI],
    { mode: "fixed", count: 5 },
    trusted((t: number) => [Math.cos(t), Math.sin(t)], {}, true),
    new Budget(),
    false,
    false,
  );
  expect([...result.x].map(Math.round).map((v) => v || 0)).toEqual([
    1, 0, -1, 0, 1,
  ]);
  expect(() =>
    sample(
      "n",
      [0, 3],
      { mode: "fixed", step: 2 },
      trusted(Math.sin, {}, false),
      new Budget(),
      true,
      false,
    ),
  ).toThrow();
});
import { readFileSync } from "node:fs";
import { evaluateExpression as scalar, Compiler } from "../js/fpel";
const fx = JSON.parse(
  readFileSync(
    new URL(
      "../spec/fixtures.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
it("uses the frozen FPEL corpus, lazy branches, finite intermediates and signed zero", () => {
  for (const [text, value, scope] of fx.values)
    expect(scalar(text, scope)).toBeCloseTo(value, 13);
  for (const [text, code, start] of fx.errors)
    expect(() => scalar(text, { x: 1 })).toThrowError(
      expect.objectContaining({
        diagnostic: expect.objectContaining({ code, start }),
      }),
    );
  for (const text of [
    "sqrt(-1)",
    "atan2(0,0)",
    "0^-1",
    "(1/0)^0",
    "clamp(x,3,2)",
    "ln(-1)",
    "if(1/0>0,0,1)",
  ])
    expect(scalar(text, { x: 1 })).toBeNull();
  expect(scalar("atan2(min(-0,0),-1)")).toBe(-Math.PI);
  expect(scalar("if(not (2>3) and true,if(false,sqrt(-1),2^3),1/0)")).toBe(8);
  const c = new Compiler();
  c.compile("x", ["x"]);
  c.compile("x", ["x"]);
  expect(c.compilations).toBe(1);
});
it("denies host syntax, oversized trees and reproducible malformed expressions", () => {
  for (const text of [
    "a.x",
    "constructor",
    "__proto__",
    "prototype",
    "window",
    "globalThis",
    "import('os')",
    "process",
    "fetch(1)",
    "require('fs')",
    "foo()",
    "eval(1)",
    "[0]",
    "x=>x",
    "new Function()",
    "1;2",
    "sin(true)",
    "if(true,2,y)",
    "1".repeat(2050),
    "(".repeat(60) + "1" + ")".repeat(60),
    "2^".repeat(66) + "2",
    "x+".repeat(270) + "x",
  ])
    expect(() => scalar(text)).toThrow();
  let seed = 17425;
  for (let i = 0; i < 500; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = seed % 31,
      text = "(".repeat(n) + seed + "%7" + ")".repeat(n);
    expect(scalar(text)).toBe(seed % 7);
    expect(() =>
      scalar(text + [".", "]", ";", "π", "@", "e-", "\u0000"][seed % 7]),
    ).toThrow();
  }
});
import { adaptive } from "../js/adaptive";
it("preserves curves, hard limits and avoids bridges across poles", () => {
  for (const f of [
    (x: number) => 1 / x,
    Math.tan,
    (x: number) => 1 / (x - 2),
    Math.sqrt,
    Math.log,
  ]) {
    const r = adaptive(
      "pole",
      [-3, 3],
      { mode: "adaptive" },
      trusted(f, {}, false),
      new Budget(),
      false,
      {},
    );
    expect(r.gaps).toBeGreaterThan(0);
    expect([...r.y].every(Number.isFinite)).toBe(true);
  }
  const circle = adaptive(
    "p",
    [0, 2 * Math.PI],
    { mode: "adaptive" },
    trusted((t: number) => [Math.cos(t), Math.sin(t)], {}, true),
    new Budget(),
    false,
    {},
  );
  expect(circle.gaps).toBe(0);
  for (let i = 1; i < circle.x.length; i++) {
    expect(circle.argument[i]).toBeGreaterThan(circle.argument[i - 1]);
    expect(Math.hypot(circle.x[i], circle.y[i])).toBeCloseTo(1, 13);
  }
  expect(
    adaptive(
      "s",
      [0, 90],
      { mode: "adaptive" },
      trusted(Math.sin, {}, false),
      new Budget({ limits: { points: 45 } }),
      false,
      {},
    ).status,
  ).toBe("LIMITED");
});
import { createResolver, resolveSources } from "../js/resolver";
import type { Input } from "../js/types";
const measured = {
  id: "measured",
  data: [
    { x: 0, y: 2.1 },
    { x: 1, y: 2.6 },
    { x: 2, y: 3.8 },
  ],
};
const [model, residual, average, spiral, squares] = fx.valid;
it("orders a diamond, reuses independent branches and computes measured residuals", () => {
  const engine = createResolver();
  const sources = [average, residual, model, measured, squares];
  const r = engine.resolve({ sources });
  expect(r.order.indexOf("model")).toBeLessThan(r.order.indexOf("residual"));
  expect([...r.series[0].mask]).toEqual(fx.grids[0].avgMask);
  fx.grids[0].residual.forEach((v: number, i: number) =>
    expect(r.series[1].y[i]).toBeCloseTo(v, 12),
  );
  expect(r.series[0].y[1]).toBeCloseTo(-0.05, 13);
  expect(engine.resolve({ sources }).recomputed).toEqual([]);
  const m = { ...model, source: { ...model.source, expression: "2+a*x" } };
  sources[2] = m;
  engine.resolve({ sources, parameters: { a: 0.8 } });
  const count = engine.compilations;
  expect(
    engine.resolve({ sources, parameters: { a: 0.7 } }).recomputed,
  ).toEqual(["model", "residual", "avg"]);
  expect(engine.compilations).toBe(count);
  expect(
    engine.resolve({ sources, parameters: { a: 0.7, z: 9 } }).recomputed,
  ).toEqual([]);
  const bad = { ...average, source: { ...average.source, input: "avg" } };
  expect(() => engine.resolve({ sources: [bad] })).toThrow(/Cyclic/);
  expect(
    engine.resolve({ sources, parameters: { a: 0.7 } }).recomputed,
  ).toEqual([]);
  engine.destroy();
  expect(() => engine.resolve({ sources })).toThrow();
});
it("checks fixtures, bindings, cancellation and budgets before evaluating", () => {
  for (const invalid of fx.invalid)
    expect(() => resolveSources({ sources: [invalid] })).toThrow();
  expect(() => resolveSources({ sources: [residual] })).toThrow(
    /Unknown source/,
  );
  const local = {
    id: "local",
    source: { ...model.source, evaluate: Math.sin },
  };
  expect(() => resolveSources({ sources: [local] })).toThrow();
  expect(() =>
    resolveSources({ sources: [model] }, { signal: AbortSignal.abort() }),
  ).toThrow();
  expect(() =>
    resolveSources({ sources: [model] }, { limits: { work: 1 } }),
  ).toThrow();
  const r = resolveSources({
    sources: [
      {
        ...spiral,
        source: { ...spiral.source, sampling: { mode: "fixed", count: 41 } },
      },
    ],
  }).series[0];
  for (let i = 0; i < 41; i++) {
    expect(Math.hypot(r.x[i], r.y[i])).toBeCloseTo(0.8 ** i, 12);
    if (i)
      expect(
        (r.x[i - 1] - r.x[i]) * r.x[i] + (r.y[i - 1] - r.y[i]) * r.y[i],
      ).toBeCloseTo(0, 12);
  }
});
it("resamples only between valid neighbours and resets every sequence at a gap", () => {
  const input = { id: "a", data: [1, 3, null, 5, 7].map((y, x) => ({ x, y })) };
  const sources: Input[] = [input];
  for (const operator of ["movingAverage", "lag", "difference"] as const)
    sources.push({
      id: operator,
      source: {
        kind: "transform",
        input: "a",
        operator,
        window: operator === "movingAverage" ? 2 : 1,
      },
    });
  for (const operator of ["cumulative", "derivative", "integral"] as const)
    sources.push({
      id: operator,
      source: { kind: "transform", input: "a", operator },
    });
  sources.push({
    id: "interp",
    source: {
      kind: "derived",
      language: "fpel",
      languageVersion: 1,
      sources: { v: "a" },
      alignment: {
        mode: "resample",
        method: "linear",
        domain: [0, 4],
        sampling: { mode: "fixed", step: 0.5 },
      },
      expression: "v",
    },
  });
  const res = resolveSources({ sources }).series.map((r) =>
    Array.from(r.y, (v, i) => (r.mask[i] ? null : v)),
  );
  expect(res.slice(1)).toEqual([
    [null, 2, null, null, 6],
    [null, 1, null, null, 5],
    [null, 2, null, null, 2],
    [1, 4, null, 5, 12],
    [null, 2, null, null, 2],
    [0, 2, null, 0, 6],
    [1, 2, 3, null, null, null, 5, 6, 7],
  ]);
});
it("keeps the previous graph on failure and isolates limits", () => {
  const e = createResolver();
  const ok = e.resolve({ sources: [model] });
  expect(() =>
    e.resolve({
      sources: [
        {
          id: "cycle",
          source: { kind: "transform", input: "cycle", operator: "integral" },
        },
      ],
    }),
  ).toThrow();
  expect(e.resolve({ sources: [model] }).series[0]).toBe(ok.series[0]);
  for (let size = 1; size <= 20; size++) {
    const sources: Input[] = Array.from({ length: size }, (_, i) => ({
      id: "s" + i,
      source: {
        kind: "transform",
        input: "s" + ((i + 1) % size),
        operator: "cumulative",
      },
    }));
    expect(() => resolveSources({ sources })).toThrow();
  }
});
it("checks deterministic random graphs against scalar recurrences and rejects broken references", () => {
  let seed = 93847;
  const pick = (n: number) =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  for (let trial = 0; trial < 100; trial++) {
    const inputs: Input[] = [{ id: "s0", data: [{ x: 0, y: 1 }] }],
      oracle = [1];
    for (let i = 1; i < 7; i++) {
      const parent = pick(i),
        value = pick(64) - 32;
      inputs.push({
        id: "s" + i,
        source: {
          kind: "transform",
          operator: "offset",
          input: "s" + parent,
          value,
        },
      });
      oracle.push(oracle[parent] + value);
    }
    const result = resolveSources({ sources: inputs.slice().reverse() });
    expect(result.series.map((s) => s.y[0])).toEqual(oracle.reverse());
    inputs[0] = {
      id: "s0",
      source: {
        kind: "transform",
        operator: "cumulative",
        input: trial % 2 ? "missing" : "s6",
      },
    };
    expect(() => resolveSources({ sources: inputs })).toThrow();
  }
  for (const text of [
    "x+".repeat(500) + "x",
    "2^".repeat(200) + "3",
    "1e9999",
    "1.2.3",
    "1+💥",
    "(x)^",
  ]) {
    expect(() => scalar(text, { x: 2 })).toThrow();
  }
  expect(scalar("5e-324")).toBe(Number.MIN_VALUE);
});
it("enforces cancellation inside a local callback and bounds every portable operation", () => {
  const abort = new AbortController();
  let calls = 0;
  const inputs: Input[] = [
    {
      id: "s",
      source: {
        kind: "function",
        domain: [0, 1],
        sampling: { mode: "fixed", count: 1000 },
        evaluate(x) {
          if (++calls === 2) abort.abort();
          return x;
        },
      },
    },
  ];
  expect(() =>
    resolveSources({ sources: inputs }, { local: true, signal: abort.signal }),
  ).toThrow(/cancelled/);
  expect(calls).toBeLessThan(1000);
  for (const key of [
    "nodes",
    "tokens",
    "length",
    "bytes",
    "points",
    "evaluations",
    "work",
  ]) {
    expect(() =>
      resolveSources({ sources: [model] }, { limits: { [key]: 1 } }),
    ).toThrow();
  }
});
it("aligns numeric grids explicitly and masks absent points", () => {
  const a = {
      id: "a",
      data: [
        { x: 0, y: 1 },
        { x: 1, y: 3 },
      ],
    },
    b = {
      id: "b",
      data: [
        { x: 1, y: 5 },
        { x: 2, y: 7 },
      ],
    };
  const calc = (mode: "union" | "intersection" | "exact" | "index") =>
    resolveSources({
      sources: [
        a,
        b,
        {
          id: "sum",
          source: {
            kind: "derived",
            language: "fpel",
            languageVersion: 1,
            sources: { u: "a", v: "b" },
            expression: "u+v",
            alignment: { mode },
          },
        },
      ],
    }).series[2];
  expect([...calc("union").mask]).toEqual([1, 0, 1]);
  expect([...calc("intersection").y]).toEqual([8]);
  for (const mode of ["index", "exact"] as const)
    expect(() => calc(mode)).toThrow();
});
const portable = { language: "fpel", languageVersion: 1 } as const;
const xyGrid = { x: [-2, 0, 1], y: [-1, 0, 0.5, 1] };
it("aligns fields by coordinates and invalidates only dependent nodes", () => {
  const sources: Input[] = [
    {
      id: "observed",
      source: {
        kind: "measuredField",
        grid: xyGrid,
        values: Array(12).fill(1),
      },
    },
    {
      id: "model",
      source: {
        ...portable,
        kind: "scalarField",
        grid: { input: "observed" },
        expression: "a*x+y",
      },
    },
    {
      id: "delta",
      source: {
        ...portable,
        kind: "scalarField",
        sources: { u: "observed", v: "model" },
        expression: "u-v",
      },
    },
  ];
  const r = createResolver(),
    run = (a: number) => r.resolve({ sources, parameters: { a } });
  const out = run(1).series[2];
  expect(out.shape).toEqual([3, 4]);
  expect(out.y[0]).toBe(4);
  expect(out.y[11]).toBe(-1);
  expect(run(1).recomputed).toEqual([]);
  expect(run(2).recomputed).toEqual(["model", "delta"]);
  sources[1] = {
    id: "model",
    source: {
      ...portable,
      kind: "scalarField",
      grid: { ...xyGrid, x: [-1, 0, 1] },
      expression: "x",
    },
  };
  expect(() => run(1)).toThrow();
});
it("checks field extents and actual gaps", () => {
  const sample = (expression: string, n = 5) =>
    resolveSources({
      sources: [
        {
          id: "f",
          source: {
            ...portable,
            kind: "scalarField",
            expression,
            grid: {
              x: { count: n, domain: [-1, 1] },
              y: { count: n, domain: [-1, 1] },
            },
          },
        },
      ],
    }).series[0];
  for (const expr of ["sqrt(1-x^2-y^2)", "ln(x+y)", "1/(x^2+y^2)"])
    expect(sample(expr).gaps).toBeGreaterThan(0);
  for (const expr of [
    "x+y",
    "x^2+y^2",
    "x^2-y^2",
    "sin(x)*cos(y)",
    "exp(-(x^2+y^2))",
  ]) {
    const r = sample(expr);
    expect(r.y[12]).toBe(expr.startsWith("exp") ? 1 : 0);
    expect(r.x[24]).toBe(1);
  }
  for (const n of [0, 1, 1e15, 1000]) expect(() => sample("x", n)).toThrow();
});
it("extracts separate open and closed components without connecting across holes", () => {
  const curve = (expression: string, level = 0, count = 80) =>
    resolveSources({
      sources: [
        {
          id: "f",
          source: {
            ...portable,
            kind: "implicit",
            expression,
            level,
            grid: {
              x: { count, domain: [-2, 2] },
              y: { count, domain: [-2, 2] },
            },
          },
        },
      ],
    }).series[0];
  const c = curve("x*x+y*y", 1);
  expect(c.components).toEqual([c.x.length]);
  expect(c.x[c.x.length - 1]).toBe(c.x[0]);
  expect(c.x.every((x, i) => Math.abs(x * x + c.y[i] ** 2 - 1) < 0.001)).toBe(
    true,
  );
  for (const expr of [
    "x^2/2+y^2-1",
    "(x^2+y^2)^2-(x^2-y^2)",
    "x^3+y^3-3*x*y",
    "x*y",
    "x",
    "if(x<0,sqrt(-1),x^2+y^2-1)",
  ])
    expect(curve(expr).x.length).toBeGreaterThan(0);
  for (const expr of ["x^2-y^2-1", "((x-1)^2+y^2-0.25)*((x+1)^2+y^2-0.25)"]) {
    const r = curve(expr);
    expect(r.components).toHaveLength(2);
    expect(r.gaps).toBe(1);
  }
  for (const expr of ["1", "0", "x^2+y^2+1"])
    expect(curve(expr).diagnostics[0].code).toBe("NO_CONTOUR");
});
it("checks initial history, growth, propagation and incremental tails", () => {
  const r = createResolver();
  const run = (count: number, initial = [0, 1], expression = "prev1+prev2") =>
    r.resolve({
      sources: [
        {
          id: "f",
          source: {
            ...portable,
            kind: "recurrence",
            count,
            initial,
            expression,
          },
        },
      ],
    });
  expect([...run(7).series[0].y]).toEqual([0, 1, 1, 2, 3, 5, 8]);
  expect(run(10).evaluations).toBe(3);
  expect(run(10, [1, 1]).evaluations).toBe(8);
  expect(run(1100, [1], "prev1*2").series[0].gaps).toBe(76);
  expect(run(20, Array(16).fill(2), "prev16").series[0].y[19]).toBe(2);
  for (const expr of [
    "prev0",
    "prev2",
    "prev1+n[0]",
    "prev1+prev3",
    "prev1+previous(-1)",
  ])
    expect(() => run(10, [1], expr)).toThrow();
  expect(() => run(5, [])).toThrow();
  const result = resolveSources({
    sources: [
      { id: "a", data: [0, 1, 2, 3].map((x) => ({ x, y: x })) },
      {
        id: "b",
        source: {
          ...portable,
          kind: "recurrence",
          count: 4,
          initial: [0],
          input: "a",
          expression: "prev1+u",
        },
      },
      {
        id: "c",
        source: { kind: "transform", operator: "scale", value: 2, input: "b" },
      },
    ],
  });
  expect([...result.series[2].y]).toEqual([0, 2, 6, 12]);
});
it("localizes masked boundaries without sampling excluded intervals", () => {
  const a = resolveSources({
    sources: [
      {
        id: "s",
        source: {
          ...portable,
          kind: "function",
          expression: "sqrt(x)",
          domain: [-2, 2],
          sampling: { mode: "adaptive" },
        },
      },
    ],
  });
  expect(a.status).toBe("OK");
  expect(a.series[0].gaps).toBeGreaterThan(0);
  const r = resolveSources({
    sources: [
      {
        id: "s",
        errors: "strict",
        source: {
          ...portable,
          kind: "function",
          expression: "1/x",
          domain: [-2, 2],
          sampling: {
            mode: "adaptive",
            intervals: [
              [-2, -0.5],
              [0.5, 2],
            ],
          },
        },
      },
    ],
  });
  expect(r.series[0].gaps).toBeGreaterThan(0);
  expect(r.status).toBe("OK");
});
