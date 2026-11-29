'use strict';

// Tests for zParam(), with and without the phase split.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { zParam } = require('..');
const oracle = require('./oracle');
const { allClose, randomSequence, toArray } = require('./helpers');

const BASES = 'ACGT';
const IUPAC = 'ACGTURYSWKMBDHVN';

function randomSequenceOf(length, seed, alphabet = BASES) {
  return randomSequence(length, alphabet, seed);
}

describe('agreement with the reference', () => {
  for (const k of [1, 2, 3, 4]) {
    for (const alphabet of [BASES, IUPAC, 'ACGTNX', 'acgtn']) {
      it('matches without phase, k=' + k + ' alphabet=' + alphabet, () => {
        const sequence = randomSequenceOf(60, k, alphabet);
        assert.deepEqual(toArray(zParam(sequence, { k })), oracle.kmerParams(sequence, k, 1));
      });
    }
  }

  for (const k of [1, 2, 3]) {
    for (const alphabet of [BASES, IUPAC, 'ACGTNX', 'acgtn']) {
      it('matches with phase, k=' + k + ' alphabet=' + alphabet, () => {
        const sequence = randomSequenceOf(60, k, alphabet);
        assert.deepEqual(
          toArray(zParam(sequence, { k, phase: true })),
          oracle.kmerParams(sequence, k, 3)
        );
      });
    }
  }

  for (const seed of [0, 1, 2, 3]) {
    it('matches on long sequences, seed ' + seed, () => {
      const sequence = randomSequenceOf(3000, seed);
      for (const k of [1, 2, 3]) {
        assert.deepEqual(toArray(zParam(sequence, { k })), oracle.kmerParams(sequence, k, 1));
        assert.deepEqual(
          toArray(zParam(sequence, { k, phase: true })),
          oracle.kmerParams(sequence, k, 3)
        );
      }
    });
  }
});

describe('the definition, by hand', () => {
  it('gives the classical triple for k=1', () => {
    allClose(toArray(zParam('AACG')), [0.5, 0.5, 0.0]);
    allClose(toArray(zParam('ACGT')), [0.0, 0.0, 0.0]);
    allClose(toArray(zParam('GGGG')), [1.0, -1.0, -1.0]);
  });

  it('splits by codon position with phase', () => {
    const expected = [0.5, 0.5, 0.0, 0.0, 0.5, -0.5, 0.5, 0.0, -0.5];
    allClose(toArray(zParam('AAAACCCCGGGG', { phase: true })), expected);
  });

  it('reconstructs the base composition', () => {
    const sequence = randomSequenceOf(900, 5);
    const length = sequence.length;
    const [x, y, z] = Array.from(zParam(sequence), (value) => value * length);
    const counts = {
      A: (length + x + y + z) / 4,
      C: (length - x + y - z) / 4,
      G: (length + x - y - z) / 4,
      T: (length - x - y + z) / 4
    };
    for (const base of BASES) {
      const actual = sequence.split('').filter((letter) => letter === base).length;
      assert.ok(Math.abs(counts[base] - actual) <= 1e-9, base);
    }
  });

  it('sums the phases to three times the whole', () => {
    const sequence = randomSequenceOf(900, 6);
    const whole = toArray(zParam(sequence));
    const perPhase = toArray(zParam(sequence, { phase: true }));
    const totals = [0, 0, 0];
    for (let phase = 0; phase < 3; phase++) {
      for (let comp = 0; comp < 3; comp++) totals[comp] += perPhase[phase * 3 + comp];
    }
    for (let comp = 0; comp < 3; comp++) {
      assert.ok(Math.abs(totals[comp] - 3 * whole[comp]) <= 1e-9, 'component ' + comp);
    }
  });

  it('lets the k-mer context select the last base', () => {
    const values = toArray(zParam('ACG', { k: 2 }));
    assert.equal(values.length, 12);
    allClose(values.slice(0, 3), [-1 / 3, 1 / 3, -1 / 3]); // context A, value C
    allClose(values.slice(3, 6), [1 / 3, -1 / 3, -1 / 3]); // context C, value G
    allClose(values.slice(6, 12), [0, 0, 0, 0, 0, 0]);
  });

  it('normalises k-mer counts by the length', () => {
    const values = toArray(zParam('ACG'.repeat(3), { k: 2 }));
    // three 2-mers per block, but only eight 2-mers in nine bases
    allClose(values.slice(0, 3), [-3 / 9, 3 / 9, -3 / 9]); // A->C three times
    allClose(values.slice(3, 6), [3 / 9, -3 / 9, -3 / 9]); // C->G three times
    allClose(values.slice(6, 9), [2 / 9, 2 / 9, 2 / 9]); // G->A twice
    allClose(values.slice(9, 12), [0, 0, 0]);
  });
});

