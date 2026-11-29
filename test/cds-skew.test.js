'use strict';

// CDS skew is the fallback when neither RY nor MK forms a V. The synthetic
// chromosome has one reverse-CDS replichore followed by one forward-CDS
// replichore, so its cumulative gene-orientation curve is an exact valley.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const cdsSkew = require('../web/cds-skew');

const LENGTH = 20000;
const COUNT = 200;

function serverFeatures() {
  return Array.from({ length: COUNT }, (_, index) => ({
    key: 'c',
    replicon: 0,
    strand: index < COUNT / 2 ? -1 : 1,
    intervals: [[index * 90 + 10, index * 90 + 80]]
  }));
}

describe('the CDS-skew V classifier', () => {
  it('turns CDS orientations into a full-length Plotter component', () => {
    const values = cdsSkew.curve(serverFeatures(), LENGTH, {
      format: 'server',
      replicon: 0
    });
    assert.equal(values.length, LENGTH);
    assert.equal(values[0], 0);
    assert.equal(values[LENGTH - 1], 0);
    assert.ok(values[5000] < 0);
    assert.ok(values[15000] > -100);
    const primed = cdsSkew.detrend(values);
    assert.equal(primed[0], values[0]);
    assert.ok(Math.abs(primed[primed.length - 1] - primed[0]) < 1e-9);
  });

  it('classifies a decreasing then increasing CDS curve as a V', () => {
    const result = cdsSkew.classify(serverFeatures(), LENGTH, {
      format: 'server',
      replicon: 0
    });
    assert.equal(result.shape, 'V');
    assert.equal(result.cdsCount, COUNT);
    assert.ok(result.quality > 0.99);
    assert.ok(Math.abs(result.trough - LENGTH / 2) < 1500);
    assert.ok(result.peak > result.trough);
  });

  it('accepts the Plotter feature representation', () => {
    const features = serverFeatures().map((feature) => ({
      type: 'gene',
      coding: true,
      strand: feature.strand,
      start: feature.intervals[0][0],
      end: feature.intervals[0][1],
      segments: feature.intervals
    }));
    const result = cdsSkew.classify(features, LENGTH, { format: 'plotter' });
    assert.equal(result.shape, 'V');
    assert.ok(result.quality > 0.99);
  });

  it('uses the same monotone-run classifier as RY and MK', () => {
    const features = serverFeatures().map((feature, index) => ({
      ...feature,
      strand: Math.floor(index / 50) % 2 === 0 ? -1 : 1
    }));
    const result = cdsSkew.classify(features, LENGTH, {
      format: 'server',
      replicon: 0
    });
    assert.equal(result.shape, 'Z');
    assert.equal(result.runs, 4);
    assert.match(result.reason, /does not form a V/);
  });

  it('keeps a CDS that crosses the origin next to the origin', () => {
    const center = cdsSkew.circularCenter([[LENGTH - 20, LENGTH], [0, 20]], LENGTH);
    assert.ok(center < 1 || center > LENGTH - 1);
  });

  it('leaves an annotation-poor sequence unclassified', () => {
    const features = serverFeatures().slice(0, cdsSkew.MIN_CDS - 1);
    assert.equal(cdsSkew.curve(features, LENGTH, {
      format: 'server',
      replicon: 0
    }), null);
    const result = cdsSkew.classify(features, LENGTH, {
      format: 'server',
      replicon: 0
    });
    assert.equal(result.shape, 'other');
    assert.match(result.reason, /too few CDS/);
  });
});
