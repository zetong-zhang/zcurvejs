'use strict';

// Tests for zcurve(), checked against an independent oracle.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const zcurvejs = require('..');
const oracle = require('./oracle');
const { allClose, randomSequence, toArray } = require('./helpers');

const { COMPONENTS, zcurve } = zcurvejs;

function oracleSeries(sequence, comp, prime = false) {
  return oracle.series(sequence, comp, prime);
}

function stepOf(letter) {
  return [0, 1, 2, 3, 4].map((comp) => zcurve(letter, comp)[0]);
}

describe('the API surface', () => {
  it('documents the five components in order', () => {
    assert.deepEqual(
      COMPONENTS.map((entry) => entry.name),
      ['x', 'y', 'z', 'AT', 'GC']
    );
    assert.equal(zcurvejs.componentCount, 5);
    for (const entry of COMPONENTS) {
      assert.equal(typeof entry.label, 'string');
      assert.equal(typeof entry.definition, 'string');
    }
  });

  it('reports the database/core version from the compiled addon', () => {
    assert.equal(zcurvejs.version, '3.0.0');
  });

  it('returns a Float64Array of the sequence length', () => {
    for (const sequence of ['', 'A', 'ACGT', 'ACGT'.repeat(10)]) {
      const result = zcurve(sequence, 0);
      assert.ok(result instanceof Float64Array, 'a Float64Array');
      assert.equal(result.length, sequence.length);
    }
  });

  it('matches hand-computed values', () => {
    const expected = {
      0: [1, 0, 1, 0],
      1: [1, 2, 1, 0],
      2: [1, 0, -1, 0],
      3: [1, 1, 1, 0],
      4: [0, -1, 0, 0]
    };
    for (let comp = 0; comp < 5; comp++) {
      assert.deepEqual(toArray(zcurve('ACGT', comp)), expected[comp], 'component ' + comp);
    }
  });

  it('accepts buffers, Uint8Arrays and lowercase', () => {
    const values = [
      Buffer.from('ACGT'),
      new Uint8Array(Buffer.from('ACGT')),
      'acgt',
      'AcGt'
    ];
    for (const value of values) {
      assert.deepEqual(toArray(zcurve(value, 0)), [1, 0, 1, 0]);
    }
  });

  it('reads uracil as thymine', () => {
    assert.deepEqual(toArray(zcurve('ACGU', 2)), toArray(zcurve('ACGT', 2)));
    assert.deepEqual(toArray(zcurve('UUUU', 3)), toArray(zcurve('TTTT', 3)));
  });
});

describe('agreement with the oracle', () => {
  const SEQUENCES = [
    'ACGT',
    'AAAAAAAA',
    'GGGGGGGG',
    'GCGCGCGC',
    'ATATATAT',
    'ACGTRYSWKMBDHVN',
    'NNNNACGTNNNN',
    'ACGTacgtACGT',
    'A',
    'NNNNNN',
    '-.-~*',
    'ACGTRYACGTNNACGTRY'
  ];

  for (const sequence of SEQUENCES) {
    for (const prime of [false, true]) {
      it('matches on ' + JSON.stringify(sequence) + ' prime=' + prime, () => {
        for (let comp = 0; comp < 5; comp++) {
          const actual = toArray(zcurve(sequence, comp, prime));
          assert.deepEqual(actual, oracleSeries(sequence, comp, prime), 'component ' + comp);
        }
      });
    }
  }

  for (const seed of [0, 1, 7, 12345]) {
    for (const length of [1, 2, 3, 17, 256, 1000]) {
      it('matches on random length ' + length + ' seed ' + seed, () => {
        const sequence = randomSequence(length, 'ACGT', seed);
        for (let comp = 0; comp < 5; comp++) {
          for (const prime of [false, true]) {
            assert.deepEqual(
              toArray(zcurve(sequence, comp, prime)),
              oracleSeries(sequence, comp, prime)
            );
          }
        }
      });
    }
  }
});

describe('the character table', () => {
  it('gives every IUPAC code the mean of its members', () => {
    for (const [letter, members] of Object.entries(oracle.IUPAC)) {
      const expected = [0, 1, 2, 3, 4].map((comp) => {
        let sum = 0;
        for (const base of members) sum += oracle.STEPS[base][comp];
        return sum / members.length;
      });
      assert.deepEqual(stepOf(letter), expected, letter);
    }
  });

  it('does not care about case', () => {
    for (const letter of Object.keys(oracle.IUPAC)) {
      assert.deepEqual(stepOf(letter), stepOf(letter.toLowerCase()), letter);
    }
  });

  it('gives pure bases exactly one step', () => {
    for (const [base, steps] of Object.entries(oracle.STEPS)) {
      assert.deepEqual(stepOf(base), steps, base);
    }
  });

  it('lets N contribute nothing', () => {
    assert.deepEqual(stepOf('N'), [0, 0, 0, 0, 0]);
    for (let comp = 0; comp < 5; comp++) {
      assert.deepEqual(toArray(zcurve('NNNN', comp)), [0, 0, 0, 0]);
      assert.deepEqual(
        toArray(zcurve('ACGTNNNN', comp)),
        toArray(zcurve('ACGT', comp)).concat([0, 0, 0, 0])
      );
    }
  });

  it('treats the gap symbols like N', () => {
    for (const gap of '-.~*') {
      assert.deepEqual(stepOf(gap), stepOf('N'), gap);
    }
  });

  it('keeps every degenerate step inside the tetrahedron', () => {
    for (const [letter, members] of Object.entries(oracle.IUPAC)) {
      const step = stepOf(letter);
      const rows = members.split('').map((base) => oracle.STEPS[base]);
      for (let comp = 0; comp < 5; comp++) {
        const column = rows.map((row) => row[comp]);
        assert.ok(step[comp] >= Math.min(...column) - 1e-12, letter + ' lower');
        assert.ok(step[comp] <= Math.max(...column) + 1e-12, letter + ' upper');
      }
    }
  });
});

