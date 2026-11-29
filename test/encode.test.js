'use strict';

// Unit tests for the encoder: column naming and the two scalers.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { columnNames, encodeRecords, scaleColumns } = require('../server/encode');

function record(header, text) {
  return { header, bytes: Buffer.from(text) };
}

describe('column names', () => {
  it('names the single-base parameters x, y, z', () => {
    assert.deepEqual(columnNames(1, false), ['x', 'y', 'z']);
  });

  it('prefixes the phase when asked', () => {
    assert.deepEqual(columnNames(1, true), [
      'p0.x', 'p0.y', 'p0.z',
      'p1.x', 'p1.y', 'p1.z',
      'p2.x', 'p2.y', 'p2.z'
    ]);
  });

  it('labels the k-mer context in ACGT order', () => {
    assert.deepEqual(columnNames(2, false).slice(0, 6), ['A.x', 'A.y', 'A.z', 'C.x', 'C.y', 'C.z']);
    assert.equal(columnNames(2, false).length, 12);
    assert.equal(columnNames(3, false).length, 48);
    assert.equal(columnNames(3, true).length, 144);
    assert.deepEqual(columnNames(3, false).slice(0, 2), ['AA.x', 'AA.y']);
    assert.deepEqual(columnNames(3, false).slice(48 - 2), ['TT.y', 'TT.z']);
  });
});

describe('the scalers', () => {
  const rows = [
    [1, 10],
    [2, 20],
    [3, 30]
  ];

  it('leave the raw values alone when no scaler is chosen', () => {
    assert.deepEqual(scaleColumns(rows, 'none').values, rows);
  });

  it('standardise each column to mean 0 and standard deviation 1', () => {
    const { values, columns } = scaleColumns(rows, 'standard');
    assert.deepEqual(columns[0], { mean: 2, std: Math.sqrt(2 / 3) });
    for (let j = 0; j < 2; j++) {
      const column = values.map((row) => row[j]);
      const mean = column.reduce((a, b) => a + b, 0) / column.length;
      const variance = column.reduce((a, b) => a + (b - mean) ** 2, 0) / column.length;
      assert.ok(Math.abs(mean) < 1e-12, 'mean ' + j);
      assert.ok(Math.abs(Math.sqrt(variance) - 1) < 1e-12, 'std ' + j);
    }
  });

  it('map each column to [0, 1] with min-max', () => {
    const { values, columns } = scaleColumns(rows, 'minmax');
    assert.deepEqual(columns[0], { min: 1, max: 3 });
    assert.deepEqual(values, [
      [0, 0],
      [0.5, 0.5],
      [1, 1]
    ]);
  });

  it('turn a constant column into zero rather than NaN', () => {
    const flat = [
      [5, 1],
      [5, 2],
      [5, 3]
    ];
    for (const kind of ['standard', 'minmax']) {
      const { values } = scaleColumns(flat, kind);
      assert.deepEqual(values.map((row) => row[0]), [0, 0, 0], kind);
    }
  });

  it('survive an empty matrix', () => {
    assert.deepEqual(scaleColumns([], 'standard').values, []);
  });
});

describe('encoding records', () => {
  const records = [
    record('a', 'AAAACCCCGGGG'),
    record('b', 'GGGGCCCCAAAA'),
    record('c', 'ACGTACGTACGT')
  ];

  it('turns each sequence into one row', () => {
    const result = encodeRecords(records, { k: 1 });
    assert.equal(result.rows, 3);
    assert.equal(result.columns, 3);
    assert.deepEqual(result.names, ['k1.x', 'k1.y', 'k1.z']);
    assert.deepEqual(
      result.sequences.map((sequence) => sequence.header),
      ['a', 'b', 'c']
    );
    // x = (A+G-C-T)/L: 4 A and 4 G weigh +1, 4 C weigh -1, so 4/12
    assert.ok(Math.abs(result.values[0][0] - 4 / 12) < 1e-12);
  });

  it('splits by phase on request', () => {
    const result = encodeRecords(records, { k: 1, phase: true });
    assert.equal(result.columns, 9);
    assert.equal(result.values[0].length, 9);
    assert.equal(result.layers.length, 1);
    assert.equal(result.layers[0].phase, true);
  });

  it('stacks several encodings as layers', () => {
    const result = encodeRecords(records, { layers: [{ k: 1 }, { k: 2 }] });
    assert.equal(result.layers.length, 2);
    assert.deepEqual(
      result.layers.map((layer) => [layer.k, layer.from, layer.to, layer.columns]),
      [
        [1, 0, 3, 3],
        [2, 3, 15, 12]
      ]
    );
    assert.equal(result.columns, 15);
    assert.equal(result.values[0].length, 15);
    // the first layer is the plain parameters, unchanged
    assert.equal(result.names[0], 'k1.x');
    assert.equal(result.names[3], 'k2.A.x');
    // a layer is a block of the concatenation, not a separate matrix
    const single = encodeRecords(records, { k: 1 });
    assert.equal(result.values[0][0], single.values[0][0]);
  });

  it('keeps the same k apart by its phase flag', () => {
    const result = encodeRecords(records, { layers: [{ k: 1 }, { k: 1, phase: true }] });
    assert.deepEqual(
      result.layers.map((layer) => layer.label),
      ['k1', 'k1[ph]']
    );
    assert.equal(result.columns, 12);
  });

  it('rejects a layer that cannot be encoded', () => {
    assert.throws(() => encodeRecords(records, { layers: [{ k: 0 }] }), /k must be an integer/);
    assert.throws(() => encodeRecords(records, { layers: [{ k: 9 }] }), /k must be an integer/);
    assert.throws(
      () => encodeRecords(records, { layers: Array.from({ length: 9 }, () => ({ k: 1 })) }),
      /at most 8 layers/
    );
  });

  it('applies the scaler across records, not within one', () => {
    const spread = [record('a', 'AAAAAAAA'), record('b', 'CCCCCCCC'), record('c', 'ACGTACGT')];
    const raw = encodeRecords(spread, { k: 1 }).values;
    const scaled = encodeRecords(spread, { k: 1, scale: 'minmax' });
    assert.equal(scaled.scaling.kind, 'minmax');
    // x = (A+G-C-T)/L runs from 1 for the A block to -1 for the C block
    assert.deepEqual(
      raw.map((row) => row[0]),
      [1, -1, 0]
    );
    assert.deepEqual(
      scaled.values.map((row) => row[0]),
      [1, 0, 0.5]
    );
  });

  it('refuses more than the record cap', () => {
    const many = new Array(2001).fill(record('x', 'ACGT'));
    assert.throws(() => encodeRecords(many, { k: 1 }), /at most 2000/);
  });
});
