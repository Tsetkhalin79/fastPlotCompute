import { readFileSync } from "node:fs"
import { createResolver, evaluateExpression } from "fastplotcompute"
const recipes = JSON.parse(readFileSync(new URL("./sources.json", import.meta.url)))
console.log("scalar", evaluateExpression("2^3"))
const session = createResolver()
for (const [name, recipe] of Object.entries(recipes)) {
  const sample = session.resolve(recipe).series.at(-1)
  console.log(name, sample.y.length, sample.y.slice(0, 3), sample.gaps)
}
session.resolve(recipes.logistic)
const update=session.resolve({...recipes.logistic,parameters:{r:3.6}})
console.log("updated", update.recomputed,update.series[0].y.at(-1))
session.destroy()
