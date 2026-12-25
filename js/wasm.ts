import type { PortableRecipe, Snapshot, Result } from "./types";
import { check, ComputeError } from "./safety";
import { portable } from "./numeric";

type Abi = {
  memory: WebAssembly.Memory;
  fp_abi_version(): number;
  fp_open(): number;
  fp_close(id: number): number;
  fp_input(id: number, n: number): number;
  fp_run(id: number, n: number): number;
  fp_metadata(id: number): number;
  fp_column(id: number, i: number, column: number, n: number): number;
};
// Explicit module from the trusted local FastPlotCompute build. No URL, auto-fetch or fallback.
export function createWasmResolver(module: WebAssembly.Module, local = false) {
  const e = new WebAssembly.Instance(module).exports as unknown as Abi;
  check(e.fp_abi_version?.() === 1, "VERSION", "Expected FastPlotCompute ABI 1");
  const h = e.fp_open();
  check(h, "LIMIT");
  let live = true;
  function resolve(
    recipe: Pick<PortableRecipe, "sources" | "parameters" | "view">,
  ): Snapshot {
    check(live, "DESTROYED");
    const data = new TextEncoder().encode(
      portable({ op: "resolve", local, document: recipe }),
    );
    const ptr = e.fp_input(h, data.length);
    check(ptr, "LIMIT");
    new Uint8Array(e.memory.buffer, ptr, data.length).set(data);
    const n = e.fp_run(h, data.length);
    check(n, "BUFFER");
    const meta = JSON.parse(
      new TextDecoder().decode(
        new Uint8Array(e.memory.buffer, e.fp_metadata(h), n),
      ),
    );
    if (meta.error) throw new ComputeError(meta.error);
    meta.series = meta.series.map(
      (s: Result & { length: number }, i: number) => {
        const at = (j: number) => {
          const ptr = e.fp_column(h, i, j, s.length);
          check(!s.length || ptr, "BUFFER");
          return ptr;
        };
        const numeric = (j: number) =>
          new Float64Array(e.memory.buffer, at(j), s.length).slice();
        const mask = new Uint8Array(e.memory.buffer, at(3), s.length).slice();
        const id = recipe.sources[i].id;
        return {
          ...s,
          id,
          x: numeric(0),
          y: numeric(1),
          argument: numeric(2),
          mask,
          diagnostics: s.length
            ? []
            : [
                {
                  code: "NO_CONTOUR",
                  sourceId: id,
                  start: 0,
                  end: 0,
                  path: "source",
                  message: "No contour detected at this resolution",
                },
              ],
        };
      },
    );
    return meta;
  }
  return {
    resolve,
    destroy() {
      if (live) e.fp_close(h);
      live = false;
    },
  };
}
