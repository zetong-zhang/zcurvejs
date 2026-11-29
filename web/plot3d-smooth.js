'use strict';

// Gaussian smoothing for a flattened XYZ trajectory. Edge samples are clamped
// so arbitrary linear and circular records can share the same implementation.

(function (global) {
  function gaussianSmooth(points, sigma) {
    if (!(points instanceof Float32Array) && !Array.isArray(points)) {
      throw new TypeError('the trajectory must be an array of coordinates');
    }
    if (points.length % 3 !== 0) {
      throw new TypeError('the trajectory must contain complete XYZ triples');
    }
    const count = points.length / 3;
    const width = Number(sigma);
    if (!Number.isFinite(width) || width <= 0 || count < 2) {
      return Float32Array.from(points);
    }

    const radius = Math.max(1, Math.ceil(width * 3));
    const kernel = new Float64Array(radius * 2 + 1);
    let total = 0;
    for (let offset = -radius; offset <= radius; offset++) {
      const weight = Math.exp(-(offset * offset) / (2 * width * width));
      kernel[offset + radius] = weight;
      total += weight;
    }
    for (let i = 0; i < kernel.length; i++) kernel[i] /= total;

    const out = new Float32Array(points.length);
    for (let index = 0; index < count; index++) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (let offset = -radius; offset <= radius; offset++) {
        const source = Math.max(0, Math.min(count - 1, index + offset));
        const weight = kernel[offset + radius];
        x += points[source * 3] * weight;
        y += points[source * 3 + 1] * weight;
        z += points[source * 3 + 2] * weight;
      }
      out[index * 3] = x;
      out[index * 3 + 1] = y;
      out[index * 3 + 2] = z;
    }
    return out;
  }

  function sigmaForPercent(count, percent) {
    const fraction = Number(percent);
    if (!Number.isFinite(fraction) || fraction <= 0 || count < 2) return 0;
    return Math.max(0.5, count * fraction / 100);
  }

  function nearestSample(positions, target) {
    if (!positions || !positions.length) return -1;
    let low = 0;
    let high = positions.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (positions[middle] < target) low = middle + 1;
      else high = middle;
    }
    if (low > 0 && Math.abs(positions[low - 1] - target) <= Math.abs(positions[low] - target)) {
      return low - 1;
    }
    return low;
  }

  const api = { gaussianSmooth, nearestSample, sigmaForPercent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ZCurvePlot3DSmooth = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
