'use strict';

// The Plotter runs its own browser-side classifier so uploaded sequences can be
// typed without a round trip. It must agree with the database classifier.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const serverShape = require('../server/genome-shape');
const browserShape = require('../web/vshape');

function ring(heights, lengths) {
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const values = new Float64Array(total);
  let position = 0;
  for (let i = 0; i < heights.length; i++) {
    const from = heights[i];
    const to = heights[(i + 1) % heights.length];
    for (let step = 0; step < lengths[i]; step++) {
      values[position++] = from + ((to - from) * step) / lengths[i];
    }
  }
  return values;
}

describe('the Plotter V-type classifier', () => {
  it('uses the same straightness threshold in the server and browser', () => {
    assert.equal(serverShape.MIN_QUALITY, 0.8);
    assert.equal(browserShape.MIN_QUALITY, 0.8);
    assert.equal(
      browserShape.ORIENTATION_CORRELATION,
      serverShape.ORIENTATION_CORRELATION
    );
  });

  it('matches the database classifier for V, Z and flat curves', () => {
    const cases = [
      ring([0, -1000], [2000, 2000]),
      ring([0, -800, -200, -900], [1000, 1000, 1000, 1000]),
      ring([0, -800, 0, -800, 0, -800], [700, 700, 700, 700, 700, 700]),
      new Float64Array(4000),
      Float64Array.from({ length: 4000 }, (_, index) => index)
    ];
    for (const values of cases) {
      const expected = serverShape.classify(values);
      const actual = browserShape.classify(values);
      assert.deepEqual(
        {
          shape: actual.shape,
          runs: actual.runs,
          quality: actual.quality,
          peak: actual.peak,
          trough: actual.trough
        },
        {
          shape: expected.shape,
          runs: expected.runs,
          quality: expected.quality,
          peak: expected.peak,
          trough: expected.trough
        }
      );
    }
  });

  it('uses one naming contract for chromosome-level V types', () => {
    assert.equal(browserShape.vTypeFor('V', 'V'), 'Full-V');
    assert.equal(browserShape.vTypeFor('V', 'other'), 'RY-V');
    assert.equal(browserShape.vTypeFor('other', 'V'), 'MK-V');
    assert.equal(browserShape.vTypeFor('other', 'other', 'V'), 'CDS-V');
    assert.equal(browserShape.vTypeFor('V', 'other', 'V'), 'RY-V');
    assert.equal(browserShape.vTypeFor('Z', 'other'), 'Neither');
  });

  it('uses the same correlation and corrected point orientation', () => {
    const left = Float64Array.from({ length: 100 }, (_, index) => index * (99 - index));
    const right = Float64Array.from({ length: 100 }, (_, index) => index * (99 - index) * 2);
    assert.equal(browserShape.correlation(left, right), serverShape.correlation(left, right));

    const ry = { shape: 'V', peak: 10, trough: 90 };
    const mk = { shape: 'V', peak: 20, trough: 80 };
    assert.deepEqual(browserShape.vPointsFor(ry, mk, null, 0.5), {
      source: 'MK',
      pORI: 80,
      pTER: 20
    });
    assert.deepEqual(browserShape.vPointsFor(ry, mk, null, -0.5), {
      source: 'MK',
      pORI: 20,
      pTER: 80
    });
  });
});
