'use strict';

// Tests for findIsland(), checked against a transcription of the Zisland finder.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { findIsland, zcurve } = require('..');
const oracle = require('./oracle');
const { allClose, randomSequence, toArray } = require('./helpers');

function twoBlockSequence(length = 4000, seed = 0) {
  const head = randomSequence(Math.floor(length / 3), 'AT', seed);
  const middle = randomSequence(Math.floor(length / 3), 'GC', seed + 100);
  const tail = randomSequence(length - 2 * Math.floor(length / 3), 'AT', seed + 200);
  return head + middle + tail;
}

function islandsOf(result) {
  return result.islands.map((island) => [island.start, island.end, island.slope]);
}

describe('agreement with the reference', () => {
  for (let comp = 0; comp < 5; comp++) {
    for (const [window, sigma, minR] of [
      [20, 1.0, 0.8],
      [60, 3.0, 0.98],
      [120, 4.0, 0.95]
    ]) {
      it('matches on component ' + comp + ' (' + [window, sigma, minR] + ')', () => {
        const sequence = randomSequence(1500, 'ACGT', comp);
        const expected = oracle.findIsland(oracle.series(sequence, comp), window, sigma, minR);
        const actual = findIsland(zcurve(sequence, comp), { window, sigma, minR });
        // Math.exp and std::exp can differ in the last bit, so the smoothed
        // series is compared with a tolerance; the islands stay exact.
        allClose(toArray(actual.filtered), expected.filtered, 1e-9);
        assert.deepEqual(islandsOf(actual), expected.islands.map((i) => [i.start, i.end, i.slope]));
      });
    }
  }

  for (const seed of [0, 1, 2, 3]) {
    it('matches on degenerate input, seed ' + seed, () => {
      const sequence = randomSequence(1200, 'ACGTURYSWKMBDHVN', seed);
      for (let comp = 0; comp < 5; comp++) {
        const expected = oracle.findIsland(oracle.series(sequence, comp), 60, 3.0, 0.98);
        const actual = findIsland(zcurve(sequence, comp));
        // Math.exp and std::exp can differ in the last bit, so the smoothed
        // series is compared with a tolerance; the islands stay exact.
        allClose(toArray(actual.filtered), expected.filtered, 1e-9);
        assert.deepEqual(
          islandsOf(actual),
          expected.islands.map((i) => [i.start, i.end, i.slope])
        );
      }
    });
  }

  for (const seed of [10, 11, 12]) {
    it('matches on two-block sequences, seed ' + seed, () => {
      const sequence = twoBlockSequence(4000, seed);
      for (let comp = 0; comp < 5; comp++) {
        const expected = oracle.findIsland(oracle.series(sequence, comp), 60, 3.0, 0.98);
        const actual = findIsland(zcurve(sequence, comp));
        assert.deepEqual(
          islandsOf(actual),
          expected.islands.map((i) => [i.start, i.end, i.slope])
        );
      }
    });
  }
});

describe('the return value', () => {
  it('holds the smoothed series and the islands', () => {
    const values = zcurve(twoBlockSequence(), 4);
    const result = findIsland(values);
    assert.ok(result.filtered instanceof Float64Array);
    assert.equal(result.filtered.length, values.length);
    assert.ok(Array.isArray(result.islands));
    for (const island of result.islands) {
      assert.deepEqual(Object.keys(island).sort(), ['end', 'slope', 'start']);
      assert.ok(Number.isInteger(island.start));
      assert.ok(Number.isInteger(island.end));
      assert.equal(typeof island.slope, 'number');
    }
  });

  it('finds the composition shift of a two-block sequence', () => {
    const length = 4000;
    const values = zcurve(twoBlockSequence(length), 4);
    const { islands } = findIsland(values);
    assert.ok(islands.length > 0, 'an obvious GC block produced no island');
    const low = Math.floor(length / 3);
    const high = 2 * Math.floor(length / 3);
    assert.ok(
      islands.some((island) => island.start < high && island.end > low),
      'no island overlaps the GC block'
    );
  });

  it('orders the islands and keeps them apart', () => {
    const values = zcurve(twoBlockSequence(), 4);
    let previousEnd = 0;
    for (const island of findIsland(values).islands) {
      assert.ok(island.start >= previousEnd - 1, 'ordered');
      assert.ok(island.end > island.start, 'non-empty');
      assert.ok(island.slope > 0, 'rising');
      previousEnd = island.end;
    }
  });

  it('keeps every island on the ring', () => {
    const values = zcurve(twoBlockSequence(), 0);
    const n = values.length;
    for (const island of findIsland(values).islands) {
      assert.ok(0 <= island.start && island.start < n, 'start inside');
      assert.ok(island.end > island.start, 'non-empty');
      // an island that runs past the end continues from position 0
      assert.ok(island.end <= 2 * n, 'at most one lap');
      assert.ok(island.end <= n || island.end - n <= island.start, 'wrap makes sense');
    }
  });
});

describe('any component works', () => {
  for (let comp = 0; comp < 5; comp++) {
    it('analyses component ' + comp, () => {
      const values = zcurve(twoBlockSequence(4000, comp), comp);
      const result = findIsland(values, { window: 60, sigma: 3.0, minR: 0.95 });
      assert.equal(result.filtered.length, values.length);
      for (const island of result.islands) {
        assert.ok(0 <= island.start && island.start < values.length, 'start inside');
        assert.ok(island.end > island.start && island.end <= 2 * values.length, 'within a lap');
      }
    });
  }
});


