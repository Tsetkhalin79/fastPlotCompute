export type * from "./types";
export * from "./numeric";
export { createResolver, resolveSources } from "./resolver";
export { ComputeError } from "./safety";
export { evaluateExpression } from "./fpel";
export {
  LOCAL_LIMITS,
  PORTABLE_LIMITS,
  SAMPLING,
} from "./defaults";
export { fieldAxes, scalarField } from "./field";
export { createWasmResolver } from "./wasm";
export { check, keys, record, limit } from "./safety";
export { DOCUMENT_LIMITS } from "./defaults";
export const contract = Object.freeze({ fpel: 1, source: 2, abi: 1 });