describe('prime', () => {
  it('uses the endpoint slope', () => {
    for (const sequence of ['AAAAGGGG', 'ACGTACGTACGT', 'ACGTRY', 'GGGGCCAATT']) {
      for (let comp = 0; comp < 5; comp++) {
        const raw = Array.from(zcurve(sequence, comp));
        const k = (raw[raw.length - 1] - raw[0]) / (raw.length - 1);
        // the line through the first value is removed: the first value stays and
        // the last lands on it
        const expected = raw.map((value, index) => value - k * index);
        assert.deepEqual(toArray(zcurve(sequence, comp, true)), expected, 'component ' + comp);
      }
    }
  });

  it('leaves a perfectly linear series flat', () => {
    // a straight line is its own trend, so removing it leaves a constant -- the
    // first value of the line, which is what the detrend anchors on
    for (const comp of [0, 1, 2, 3, 4]) {
      const raw = toArray(zcurve('A'.repeat(200), comp));
      const primed = toArray(zcurve('A'.repeat(200), comp, true));
      allClose(primed, new Array(200).fill(raw[0]), 1e-12);
      assert.ok(Math.abs(primed[0] - raw[0]) <= 1e-12);
    }
  });

  it('shifts every point by k times its position', () => {
    const sequence = 'AAAAGGGG';
    const raw = Array.from(zcurve(sequence, 4));
    const k = (raw[raw.length - 1] - raw[0]) / (raw.length - 1);
    const primed = zcurve(sequence, 4, true);
    raw.forEach((value, index) => {
      assert.ok(Math.abs(primed[index] - (value - k * index)) <= 1e-12, 'index ' + index);
    });
    // the first point is where the removed line started, and the last lands on it
    assert.ok(Math.abs(primed[0] - raw[0]) <= 1e-12);
    assert.ok(Math.abs(primed[raw.length - 1] - primed[0]) <= 1e-9);
  });

  it('is a no-op for a single base', () => {
    for (let comp = 0; comp < 5; comp++) {
      assert.deepEqual(toArray(zcurve('A', comp, true)), toArray(zcurve('A', comp)));
    }
  });

  it('handles an empty sequence', () => {
    assert.equal(zcurve('', 0, true).length, 0);
  });
});

describe('argument validation', () => {
  it('rejects a component out of range', () => {
    for (const bad of [-1, 5, 100]) {
      assert.throws(() => zcurve('ACGT', bad), /component must be in/);
    }
  });

  it('rejects a component of the wrong type', () => {
    // JavaScript has one number type, so 0.0 is simply 0 and is accepted.
    for (const bad of [1.5, null, '0', [0], undefined]) {
      assert.throws(() => zcurve('ACGT', bad), TypeError, String(bad));
    }
  });

  it('rejects a sequence of the wrong type', () => {
    for (const bad of [12, null, 3.5, ['ACGT'], { seq: 'ACGT' }, undefined]) {
      assert.throws(() => zcurve(bad, 0), TypeError, String(bad));
    }
  });

  it('rejects a prime that is not a boolean', () => {
    assert.throws(() => zcurve('ACGT', 0, 1), TypeError);
  });
});

describe('characters outside the alphabet', () => {
  it('count as N', () => {
    for (const bad of ['X', ' ', '\n', '?', 'E', 'Z', '7']) {
      assert.deepEqual(toArray(zcurve('AC' + bad + 'GT', 0)), toArray(zcurve('ACNGT', 0)), bad);
    }
  });

  it('do not move the curve', () => {
    for (const unknown of 'XZ ?\n\t127') {
      assert.deepEqual(stepOf(unknown), [0, 0, 0, 0, 0], JSON.stringify(unknown));
    }
    for (let comp = 0; comp < 5; comp++) {
      assert.deepEqual(toArray(zcurve('AC7XZ?', comp)), toArray(zcurve('ACNNNN', comp)));
      assert.deepEqual(toArray(zcurve('ac7xz?', comp)), toArray(zcurve('ACNNNN', comp)));
    }
  });

  it('includes non-ASCII text', () => {
    for (const sequence of ['ACGT\u00e9', 'ACGT\u4e2d']) {
      assert.deepEqual(toArray(zcurve(sequence, 0)), toArray(zcurve('ACGTN', 0)));
    }
    // an astral character is two UTF-16 code units, so it becomes two unknowns
    assert.deepEqual(toArray(zcurve('ACGT\u{1f600}', 0)), toArray(zcurve('ACGTNN', 0)));
  });
});

describe('the input buffer', () => {
  it('is read, not retained', () => {
    const buffer = Buffer.from('ACGT');
    const first = zcurve(buffer, 0).slice();
    buffer.write('AAAA');
    assert.deepEqual(toArray(first), [1, 0, 1, 0]);
    assert.deepEqual(toArray(zcurve(buffer, 0)), [1, 2, 3, 4]);
  });

  it('respects a Uint8Array view into a larger buffer', () => {
    const whole = Buffer.from('TTACGTGG');
    const view = new Uint8Array(whole.buffer, whole.byteOffset + 2, 4);
    assert.deepEqual(toArray(zcurve(view, 0)), [1, 0, 1, 0]);
  });
});
