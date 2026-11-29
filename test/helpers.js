'use strict';

// Small helpers shared by the test files.

const assert = require('node:assert/strict');

// Deterministic pseudo-random generator, so a failure is always reproducible.
function makeRandom(seed) {
  let state = seed >>> 0 || 1;
  return function next() {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

function randomSequence(length, alphabet = 'ACGT', seed = 0) {
  const next = makeRandom(seed + 1);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[Math.floor(next() * alphabet.length)];
  }
  return out;
}

function toArray(values) {
  return Array.from(values);
}

function allClose(actual, expected, tolerance = 1e-12) {
  assert.equal(actual.length, expected.length, 'length');
  for (let i = 0; i < expected.length; i++) {
    const delta = Math.abs(actual[i] - expected[i]);
    if (!(delta <= tolerance)) {
      assert.fail(
        'index ' + i + ': ' + actual[i] + ' != ' + expected[i] + ' (delta ' + delta + ')'
      );
    }
  }
}

module.exports = { allClose, makeRandom, randomSequence, toArray };
