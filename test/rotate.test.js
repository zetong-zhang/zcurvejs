'use strict';

// Rotating a circular record moves both the bases and every annotation.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const {
  rotateFeature,
  rotateRecord,
  rotationButtonState,
  originalCoordinate,
  originalCoordinateSegments,
  rotationPoints,
  rotationTargetOffset,
  shiftPoints
} = require('../web/rotate');

describe('rotating a V-shaped record', () => {
  it('moves the selected base to position zero', () => {
    const record = { sequence: 'ABCDEFGHIJ' };
    const rotated = rotateRecord(record, 4);
    assert.equal(rotated.sequence, 'EFGHIJABCD');
    assert.deepEqual(rotated.rotation, { offset: 4 });
    assert.equal(record.sequence, 'ABCDEFGHIJ', 'the source record is unchanged');
  });

  it('wraps offsets and rejects non-integer positions', () => {
    assert.equal(rotateRecord({ sequence: 'ACGT' }, 5).sequence, 'CGTA');
    assert.equal(rotateRecord({ sequence: 'ACGT' }, -1).sequence, 'TACG');
    assert.throws(() => rotateRecord({ sequence: 'ACGT' }, 1.5), /integer/);
    assert.throws(() => rotateRecord({ sequence: '' }, 0), /non-empty/);
  });

  it('moves ordinary and origin-crossing feature intervals', () => {
    const record = {
      sequence: 'ABCDEFGHIJ',
      features: [
        { type: 'gene', start: 1, end: 4, strand: 1, label: 'left' },
        { type: 'gene', start: 8, end: 9, strand: -1, label: 'right' },
        { type: 'CDS', start: 4, end: 8, strand: 1, label: 'crosses new origin' }
      ]
    };
    const rotated = rotateRecord(record, 5);
    assert.deepEqual(
      rotated.features.map((feature) => feature.segments),
      [
        [[6, 9]],
        [[3, 4]],
        [[0, 3], [9, 10]]
      ]
    );
    assert.deepEqual(
      rotated.features.map((feature) => [feature.start, feature.end]),
      [
        [6, 9],
        [3, 4],
        [0, 10]
      ]
    );
    assert.equal(rotated.features[2].wraps, true);
    assert.equal(rotated.features[1].strand, -1);
  });

  it('rotates every passed origin marker with the sequence', () => {
    const rotated = rotateRecord(
      {
        sequence: 'AACCGGTT',
        origins: [
          { source: 'doric', start: 1, end: 3, position: 2, segments: [[1, 3]] },
          { source: 'orifinderarch', start: 6, end: 8, position: 7, segments: [[6, 8]] },
          { source: 'genbank', start: 4, end: 6, position: 5, segments: [[4, 6]] }
        ]
      },
      2
    );
    assert.deepEqual(
      rotated.origins.map((origin) => ({
        source: origin.source,
        start: origin.start,
        end: origin.end,
        position: origin.position,
        segments: origin.segments
      })),
      [
        { source: 'doric', start: 0, end: 8, position: 0, segments: [[0, 1], [7, 8]] },
        { source: 'orifinderarch', start: 4, end: 6, position: 5, segments: [[4, 6]] },
        { source: 'genbank', start: 2, end: 4, position: 3, segments: [[2, 4]] }
      ]
    );
  });

  it('keeps separate segments separate while shifting each one', () => {
    const feature = {
      type: 'gene',
      start: 2,
      end: 9,
      strand: -1,
      segments: [[2, 4], [7, 9]]
    };
    const shifted = rotateFeature(feature, 5, 10);
    assert.deepEqual(shifted.segments, [[2, 4], [7, 9]]);
    assert.equal(shifted.start, 2);
    assert.equal(shifted.end, 9);
  });

  it('moves pTER with pORI and wraps it inside the sequence', () => {
    assert.deepEqual(
      rotationPoints({ source: 'MK', type: 'MK-V', pORI: 7, pTER: 2 }, 7, 10),
      { source: 'MK', type: 'MK-V', pORI: 0, pTER: 5 }
    );
    assert.deepEqual(
      rotationPoints({ source: 'RY', type: 'RY-V', pORI: 8, pTER: 9 }, 8, 10),
      { source: 'RY', type: 'RY-V', pORI: 0, pTER: 1 }
    );
  });

  it('shifts both V landmarks for terminus and custom rotations', () => {
    assert.deepEqual(
      shiftPoints({ source: 'MK', type: 'MK-V', pORI: 7, pTER: 2 }, 2, 10),
      { source: 'MK', type: 'MK-V', pORI: 5, pTER: 0 }
    );
    assert.deepEqual(
      shiftPoints({ source: 'MK', type: 'MK-V', pORI: 7, pTER: 2 }, -1, 10),
      { source: 'MK', type: 'MK-V', pORI: 8, pTER: 3 }
    );
  });
});

describe('the rotation targets', () => {
  const points = { source: 'MK', type: 'MK-V', pORI: 4, pTER: 9 };

  it('resolves origin, terminus and one-based custom bases', () => {
    assert.equal(rotationTargetOffset({ target: 'origin', points, length: 10 }).offset, 4);
    assert.equal(rotationTargetOffset({ target: 'terminus', points, length: 10 }).offset, 9);
    assert.equal(
      rotationTargetOffset({ target: 'custom', customPosition: '1', length: 10 }).offset,
      0
    );
    assert.match(
      rotationTargetOffset({ target: 'custom', customPosition: '11', length: 10 }).error,
      /from 1 to 10/
    );
    assert.match(rotationTargetOffset({ target: 'origin', length: 10 }).error, /V-shape/);
  });

  it('disables buttons without a record or valid offset', () => {
    assert.equal(rotationButtonState().disabled, true);
    assert.equal(
      rotationButtonState({ hasRecord: true, offset: 4 }).disabled,
      false
    );
    assert.equal(
      rotationButtonState({ hasRecord: true, offset: null }).disabled,
      true
    );
    assert.equal(
      rotationButtonState({ hasRecord: true, offset: 0 }).disabled,
      true
    );
  });

  it('becomes a working reset control after rotation', () => {
    const originalRecord = { sequence: 'ACGT' };
    assert.deepEqual(
      rotationButtonState({
        hasRecord: true,
        offset: null,
        rotation: { originalRecord }
      }),
      {
        disabled: false,
        label: 'Reset',
        title: 'Restore the original sequence orientation and annotation coordinates'
      }
    );
  });

  it('returns to the rotation label when the rotation state is cleared', () => {
    assert.deepEqual(
      rotationButtonState({
        hasRecord: true,
        offset: 4,
        rotation: null
      }).label,
      'Rotate'
    );
  });
});

describe('the original coordinate frame', () => {
  it('maps the rotated display order back to one-based original coordinates', () => {
    assert.equal(originalCoordinate(0, 1000, 100), 101);
    assert.equal(originalCoordinate(899, 1000, 100), 1000);
    assert.equal(originalCoordinate(900, 1000, 100), 1);
    assert.equal(originalCoordinate(999, 1000, 100), 100);
  });

  it('splits coordinate ranges where the rotated sequence wraps', () => {
    assert.deepEqual(originalCoordinateSegments(0, 1000, 1000, 100), [
      [101, 1000],
      [1, 100]
    ]);
    assert.deepEqual(originalCoordinateSegments(850, 950, 1000, 100), [
      [951, 1000],
      [1, 50]
    ]);
    assert.deepEqual(originalCoordinateSegments(50, 150, 1000, 100), [[151, 250]]);
  });
});
