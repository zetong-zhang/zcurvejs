'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const {
  gaussianSmooth,
  nearestSample,
  sigmaForPercent
} = require('../web/plot3d-smooth');

describe('3D Gaussian smoothing', () => {
  it('keeps a constant trajectory unchanged', () => {
    const points = Float32Array.from([1, 2, 3, 1, 2, 3, 1, 2, 3]);
    assert.deepEqual([...gaussianSmooth(points, 1)], [...points]);
  });

  it('spreads an isolated displacement across neighbouring points', () => {
    const points = Float32Array.from([0, 0, 0, 10, 20, 30, 0, 0, 0]);
    const smoothed = gaussianSmooth(points, 0.8);
    assert.equal(smoothed.length, points.length);
    assert.ok(smoothed[3] < 10 && smoothed[3] > 0);
    assert.ok(smoothed[4] < 20 && smoothed[4] > 0);
    assert.ok(smoothed[5] < 30 && smoothed[5] > 0);
    assert.ok(smoothed[0] > 0);
    assert.equal(points[3], 10, 'the source trajectory is unchanged');
  });

  it('uses a resolution-independent percentage for sigma', () => {
    assert.equal(sigmaForPercent(1200, 1), 12);
    assert.equal(sigmaForPercent(100, 0.5), 0.5);
    assert.equal(sigmaForPercent(100, 0), 0);
  });

  it('finds the nearest sampled base position', () => {
    const positions = Uint32Array.from([0, 100, 200, 300]);
    assert.equal(nearestSample(positions, 170), 2);
    assert.equal(nearestSample(positions, 260), 3);
    assert.equal(nearestSample(positions, 20), 0);
  });
});
