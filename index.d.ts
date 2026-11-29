// Type definitions for zcurvejs

/** A component of the Z-curve, in `comp` order. */
export interface Component {
  /** `x`, `y`, `z`, `AT` or `GC`. */
  readonly name: string;
  /** `RY Disparity`, `MK Disparity`, `WS Disparity`, `AT Disparity` or `GC Disparity`. */
  /** A short human readable label. */
  readonly label: string;
  /** The cumulative definition. */
  readonly definition: string;
}

/**
 * One Z-island: the rising stretch from `start` up to `end`, `end` exclusive.
 *
 * The series is treated as circular, so `end` may exceed its length: the island
 * then continues from position 0 and wraps around.
 */
export interface Island {
  readonly start: number;
  readonly end: number;
  /** Average rise per base over the island. */
  readonly slope: number;
}

/** Anything the addon can read as bytes. */
export type Sequence = string | Buffer | Uint8Array | ArrayBuffer;

/** A component series, one value per base. */
export type Series = Float64Array | Float32Array | number[];

export interface IslandOptions {
  /** Sliding window in bases, 10 to 10000000. Default 60. */
  window?: number;
  /** Gaussian smoothing standard deviation, 0.5 to 10. Default 3. */
  sigma?: number;
  /** Correlation threshold, 0 to 1. Default 0.98. */
  minR?: number;
}

export interface ParamOptions {
  /** k-mer length, 1 to 8. Default 1. */
  k?: number;
  /** Split by codon phase; the length must then be a multiple of 3. Default false. */
  phase?: boolean;
}

/** The five series, in `comp` order. */
export const COMPONENTS: readonly Component[];

/** The characters the alphabet recognises. */
export const BASES: readonly string[];

/** Number of components, always 5. */
export const componentCount: number;

/** Version of the compiled core, matching package.json. */
export const version: string;

/**
 * Cumulative Z-curve component series of a DNA/RNA sequence.
 *
 * Nucleotides `A C G T`, `U` as `T`, the twelve IUPAC ambiguity codes, `N` and
 * the gaps `- . ~ *`, in either case. Every other character counts as `N`.
 *
 * @returns one value per base; `result[n - 1]` is the value after `n` bases.
 */
export function zcurve(sequence: Sequence, component: number, prime?: boolean): Float64Array;

/**
 * Locate the Z-islands of one component series: stretches that rise almost
 * linearly, i.e. segments whose base composition is consistently skewed.
 *
 * @returns the detrended, smoothed series and the islands, where `start` and
 *   `end` are the lowest and highest smoothed point, `end` exclusive.
 */
export function findIsland(
  values: Series,
  options?: IslandOptions
): { filtered: Float64Array; islands: Island[] };

/**
 * Z-curve parameters of a sequence.
 *
 * With `k = 1` and `phase = false` these are the classical three parameters,
 * `[x, y, z] / L`. A larger `k` makes each k-mer contribute the increments of
 * its last base to a bucket selected by its first `k - 1` bases.
 *
 * @returns `3 * 4**(k-1)` values, or `9 * 4**(k-1)` with `phase`, laid out as
 *   `index = phase * 3 * 4**(k-1) + context * 3 + component`.
 */
export function zParam(sequence: Sequence, options?: ParamOptions): Float64Array;
