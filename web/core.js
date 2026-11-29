'use strict';

// A thin, shared wrapper over the C ABI of the analysis core.
//
// The same file is used by the browser backend and by the test that compares the
// WebAssembly build with the native addon, so there is exactly one piece of
// code that knows how to move numbers in and out of the module.
//
//   const core = ZCurveCore.create(await createZCurveModule());
//   core.profile(sequence, component, prime) -> Float64Array
//   core.islands(values, window, sigma, minR) -> [{ start, end, slope }]
//   core.params(sequence, k, phases, divisor) -> Float64Array

(function (global) {
  function create(module) {
    const core = module;

    function withBytes(text) {
      const size = core.lengthBytesUTF8(text) + 1;
      const pointer = core._malloc(size);
      core.stringToUTF8(text, pointer, size);
      return { pointer, free: () => core._free(pointer) };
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
      // The sequence is the UTF-8 text of the bases, which is what the C++ reads.
      profile(sequence, component, prime) {
        const text = withBytes(sequence);
        const out = withDoubles(sequence.length);
        try {
          if (core._zc_profile(text.pointer, sequence.length, component, prime ? 1 : 0, out) !== 0) {
            throw new Error('component ' + component + ' is out of range');
          }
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
          const found = core._zc_islands(
            input, values.length, window, sigma, minR, filtered, out, capacity
          );
          if (found < 0) throw new Error('the island finder refused those parameters');
          const triples = readDoubles(out, Math.min(found, capacity) * 3);
          const islands = [];
          for (let i = 0; i < Math.min(found, capacity); i++) {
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
          if (core._zc_params(text.pointer, sequence.length, k, phases, divisor, out) !== 0) {
            throw new Error('k or the phase count is out of range');
          }
          return readDoubles(out, count);
        } finally {
          text.free();
          core._free(out);
        }
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create };
  } else {
    global.ZCurveCore = { create };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
