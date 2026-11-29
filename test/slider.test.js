'use strict';

// The slider helpers behind the window and wing controls.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const slider = require('../web/slider');

describe('the logarithmic mapping', () => {
  it('spans 10 to 100000', () => {
    assert.equal(slider.logToValue(0), 10);
    assert.equal(slider.logToValue(slider.STEPS), 100000);
  });

  it('puts the middle of the track at the geometric mean', () => {
    assert.equal(slider.logToValue(slider.STEPS / 2), 1000);
  });

  it('lands exactly on the decade boundaries', () => {
    for (const value of [10, 1000, 100000]) {
      assert.equal(slider.logToValue(slider.valueToLog(value)), value, String(value));
    }
  });

  it('stays within a fraction of a percent between steps', () => {
    for (let value = 100; value < 90000; value *= 1.7) {
      const back = slider.logToValue(slider.valueToLog(Math.round(value)));
      assert.ok(Math.abs(back - value) / value < 0.01, value + ' -> ' + back);
    }
  });

  it('clamps out-of-range input', () => {
    assert.equal(slider.logToValue(-50), 10);
    assert.equal(slider.logToValue(5000), 100000);
    assert.equal(slider.valueToLog(1), 0);
    assert.equal(slider.valueToLog(1e9), slider.STEPS);
  });
});

describe('reading the typed value', () => {
  it('accepts a number in range', () => {
    assert.deepEqual(slider.parseSize('250'), { ok: true, value: 250 });
    assert.deepEqual(slider.parseSize(' 10 '), { ok: true, value: 10 });
    assert.deepEqual(slider.parseSize('100000'), { ok: true, value: 100000 });
  });

  it('rejects an empty field', () => {
    const result = slider.parseSize('');
    assert.equal(result.ok, false);
    assert.match(result.error, /required/);
  });

  it('rejects a non-number', () => {
    assert.equal(slider.parseSize('abc').ok, false);
    assert.match(slider.parseSize('abc').error, /must be a number/);
  });

  it('rejects a fraction when whole numbers are wanted', () => {
    const result = slider.parseSize('2.5');
    assert.equal(result.ok, false);
    assert.match(result.error, /whole number/);
  });

  it('rejects a value outside the range', () => {
    assert.match(slider.parseSize('5').error, /between 10 and 100000/);
    assert.match(slider.parseSize('1000000').error, /between 10 and 100000/);
  });

  it('honours a different range and decimal flag', () => {
    assert.deepEqual(slider.parseSize('2.5', { min: 1, max: 3, integer: false }), {
      ok: true,
      value: 2.5
    });
    assert.equal(slider.parseSize('3.5', { min: 1, max: 3, integer: false }).ok, false);
    assert.equal(slider.parseSize('3.5', { min: 1, max: 3 }).ok, false);
  });

  it('names the field in the message', () => {
    assert.match(slider.parseSize('', { name: 'window' }).error, /window/);
  });
});
