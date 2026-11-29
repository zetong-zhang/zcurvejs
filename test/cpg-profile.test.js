'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const profile = require('../web/cpg-profile');

describe('the cumulative CpG profile', () => {
  it('rises through CpG-rich sequence and falls through non-CpG sequence', () => {
    const values = profile.curve('CGCGAAAA');
    assert.deepEqual(Array.from(values), [1, 0, 1, 0, -1, -2, -3, -4]);
    assert.deepEqual(Array.from(profile.curve('cgcgaaaa')), Array.from(values));
  });

  it('gives ambiguous bases and gaps no contribution', () => {
    const values = profile.curve('CNGNN');
    assert.deepEqual(Array.from(values), [-1, -1, -2, -2, -2]);
  });

  it('closes a primed profile at both ends', () => {
    const values = profile.curve('CGAAAACG', true);
    assert.ok(Math.abs(values[0] - values[values.length - 1]) < 1e-12);
  });
});
