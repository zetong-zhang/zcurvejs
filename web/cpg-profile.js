'use strict';

// Cumulative CpG profile after the binary-sequence formulation used by
// GC Profile 2.0. A position contributes +1 when it starts a CpG dinucleotide,
// -1 when it starts another unambiguous nucleotide, and 0 for ambiguity/gaps.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ZCurveCpgProfile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function codeAt(sequence, index) {
    if (index < 0 || index >= sequence.length) return 0;
    let code = typeof sequence === 'string'
      ? sequence.charCodeAt(index)
      : sequence[index];
    if (code >= 97 && code <= 122) code -= 32;
    return code === 85 ? 84 : code;
  }

  function unambig(code) {
    return code === 65 || code === 67 || code === 71 || code === 84;
  }

  function contribution(sequence, index) {
    const current = codeAt(sequence, index);
    if (!unambig(current)) return 0;
    return current === 67 && codeAt(sequence, index + 1) === 71 ? 1 : -1;
  }

  function detrend(values) {
    const result = Float64Array.from(values);
    if (result.length < 2) return result;
    const slope = (result[result.length - 1] - result[0]) / (result.length - 1);
    for (let i = 0; i < result.length; i++) result[i] -= slope * i;
    return result;
  }

  function curve(sequence, prime = false) {
    const length = sequence ? sequence.length : 0;
    const values = new Float64Array(length);
    let sum = 0;
    for (let i = 0; i < length; i++) {
      sum += contribution(sequence, i);
      values[i] = sum;
    }
    return prime ? detrend(values) : values;
  }

  return { contribution, curve, detrend };
});
