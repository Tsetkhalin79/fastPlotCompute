import type { PORTABLE_LIMITS } from "./defaults";

export type Limits = { -readonly [K in keyof typeof PORTABLE_LIMITS]: number };
export type Parameters = Record<string, number>;
export type Domain = readonly [number, number];
export type Fixed =
  { mode: "fixed"; count: number } | { mode: "fixed"; step: number };
export type Sampling =
  | Fixed
  | { mode: "values"; values: readonly number[] }
  | { mode: "reference"; input: string }
  | {
      mode: "adaptive";
      tolerancePx?: number;
      breaks?: readonly number[];
      intervals?: readonly Domain[];
    };
export type View = {
  width?: number;
  height?: number;
  dpr?: number;
  x?: Domain;
  y?: Domain;
  logX?: boolean;
  logY?: boolean;
};
type Formula = {
  language: "fpel";
  languageVersion: 1;
  parameters?: Parameters;
};
type Curve = { domain: Domain; sampling: Sampling; variable?: string };
export type Alignment =
  | {
      mode: "reference";
      reference: string;
      modelEvaluation: "exact";
      missing: "gap";
    }
  | { mode: "index" | "exact" | "union" | "intersection" }
  | {
      mode: "resample";
      method: "linear" | "nearest" | "step";
      domain: Domain;
      sampling: Fixed;
    };
export type Transform = {
  kind: "transform";
  input: string;
  edge?: "gap";
  missing?: "reset";
} & (
  | { operator: "lag" | "difference" | "movingAverage"; window: number }
  | { operator: "scale" | "offset"; value: number }
  | { operator: "cumulative" | "derivative" | "integral" }
);
export type GridAxis = readonly number[] | { domain: Domain; count: number };
export type FieldGrid = { x: GridAxis; y: GridAxis } | { input: string };
export type FieldSource =
  | {
      kind: "measuredField";
      grid: { x: GridAxis; y: GridAxis };
      values: readonly (number | null)[];
    }
  | (Formula & { kind: "scalarField"; expression: string } & (
        | { grid: FieldGrid; sources?: never }
        | { sources: Record<string, string>; grid?: never }
      ));
export type ImplicitSource = Formula & {
  kind: "implicit";
  grid: FieldGrid;
  expression: string;
  level: number;
};
export type Recurrence = Formula & {
  kind: "recurrence";
  initial: readonly number[];
  count: number;
  expression: string;
  input?: string;
};
export type PortableSource =
  | Recurrence
  | ImplicitSource
  | FieldSource
  | (Formula &
      (
        | (Curve &
            (
              | { kind: "function" | "discrete"; expression: string }
              | { kind: "parametric"; expressions: { x: string; y: string } }
            ))
        | {
            kind: "derived";
            sources: Record<string, string>;
            expression: string;
            alignment: Alignment;
          }
      ))
  | Transform;
type Local = Curve & { parameters?: Parameters };
type Context = Readonly<Parameters>;
export type CallbackSource = Local &
  (
    | {
        kind: "function" | "discrete";
        evaluate: (arg: number, p: Context) => number;
      }
    | {
        kind: "parametric";
        evaluate: (arg: number, p: Context) => readonly [number, number];
      }
  );
export type Row = { x: number; y: number | null };
export type Series = {
  id: string;
  revision?: number;
  errors?: "gap" | "strict";
};
export type Raw = { data: readonly Row[] };
export type PortableSeries = Series & (Raw | { source: PortableSource });
export type Input =
  | PortableSeries
  | (Series &
      (
        | { source: CallbackSource }
        | { columns: { x: Float64Array; y: Float64Array; mask?: Uint8Array } }
      ));
export type Recipe = {
  sources: readonly Input[];
  parameters?: Parameters;
  view?: View;
};
export type PortableRecipe = {
  schemaVersion: 2;
  sources: readonly PortableSeries[];
  parameters?: Parameters;
  view?: View;
};
export type Settings = {
  limits?: Partial<Limits>;
  signal?: AbortSignal;
  local?: boolean;
};
export type Diagnostic = {
  code: string;
  sourceId: string;
  path: string;
  start: number;
  end: number;
  message: string;
  index?: number;
};
export type Result = {
  id: string;
  x: Float64Array;
  y: Float64Array;
  mask: Uint8Array;
  argument: Float64Array;
  gaps: number;
  status: "OK" | "LIMITED";
  diagnostics: Diagnostic[];
  dependencies: string[];
  revision: number;
  level?: number;
  components?: number[];
  shape?: [number, number];
  provenance?: Int32Array;
  shortLast?: boolean;
  evaluations: number;
  segments?: Uint32Array;
};
export type Snapshot = {
  series: Result[];
  order: string[];
  recomputed: string[];
  work: number;
  evaluations: number;
  bytes: number;
  status: "OK" | "LIMITED";
  revision: number;
};