describe('shape and layout', () => {
  for (const [k, size] of [
    [1, 3],
    [2, 12],
    [3, 48],
    [4, 192]
  ]) {
    it('has ' + size + ' values for k=' + k, () => {
      assert.equal(zParam(randomSequenceOf(90, 0), { k }).length, size);
    });
  }

  for (const [k, size] of [
    [1, 9],
    [2, 36],
    [3, 144]
  ]) {
    it('has ' + size + ' phase values for k=' + k, () => {
      assert.equal(zParam(randomSequenceOf(90, 0), { k, phase: true }).length, size);
    });
  }

  it('lays the phases out first', () => {
    const flat = zParam(randomSequenceOf(90, 2), { k: 2, phase: true });
    assert.equal(flat.length, 36);
    for (let phase = 0; phase < 3; phase++) {
      assert.equal(flat.subarray(phase * 12, (phase + 1) * 12).length, 12);
    }
  });

  it('returns a Float64Array', () => {
    assert.ok(zParam(randomSequenceOf(30, 0)) instanceof Float64Array);
    assert.ok(zParam(randomSequenceOf(30, 0), { phase: true }) instanceof Float64Array);
  });
});

describe('degenerate and unknown characters', () => {
  it('splits an ambiguous context', () => {
    const values = toArray(zParam('RC', { k: 2 }));
    allClose(values.slice(0, 3), [-1 / 4, 1 / 4, -1 / 4]); // half to A, over L=2
    allClose(values.slice(3, 6), [0, 0, 0]);
    allClose(values.slice(6, 9), [-1 / 4, 1 / 4, -1 / 4]); // half to G
    allClose(values.slice(9, 12), [0, 0, 0]);
  });

  it('spreads an unknown context over all four', () => {
    const values = toArray(zParam('NC', { k: 2 }));
    for (let bucket = 0; bucket < 4; bucket++) {
      allClose(values.slice(bucket * 3, bucket * 3 + 3), [-1 / 8, 1 / 8, -1 / 8]);
    }
  });

  it('ignores an unknown value base', () => {
    assert.deepEqual(toArray(zParam('NNN', { k: 2 })), new Array(12).fill(0));
    allClose(toArray(zParam('NNN')), [0, 0, 0]);
  });

  it('accepts characters outside the alphabet', () => {
    assert.deepEqual(toArray(zParam('ACGT?XZ ')), toArray(zParam('ACGTNNNN')));
    assert.deepEqual(toArray(zParam('ACGT\u00e9')), toArray(zParam('ACGTN')));
  });

  it('keeps degenerate values fractional', () => {
    allClose(toArray(zParam('R')), [1, 0, 0]);
    allClose(toArray(zParam('Y')), [-1, 0, 0]);
    allClose(toArray(zParam('N')), [0, 0, 0]);
  });
});

describe('input handling and validation', () => {
  it('accepts a Buffer', () => {
    const sequence = randomSequenceOf(30, 8);
    assert.deepEqual(toArray(zParam(Buffer.from(sequence))), toArray(zParam(sequence)));
    assert.deepEqual(
      toArray(zParam(Buffer.from(sequence), { phase: true })),
      toArray(zParam(sequence, { phase: true }))
    );
  });

  it('rejects k out of range', () => {
    for (const k of [0, -1, 9, 100]) {
      assert.throws(() => zParam(randomSequenceOf(30, 0), { k }), /k must be between 1 and 8/);
      assert.throws(
        () => zParam(randomSequenceOf(30, 0), { k, phase: true }),
        /k must be between 1 and 8/
      );
    }
  });

  it('rejects a k that is not an integer', () => {
    assert.throws(() => zParam(randomSequenceOf(30, 0), { k: '2' }), TypeError);
    assert.throws(() => zParam(randomSequenceOf(30, 0), { k: 1.5 }), TypeError);
  });

  it('rejects a sequence shorter than k', () => {
    assert.throws(() => zParam('AC', { k: 3 }), /at least k/);
  });

  it('requires a length that is a multiple of 3 for phase', () => {
    for (const length of [1, 2, 4, 5, 7, 100]) {
      assert.throws(
        () => zParam('A'.repeat(length), { phase: true }),
        /multiple of 3/,
        'length ' + length
      );
    }
  });

  it('accepts every multiple of three for phase', () => {
    for (const length of [3, 6, 90, 123]) {
      assert.equal(zParam('A'.repeat(length), { phase: true }).length, 9);
    }
  });

  it('rejects a sequence shorter than a phase k-mer', () => {
    assert.throws(() => zParam('ACG', { k: 4, phase: true }), /at least k/);
  });
});
