import { performance } from "node:perf_hooks"
import { createResolver, resolveSources } from "../dist/index.js"

for (const count of [1000, 10000]) {
  const model = { sources: [{ id: "curve", source: {
    kind: "function", language: "fpel", languageVersion: 1, expression: "sin(x)",
    domain: [-5, 5], sampling: { mode: "fixed", count }
  } }] }
  const plan = createResolver()
  try {
    for (const [label, run] of [
      ["fresh", () => resolveSources(model)],
      ["cached", () => plan.resolve(model)]
    ]) {
      const elapsed = []
      for (let i = 0; i < 32; ++i) {
        const start = performance.now()
        const result = run()
        if (result.status !== "OK" || result.series[0].y.length !== count) throw Error(label)
        if (i) elapsed.push(performance.now() - start)
      }
      console.log(count, label, elapsed.sort((a, b) => a - b)[15].toFixed(4))
    }
  } finally { plan.destroy() }
}
