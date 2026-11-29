'use strict';

// Walk through the five component series, check the identity that makes the
// Z-curve parameters a description of the base composition, and draw one.

const { COMPONENTS, zcurve } = require('..');

// Deterministic pseudo-random sequence, so the output is always the same.
function randomSequence(length, weights, seed) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
  const bases = 'ACGT';
  const total = weights.reduce((a, b) => a + b, 0);
  let out = '';
  for (let i = 0; i < length; i++) {
    let pick = next() * total;
    for (let b = 0; b < 4; b++) {
      pick -= weights[b];
      if (pick < 0) {
        out += bases[b];
        break;
      }
    }
    if (out.length !== i + 1) out += 'A';
  }
  return out;
}

const sequence = randomSequence(3000, [25, 25, 25, 25], 42);
console.log('zcurvejs ' + require('../package.json').version + ' | ' + sequence.length + ' bases');

console.log('\ncomponent                    end     min     max   definition');
for (let comp = 0; comp < COMPONENTS.length; comp++) {
  const values = zcurve(sequence, comp);
  const end = values[values.length - 1];
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const entry = COMPONENTS[comp];
  console.log(
    '  ' +
      entry.name.padEnd(2) +
      ' ' +
      entry.label.padEnd(22) +
      String(Math.round(end)).padStart(5) +
      String(Math.round(min)).padStart(8) +
      String(Math.round(max)).padStart(8) +
      '   ' +
      entry.definition
  );
}

// The identity: (L, x, y, z) gives back the counts.
const length = sequence.length;
const x = zcurve(sequence, 0)[length - 1];
const y = zcurve(sequence, 1)[length - 1];
const z = zcurve(sequence, 2)[length - 1];
const counts = {
  A: (length + x + y + z) / 4,
  C: (length - x + y - z) / 4,
  G: (length + x - y - z) / 4,
  T: (length - x - y + z) / 4
};
const actual = { A: 0, C: 0, G: 0, T: 0 };
for (const base of sequence) actual[base] += 1;

console.log('\n(L, x, y, z) reconstructs the composition:');
for (const base of 'ACGT') {
  console.log(
    '  ' + base + ': ' + counts[base].toFixed(0).padStart(5) + ' (counted ' + actual[base] + ')'
  );
}

// A crude ASCII plot of the detrended GC disparity.
const residual = zcurve(sequence, 4, true);
let low = Infinity;
let high = -Infinity;
for (const value of residual) {
  if (value < low) low = value;
  if (value > high) high = value;
}
const width = 72;
const height = 13;
const grid = Array.from({ length: height }, () => new Array(width).fill(' '));
for (let column = 0; column < width; column++) {
  const from = Math.floor((column * residual.length) / width);
  const to = Math.floor(((column + 1) * residual.length) / width);
  let value = 0;
  for (let i = from; i < to; i++) value += residual[i];
  value /= Math.max(1, to - from);
  const row =
    height - 1 - Math.round(((value - low) / (high - low || 1)) * (height - 1));
  grid[row][column] = '*';
}
console.log('\nGC disparity, prime = true (ASCII plot):');
for (const row of grid) console.log('  ' + row.join(''));
