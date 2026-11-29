/**
 * Slider helpers, shared by the page and the tests.
 *
 * The island window slider is logarithmic: position 0..1000 maps to
 * 10..100000, so the small values that matter for a short sequence are not
 * squeezed into the first pixel.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ZSlider = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LOG_MIN = 10;
  const LOG_MAX = 100000;
  const STEPS = 1000;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  // A slider position becomes a value on the log scale, rounded to an integer.
  function logToValue(position, min = LOG_MIN, max = LOG_MAX) {
    const t = clamp(Number(position) || 0, 0, STEPS) / STEPS;
    return Math.round(min * (max / min) ** t);
  }

  // The position a value sits at, which is what setting the slider needs.
  function valueToLog(value, min = LOG_MIN, max = LOG_MAX) {
    const clamped = clamp(Number(value), min, max);
    return Math.round((STEPS * Math.log(clamped / min)) / Math.log(max / min));
  }

  // Reads what the user typed.  Returns { ok, value } or { ok: false, error }.
  function parseSize(text, options = {}) {
    const { min = 10, max = 100000, integer = true, name = 'value' } = options;
    const raw = String(text === undefined || text === null ? '' : text).trim();
    if (raw === '') {
      return { ok: false, error: name + ' is required' };
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      return { ok: false, error: name + ' must be a number' };
    }
    if (integer && !Number.isInteger(value)) {
      return { ok: false, error: name + ' must be a whole number' };
    }
    if (value < min || value > max) {
      return { ok: false, error: name + ' must be between ' + min + ' and ' + max };
    }
    return { ok: true, value };
  }

  return { LOG_MAX, LOG_MIN, STEPS, clamp, logToValue, parseSize, valueToLog };
});