describe('the ring', () => {
  // AT at both ends, GC in the middle: the two rising z stretches touch across
  // the origin, so they are one island.
  const sequence = 'AT'.repeat(1000) + 'GC'.repeat(2000) + 'AT'.repeat(1000);

  it('joins an island that crosses the origin', () => {
    const values = zcurve(sequence, 2);
    const n = values.length;
    const islands = findIsland(values, { window: 300, sigma: 3, minR: 0.95 }).islands;
    assert.equal(islands.length, 1, JSON.stringify(islands));
    const island = islands[0];
    assert.ok(island.start > n / 2, 'starts near the end: ' + island.start);
    assert.ok(island.end > n, 'runs past the end: ' + island.end);
    // the rising stretch is 6000 .. 8000 .. 2000, so about 4000 bases long
    assert.ok(Math.abs(island.end - island.start - 4000) < 400, String(island.end - island.start));
  });

  it('finds the same island when the sequence is rotated', () => {
    // rotating the sequence moves the origin, but a ring has no preferred one
    const rotate = (text, by) => text.slice(by) + text.slice(0, by);
    const values = zcurve(sequence, 2);
    const rotated = zcurve(rotate(sequence, 4000), 2);
    const plain = findIsland(values, { window: 300, sigma: 3, minR: 0.95 }).islands;
    const other = findIsland(rotated, { window: 300, sigma: 3, minR: 0.95 }).islands;
    assert.equal(plain.length, other.length);
    assert.ok(Math.abs(plain[0].end - plain[0].start - (other[0].end - other[0].start)) < 40,
      String([plain[0].end - plain[0].start, other[0].end - other[0].start]));
  });

  it('leaves a flat series without islands', () => {
    assert.deepEqual(findIsland(new Float64Array(1000)).islands, []);
  });
});

describe('the parameters', () => {
  it('do not let the threshold change the smoothing', () => {
    const values = zcurve(twoBlockSequence(), 4);
    const loose = findIsland(values, { minR: 0.5 }).filtered;
    const strict = findIsland(values, { minR: 0.999 }).filtered;
    assert.deepEqual(toArray(loose), toArray(strict));
  });

  it('keep no more coverage when stricter', () => {
    const values = zcurve(twoBlockSequence(), 4);
    const covered = (minR) =>
      findIsland(values, { minR }).islands.reduce(
        (sum, island) => sum + (island.end - island.start),
        0
      );
    assert.ok(covered(0.9999) <= covered(0.9));
  });

  it('make sigma change the smoothing', () => {
    const values = zcurve(twoBlockSequence(), 4);
    const wide = findIsland(values, { sigma: 6.0 }).filtered;
    const narrow = findIsland(values, { sigma: 0.5 }).filtered;
    assert.equal(wide.length, narrow.length);
    assert.notDeepEqual(toArray(wide), toArray(narrow));
  });
});

describe('edge cases', () => {
  it('accepts a series exactly as long as the window', () => {
    const values = zcurve(randomSequence(60, 'ACGT', 0), 0);
    const result = findIsland(values, { window: 60 });
    assert.equal(result.filtered.length, 60);
    assert.ok(Array.isArray(result.islands));
  });

  it('finds nothing in a constant series', () => {
    const result = findIsland(new Float64Array(1000));
    assert.deepEqual(toArray(result.filtered), new Array(1000).fill(0));
    assert.deepEqual(result.islands, []);
  });

  it('finds nothing in a flat non-zero series', () => {
    assert.deepEqual(findIsland(new Float64Array(1000).fill(3)).islands, []);
  });

  it('accepts plain arrays and Float32Array', () => {
    const values = zcurve(twoBlockSequence(1000), 4);
    const expected = toArray(findIsland(values).filtered);
    assert.deepEqual(toArray(findIsland(Array.from(values)).filtered), expected);
    const single = Float32Array.from(values);
    assert.deepEqual(toArray(findIsland(single).filtered).length, expected.length);
  });

  it('does not modify the input', () => {
    const values = zcurve(twoBlockSequence(1000), 4);
    const before = toArray(values);
    findIsland(values);
    assert.deepEqual(toArray(values), before);
  });
});

describe('argument validation', () => {
  it('rejects a window out of range', () => {
    for (const window of [0, 9, 10000001]) {
      assert.throws(() => findIsland(new Float64Array(100), { window }), /window must be in/);
    }
  });

  it('rejects a sigma out of range', () => {
    for (const sigma of [0.0, 0.4, 10.1, -1.0]) {
      assert.throws(() => findIsland(new Float64Array(100), { sigma }), /sigma must be in/);
    }
  });

  it('rejects a threshold out of range', () => {
    for (const minR of [-0.1, 1.1, 2.0]) {
      assert.throws(() => findIsland(new Float64Array(100), { minR }), /minR must be in/);
    }
  });

  it('rejects a series shorter than the window', () => {
    assert.throws(() => findIsland(new Float64Array(50), { window: 60 }), /at least window long/);
  });

  it('rejects non-numeric input', () => {
    for (const bad of ['ACGT', null, {}, undefined]) {
      assert.throws(() => findIsland(bad), TypeError, String(bad));
    }
  });

  it('rejects an empty series', () => {
    assert.throws(() => findIsland(new Float64Array(0)), /at least window long/);
  });
});
