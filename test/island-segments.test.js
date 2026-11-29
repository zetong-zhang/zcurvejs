'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { breakpointsFor, gcSegments } = require('../server/island-segments');

describe('GC segments between island boundaries', () => {
  it('partitions the complete molecule with every island boundary', () => {
    assert.deepEqual(
      breakpointsFor(
        [
          { start: 100, end: 250 },
          { start: 900, end: 1100 }
        ],
        1000
      ),
      [0, 100, 250, 900, 1000]
    );
  });

  it('splits a circular boundary at the origin', () => {
    assert.deepEqual(
      breakpointsFor([{ start: 900, end: 1200 }], 1000),
      [0, 200, 900, 1000]
    );
  });

  it('measures GC content over each interval', () => {
    const sequence = Buffer.from('GGCC' + 'ATAT' + 'GCGC' + 'NNNN');
    const segments = gcSegments(sequence, [
      { start: 0, end: 4 },
      { start: 8, end: 12 }
    ]);
    assert.deepEqual(
      segments.map((segment) => [segment.start, segment.end]),
      [[0, 4], [4, 8], [8, 12], [12, 16]]
    );
    assert.deepEqual(
      segments.map((segment) => segment.gc),
      [1, 0, 1, 0]
    );
  });
});
