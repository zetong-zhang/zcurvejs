'use strict';

// zcurvejs -- the Z-curve of DNA sequences, its islands and its parameters.
// Every hot loop runs in C++; this module is the typed surface.

const native = loadNative();

function loadNative() {
  const candidates = ['./build/Release/zcurvejs.node', './build/Debug/zcurvejs.node'];
  const failures = [];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (error) {
      failures.push(error);
    }
  }
  throw new Error(
    'zcurvejs needs its compiled addon, which could not be loaded.\n' +
      'Build it with:\n\n    npm run build\n\n' +
      'Underlying error: ' +
      (failures[0] && failures[0].message ? failures[0].message : 'unknown')
  );
}

/** The five series, in `comp` order. */
const COMPONENTS = Object.freeze([
  Object.freeze({ name: 'x', label: 'RY Disparity', definition: '(A_n + G_n) - (C_n + T_n)' }),
  Object.freeze({ name: 'y', label: 'MK Disparity', definition: '(A_n + C_n) - (G_n + T_n)' }),
  Object.freeze({ name: 'z', label: 'WS Disparity', definition: '(A_n + T_n) - (G_n + C_n)' }),
  Object.freeze({ name: 'AT', label: 'AT Disparity', definition: 'A_n - T_n' }),
  Object.freeze({ name: 'GC', label: 'GC Disparity', definition: 'G_n - C_n' })
]);

/** The parts of a sequence that the alphabet recognises. */
const BASES = Object.freeze(['A', 'C', 'G', 'T', 'U', 'R', 'Y', 'S', 'W', 'K', 'M', 'B', 'D', 'H', 'V', 'N']);

function toBytes(sequence) {
  if (typeof sequence === 'string') {
    // One byte per UTF-16 code unit, so positions are preserved; anything that
    // is not ASCII then lands outside the alphabet and counts as N.
    return Buffer.from(sequence, 'latin1');
  }
  if (Buffer.isBuffer(sequence)) {
    return sequence;
  }
  if (sequence instanceof ArrayBuffer) {
    return Buffer.from(sequence);
  }
  if (ArrayBuffer.isView(sequence)) {
    return Buffer.from(sequence.buffer, sequence.byteOffset, sequence.byteLength);
  }
  throw new TypeError('the sequence must be a string, a Buffer, a Uint8Array or an ArrayBuffer');
}

function toDoubles(values) {
  if (values instanceof Float64Array) {
    return values;
  }
  if (Array.isArray(values) || ArrayBuffer.isView(values)) {
    return Float64Array.from(values);
  }
  throw new TypeError('values must be a Float64Array, a typed array or an array of numbers');
}

/**
 * Cumulative Z-curve component series of a DNA/RNA sequence.
 *
 * @param {string|Buffer|Uint8Array|ArrayBuffer} sequence
 *   Nucleotides `A C G T`, `U` as `T`, the twelve IUPAC ambiguity codes, `N` and
 *   the gaps `- . ~ *`, in either case.  Every other character counts as `N`.
 * @param {number} component 0 x, 1 y, 2 z, 3 AT, 4 GC.
 * @param {boolean} [prime=false]
 *   Remove the fitted trend: `k = (s_L - s_1) / (L - 1)`, `s'_n = s_n - k * n`.
 * @returns {Float64Array} one value per base; `result[n - 1]` is the value after
 *   `n` bases.
 */
function zcurve(sequence, component, prime = false) {
  if (!Number.isInteger(component)) {
    throw new TypeError('component must be an integer');
  }
  if (component < 0 || component >= COMPONENTS.length) {
    throw new RangeError('component must be in [0, ' + COMPONENTS.length + '), got ' + component);
  }
  if (typeof prime !== 'boolean') {
    throw new TypeError('prime must be a boolean');
  }
  return native.zcurve(toBytes(sequence), component, prime);
}

/**
 * Locate the Z-islands of one component series.
 *
 * A Z-island is a stretch of the cumulative series that rises almost linearly,
 * i.e. a segment whose base composition is consistently skewed one way.
 *
 * @param {Float64Array|number[]} values one component series, e.g. `zcurve(seq, comp)`.
 * @param {object} [options]
 * @param {number} [options.window=60] sliding window in bases, 10 to 10000000.
 * @param {number} [options.sigma=3] Gaussian smoothing standard deviation, 0.5 to 10.
 * @param {number} [options.minR=0.98] correlation threshold, 0 to 1.
 * @returns {{filtered: Float64Array, islands: {start: number, end: number, slope: number}[]}}
 *   the detrended, smoothed series and the islands; `start`/`end` are the lowest
 *   and highest smoothed point with `end` exclusive.
 */
function findIsland(values, options = {}) {
  const { window = 60, sigma = 3.0, minR = 0.98 } = options;
  if (!Number.isInteger(window)) {
    throw new TypeError('window must be an integer');
  }
  if (typeof sigma !== 'number' || Number.isNaN(sigma)) {
    throw new TypeError('sigma must be a number');
  }
  if (typeof minR !== 'number' || Number.isNaN(minR)) {
    throw new TypeError('minR must be a number');
  }
  return native.findIsland(toDoubles(values), window, sigma, minR);
}

/**
 * Z-curve parameters of a sequence.
 *
 * With `k = 1` and `phase = false` these are the classical three parameters,
 * `[x, y, z] / L`, which together with the length are a lossless description of
 * the base composition.  A larger `k` makes each k-mer contribute the increments
 * of its last base to a bucket selected by its first `k - 1` bases.
 *
 * @param {string|Buffer|Uint8Array|ArrayBuffer} sequence the sequence.
 * @param {object} [options]
 * @param {number} [options.k=1] k-mer length, 1 to 8.
 * @param {boolean} [options.phase=false]
 *   Split by the phase of each k-mer's first base and divide by `L / 3`; the
 *   length must then be a multiple of 3.
 * @returns {Float64Array}
 *   `3 * 4**(k-1)` values, or `9 * 4**(k-1)` with `phase`.  The layout is
 *   `index = phase * 3 * 4**(k-1) + context * 3 + component`, with `context` the
 *   base-4 number of the first `k - 1` bases (A=0, C=1, G=2, T=3).
 */
function zParam(sequence, options = {}) {
  const { k = 1, phase = false } = options;
  if (!Number.isInteger(k)) {
    throw new TypeError('k must be an integer');
  }
  if (typeof phase !== 'boolean') {
    throw new TypeError('phase must be a boolean');
  }
  return native.zParam(toBytes(sequence), k, phase);
}

module.exports = {
  COMPONENTS,
  BASES,
  findIsland,
  zParam,
  zcurve,
  version: native.version,
  componentCount: native.componentCount
};
