'use strict';

// Browser-side V/Z classifier for the Plotter. The database uses the same
// algorithm in server/genome-shape.js; a parity test keeps the two in step.

(function (global) {
  const SAMPLES = 2000;
  const SMOOTH_FRACTION = 0.01;
  const DEADBAND = 0.2;
  const MIN_AMPLITUDE = 0.15;
  const MIN_QUALITY = 0.8;
  const ORIENTATION_CORRELATION = 0.1;

  function closeEndpoints(values) {
    const n = values.length;
    const out = Float64Array.from(values);
    if (n < 2) return out;
    const drift = (values[n - 1] - values[0]) / (n - 1);
    for (let i = 0; i < n; i++) out[i] -= drift * i;
    return out;
  }

  function decimate(values, count = SAMPLES) {
    const n = values.length;
    if (n <= count) return Float64Array.from(values);
    const out = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const from = Math.floor((i * n) / count);
      const to = Math.max(from + 1, Math.floor(((i + 1) * n) / count));
      let sum = 0;
      for (let j = from; j < to; j++) sum += values[j];
      out[i] = sum / (to - from);
    }
    return out;
  }

  function smooth(values, taps) {
    const n = values.length;
    if (taps <= 1 || n === 0) return Float64Array.from(values);
    const half = Math.floor(taps / 2);
    const at = (index) => values[((index % n) + n) % n];
    const out = new Float64Array(n);
    let sum = 0;
    for (let i = -half; i <= half; i++) sum += at(i);
    for (let i = 0; i < n; i++) {
      out[i] = sum / taps;
      sum += at(i + half + 1) - at(i - half);
    }
    return out;
  }

  function rotateToMaximum(values) {
    const n = values.length;
    let peak = 0;
    for (let i = 1; i < n; i++) if (values[i] > values[peak]) peak = i;
    const out = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) out[i] = values[(peak + i) % n];
    return out;
  }

  function range(values) {
    let low = Infinity;
    let high = -Infinity;
    for (const value of values) {
      if (value < low) low = value;
      if (value > high) high = value;
    }
    return { low, high, span: high - low };
  }

  function extremaOf(values) {
    let peak = 0;
    let trough = 0;
    for (let i = 1; i < values.length; i++) {
      if (values[i] > values[peak]) peak = i;
      if (values[i] < values[trough]) trough = i;
    }
    return { peak, trough };
  }

  function basePosition(index, length, samples) {
    if (!length || !samples) return null;
    return Math.min(length - 1, Math.floor(((index + 0.5) * length) / samples));
  }

  function runsOf(values, deadband) {
    const runs = [];
    for (let i = 0; i + 1 < values.length; i++) {
      const delta = values[i + 1] - values[i];
      const sign = delta > deadband ? 1 : delta < -deadband ? -1 : 0;
      if (sign === 0) continue;
      const last = runs[runs.length - 1];
      if (last && last.sign === sign) {
        last.to = i + 1;
      } else {
        runs.push({ sign, from: i, to: i + 1 });
      }
    }
    return runs;
  }

  function amplitudeOf(values, run) {
    let low = Infinity;
    let high = -Infinity;
    for (let i = run.from; i <= run.to && i < values.length; i++) {
      const value = values[i];
      if (value < low) low = value;
      if (value > high) high = value;
    }
    return high - low;
  }

  function qualityOf(values, turns) {
    if (turns.length < 2) return 0;
    let mean = 0;
    for (const value of values) mean += value;
    mean /= values.length;

    let residual = 0;
    let total = 0;
    for (let i = 0; i < turns.length; i++) {
      const from = turns[i];
      const to = i + 1 < turns.length ? turns[i + 1] : values.length - 1;
      if (to <= from) continue;
      const start = values[from];
      const end = values[to];
      for (let step = from; step <= to; step++) {
        const t = (step - from) / (to - from);
        const fitted = start + (end - start) * t;
        residual += (values[step] - fitted) ** 2;
        total += (values[step] - mean) ** 2;
      }
    }
    if (total === 0) return 0;
    return Math.max(0, 1 - residual / total);
  }

  function correlation(left, right, options = {}) {
    const count = options.samples || SAMPLES;
    const length = Math.min(left.length, right.length);
    if (length < 2) return null;
    const x = decimate(closeEndpoints(left.slice(0, length)), count);
    const y = decimate(closeEndpoints(right.slice(0, length)), count);
    const size = Math.min(x.length, y.length);

    let meanX = 0;
    let meanY = 0;
    for (let index = 0; index < size; index++) {
      meanX += x[index];
      meanY += y[index];
    }
    meanX /= size;
    meanY /= size;

    let covariance = 0;
    let varianceX = 0;
    let varianceY = 0;
    for (let index = 0; index < size; index++) {
      const dx = x[index] - meanX;
      const dy = y[index] - meanY;
      covariance += dx * dy;
      varianceX += dx * dx;
      varianceY += dy * dy;
    }
    const denominator = Math.sqrt(varianceX * varianceY);
    return denominator > 0 ? covariance / denominator : null;
  }

  function classify(series, options = {}) {
    const samples = options.samples || SAMPLES;
    const decimated = decimate(closeEndpoints(series), samples);
    if (decimated.length < 16) {
      return {
        shape: 'other',
        runs: 0,
        turns: [],
        amplitude: 0,
        quality: 0,
        peak: null,
        trough: null,
        samples: decimated.length
      };
    }
    const taps = Math.max(3, Math.round(decimated.length * SMOOTH_FRACTION) | 1);
    const smoothedBase = smooth(decimated, taps);
    const extrema = extremaOf(smoothedBase);
    const peak = basePosition(extrema.peak, series.length, decimated.length);
    const trough = basePosition(extrema.trough, series.length, decimated.length);
    const smoothed = rotateToMaximum(smoothedBase);
    const { span } = range(smoothed);
    if (!(span > 0)) {
      return {
        shape: 'other',
        runs: 0,
        turns: [],
        amplitude: 0,
        quality: 0,
        peak,
        trough,
        samples: decimated.length
      };
    }

    let steepest = 0;
    for (let i = 0; i + 1 < smoothed.length; i++) {
      const delta = Math.abs(smoothed[i + 1] - smoothed[i]);
      if (delta > steepest) steepest = delta;
    }
    const raw = runsOf(smoothed, steepest * DEADBAND);
    const kept = raw.filter(
      (run) => amplitudeOf(smoothed, run) >= span * MIN_AMPLITUDE
    );
    const merged = [];
    for (const run of kept) {
      const last = merged[merged.length - 1];
      if (last && last.sign === run.sign) last.to = run.to;
      else merged.push({ sign: run.sign, from: run.from, to: run.to });
    }

    const turns = merged.map((run) => run.from);
    const quality = qualityOf(smoothed, turns);
    const labelled = merged.length === 2 ? 'V' : merged.length === 4 ? 'Z' : 'other';
    return {
      shape: quality >= MIN_QUALITY ? labelled : 'other',
      runs: merged.length,
      turns,
      amplitude: span,
      quality,
      peak,
      trough,
      samples: decimated.length
    };
  }

  function vTypeFor(ryShape, mkShape, cdsShape = 'other') {
    const ry = ryShape === 'V';
    const mk = mkShape === 'V';
    if (ry && mk) return 'Full-V';
    if (ry) return 'RY-V';
    if (mk) return 'MK-V';
    if (cdsShape === 'V') return 'CDS-V';
    return 'Neither';
  }

  function vPointsFor(ry, mk, cds = null, ryMkCorrelation = null) {
    if (
      ry.shape === 'V' &&
      mk.shape === 'V' &&
      Number.isFinite(ryMkCorrelation) &&
      ryMkCorrelation > ORIENTATION_CORRELATION
    ) {
      return { source: 'MK', pORI: mk.trough, pTER: mk.peak };
    }
    if (mk.shape === 'V') {
      return { source: 'MK', pORI: mk.peak, pTER: mk.trough };
    }
    if (ry.shape === 'V') {
      return { source: 'RY', pORI: ry.trough, pTER: ry.peak };
    }
    if (cds && cds.shape === 'V') {
      return { source: 'CDS', pORI: cds.trough, pTER: cds.peak };
    }
    return { source: null, pORI: null, pTER: null };
  }

  const api = {
    classify,
    closeEndpoints,
    correlation,
    vPointsFor,
    vTypeFor,
    SAMPLES,
    SMOOTH_FRACTION,
    DEADBAND,
    MIN_AMPLITUDE,
    MIN_QUALITY,
    ORIENTATION_CORRELATION
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ZCurveVShape = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
