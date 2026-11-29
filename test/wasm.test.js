'use strict';

// The WebAssembly build must agree with the native addon, value for value.
// The module is optional: skip the suite when it has not been built.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before } = require('node:test');

const ROOT = path.join(__dirname, '..');
const GLUE = path.join(ROOT, 'web', 'wasm', 'zcurve.js');
const built = fs.existsSync(GLUE) && fs.existsSync(path.join(ROOT, 'web', 'wasm', 'zcurve.wasm'));

const zcurvejs = require('..');

// A tiny wrapper over the C ABI, which is also what the browser backend uses.
function createCore(module) {
  const core = module;

  function withBytes(text) {
    const size = core.lengthBytesUTF8(text) + 1;
    const pointer = core._malloc(size);
    core.stringToUTF8(text, pointer, size);
    return { pointer, size, free: () => core._free(pointer) };
  }

  function withDoubles(count, fill) {
    const pointer = core._malloc(count * 8);
    if (fill) {
      core.HEAPF64.set(fill, pointer >> 3);
    }
    return pointer;
  }

  function readDoubles(pointer, count) {
    return Float64Array.from(core.HEAPF64.subarray(pointer >> 3, (pointer >> 3) + count));
  }

  return {
    profile(sequence, component, prime) {
      const text = withBytes(sequence);
      const out = withDoubles(sequence.length);
      try {
        assert.equal(core._zc_profile(text.pointer, sequence.length, component, prime ? 1 : 0, out), 0);
        return readDoubles(out, sequence.length);
      } finally {
        text.free();
        core._free(out);
      }
    },

    islands(values, window, sigma, minR) {
      const input = withDoubles(values.length, values);
      const filtered = withDoubles(values.length);
      const capacity = values.length + 8;
      const out = withDoubles(capacity * 3);
      try {
        const found = core._zc_islands(input, values.length, window, sigma, minR, filtered, out, capacity);
        const triples = readDoubles(out, Math.min(found, capacity) * 3);
        const islands = [];
        for (let i = 0; i < found; i++) {
          islands.push({
            start: triples[3 * i],
            end: triples[3 * i + 1],
            slope: triples[3 * i + 2]
          });
        }
        return islands;
      } finally {
        core._free(input);
        core._free(filtered);
        core._free(out);
      }
    },

    params(sequence, k, phases, divisor) {
      const text = withBytes(sequence);
      const count = phases * 3 * 4 ** (k - 1);
      const out = withDoubles(count);
      try {
        assert.equal(core._zc_params(text.pointer, sequence.length, k, phases, divisor, out), 0);
        return readDoubles(out, count);
      } finally {
        text.free();
        core._free(out);
      }
    }
  };
}

describe('the WebAssembly core', { skip: built ? false : 'run node build-wasm.js first' }, () => {
  let core;

  before(async () => {
    const create = require(GLUE);
    core = createCore(await create());
  });

  const SAMPLE = 'ACGTTGCAACGTAGCTAGCTTAACCGGTTACGTACGTACGTAGCTAGCTAGC'.repeat(40);

  it('matches the addon on every component', () => {
    for (let component = 0; component < 5; component++) {
      const expected = zcurvejs.zcurve(SAMPLE, component);
      const actual = core.profile(SAMPLE, component, false);
      assert.equal(actual.length, expected.length);
      for (let i = 0; i < expected.length; i++) {
        assert.equal(actual[i], expected[i], 'component ' + component + ' at ' + i);
      }
    }
  });

  it('matches the addon once the primed curve is detrended', () => {
    // The detrend lives in the page's wasm wrapper, because the module in the
    // repository predates the convention; the addon applies it in the core.
    for (let component = 0; component < 5; component++) {
      const raw = core.profile(SAMPLE, component, false);
      const primed = Float64Array.from(raw);
      const steps = primed.length - 1;
      const k = (primed[steps] - primed[0]) / steps;
      for (let i = 0; i < primed.length; i++) primed[i] -= k * i;

      const expected = zcurvejs.zcurve(SAMPLE, component, true);
      for (let i = 0; i < expected.length; i++) {
        assert.ok(Math.abs(primed[i] - expected[i]) < 1e-9, 'component ' + component + ' at ' + i);
      }
    }
  });

  it('matches the addon on islands', () => {
    const values = zcurvejs.zcurve(SAMPLE, 2);
    const expected = zcurvejs.findIsland(values, { window: 60, sigma: 3, minR: 0.9 }).islands;
    const actual = core.islands(values, 60, 3, 0.9);
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < expected.length; i++) {
      assert.equal(actual[i].start, expected[i].start);
      assert.equal(actual[i].end, expected[i].end);
      assert.equal(actual[i].slope, expected[i].slope);
    }
  });

  it('matches the addon on the k-mer parameters', () => {
    for (const k of [1, 2, 3]) {
      for (const phases of [1, 3]) {
        if (phases === 3 && SAMPLE.length % 3 !== 0) continue;
        const expected = zcurvejs.zParam(SAMPLE, { k, phase: phases === 3 });
        const actual = core.params(SAMPLE, k, phases, phases === 3 ? SAMPLE.length / 3 : SAMPLE.length);
        assert.equal(actual.length, expected.length);
        for (let i = 0; i < expected.length; i++) {
          assert.ok(Math.abs(actual[i] - expected[i]) < 1e-9, 'k=' + k + ' value ' + i);
        }
      }
    }
  });

  it('is small enough to ship', () => {
    const size = fs.statSync(path.join(ROOT, 'web', 'wasm', 'zcurve.wasm')).size;
    assert.ok(size < 200 * 1024, size + ' bytes');
  });
});
