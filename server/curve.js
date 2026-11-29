'use strict';

// The one definition of a curve over a stored genome.
//
// Everything the database draws comes from here, and everything here is what the
// core does to a sequence:
//
//   z(n)  the sum of the increments of the first n bases -- the value after the
//         base at position n, counting from 1
//   s(n)  z(n) with the line through the first and the last value removed:
//         k = (z(N) - z(1)) / (N - 1) and s(n) = z(n) - k (n - 1)
//
// Positions are genome coordinates. A gap is a base whose increment is zero: it
// takes its place in the length, adds nothing to the sum, and spreads the
// detrend exactly as the core does when it is handed the same sequence with Ns
// in place.
//
// Two cursors answer z(n), and they agree to the last bit:
//
//   counted  the counting index holds the totals of every 4096 bases, so a
//            widely spaced position costs a lookup per block
//   walked   the packed bytes are read in order, four bases per byte
//
// A caller picks whichever is cheaper for the positions it wants. The values are
// the same, which `test/curve.test.js` pins against the core.

const fs = require('node:fs');

const indexModule = require('./genome-index');

const COMPONENTS = 5;

// per packed byte: the five deltas of its four bases
const BYTES = new Float64Array(256 * 5);
for (let byte = 0; byte < 256; byte++) {
  for (let k = 0; k < 4; k++) {
    const code = (byte >> (6 - 2 * k)) & 3;
    BYTES[byte * 5 + 0] += code === 0 || code === 2 ? 1 : -1; // RY
    BYTES[byte * 5 + 1] += code === 0 || code === 1 ? 1 : -1; // MK
    BYTES[byte * 5 + 2] += code === 0 || code === 3 ? 1 : -1; // WS
    BYTES[byte * 5 + 3] += code === 0 ? 1 : code === 3 ? -1 : 0; // AT
    BYTES[byte * 5 + 4] += code === 2 ? 1 : code === 1 ? -1 : 0; // GC
  }
}

// the five increments of one base, by its two-bit code
const DELTA = [
  (code) => (code === 0 || code === 2 ? 1 : -1),
  (code) => (code === 0 || code === 1 ? 1 : -1),
  (code) => (code === 0 || code === 3 ? 1 : -1),
  (code) => (code === 0 ? 1 : code === 3 ? -1 : 0),
  (code) => (code === 2 ? 1 : code === 1 ? -1 : 0)
];

function components(a, c, g, t) {
  return [a + g - (c + t), a + c - (g + t), a + t - (g + c), a - t, g - c];
}

// genome position -> position in the packed stream, gaps removed
function packedIndex(gaps) {
  const flat = [];
  for (const [gapStart, gapEnd] of gaps || []) flat.push(gapStart, gapEnd);
  if (!flat.length) return (base) => base;
  return (base) => {
    let lost = 0;
    for (let i = 0; i < flat.length; i += 2) {
      if (flat[i] >= base) break;
      lost += Math.min(flat[i + 1], base - 1) - flat[i] + 1;
    }
    return base - lost;
  };
}

// ------------------------------------------------------------------ cursors

// z(n) from the counting index. Positions must not decrease, which lets the
// cursor keep its partial block and cost a step only for the bases it has not
// counted yet.
function countedCursor({ seqPath, length, gaps }) {
  const index = indexModule.ensure(seqPath, length, gaps);
  const reader = new indexModule.BlockReader(seqPath);
  const packedAt = packedIndex(gaps);
  const whole = new Float64Array(4); // counts at the start of the current block
  const partial = new Float64Array(4); // counts inside it, before within
  let block = 0;
  let within = 0;

  return {
    z(base) {
      const packed = packedAt(base);
      const target = Math.floor(packed / indexModule.BLOCK);

      while (block < target) {
        whole[0] += index.counts[block * 4];
        whole[1] += index.counts[block * 4 + 1];
        whole[2] += index.counts[block * 4 + 2];
        whole[3] += index.counts[block * 4 + 3];
        block++;
        within = 0;
        partial.fill(0);
      }

      const rest = packed - target * indexModule.BLOCK;
      if (rest < within) {
        // a caller went backwards: count this block again from its start
        within = 0;
        partial.fill(0);
      }

      if (rest > within) {
        const bytes = reader.at(target);
        for (let i = within; i < rest; i++) {
          const code = (bytes[i >> 2] >> (6 - 2 * (i & 3))) & 3;
          partial[code] += 1;
        }
        within = rest;
      }

      return components(
        whole[0] + partial[0],
        whole[1] + partial[1],
        whole[2] + partial[2],
        whole[3] + partial[3]
      );
    },
    close() {
      reader.close();
    }
  };
}

// z(n) from the packed bytes, read in order. Positions must not decrease.
//
// The bytes carry the five increments directly, so this cursor adds increments
// and keeps the five component values: no conversion from base counts is needed,
// and the result is the same series the core builds.
function walkedCursor({ seqPath, length, gaps }) {
  const packedAt = packedIndex(gaps);
  const list = gaps || [];
  const fd = fs.openSync(seqPath, 'r');
  const buffer = Buffer.allocUnsafe(1 << 20); // four megabases a read
  const sums = new Float64Array(COMPONENTS);
  let consumed = 0; // genome positions already summed
  let chunkByte = 0;
  let filled = 0;

  // make sure the byte at `index` is in the buffer
  function ensure(index) {
    if (index >= chunkByte && index < chunkByte + filled) return true;
    chunkByte = index;
    filled = fs.readSync(fd, buffer, 0, buffer.length, chunkByte);
    return filled > 0;
  }

  // add the bases of [from, to), a range that holds no gap
  function addRun(from, to) {
    let packed = packedAt(from);
    const stop = packedAt(to);
    while (packed < stop) {
      const byte = Math.floor(packed / 4);
      if (!ensure(byte)) return;
      const value = buffer[byte - chunkByte];
      const offset = packed & 3;
      if (offset === 0 && packed + 4 <= stop) {
        const at = value * 5;
        sums[0] += BYTES[at];
        sums[1] += BYTES[at + 1];
        sums[2] += BYTES[at + 2];
        sums[3] += BYTES[at + 3];
        sums[4] += BYTES[at + 4];
        packed += 4;
        continue;
      }
      const code = (value >> (6 - 2 * offset)) & 3;
      for (let c = 0; c < COMPONENTS; c++) sums[c] += DELTA[c](code);
      packed += 1;
    }
  }

  function advance(to) {
    while (consumed < to) {
      const inside = list.find(([start, end]) => consumed >= start && consumed <= end);
      if (inside) {
        consumed = Math.min(to, inside[1] + 1);
        continue;
      }
      const following = list.find(([start]) => start > consumed);
      const runEnd = Math.min(to, following ? following[0] : to);
      if (runEnd <= consumed) return;
      addRun(consumed, runEnd);
      consumed = runEnd;
    }
  }

  return {
    z(base) {
      if (base > consumed) advance(base);
      return [sums[0], sums[1], sums[2], sums[3], sums[4]];
    },
    close() {
      fs.closeSync(fd);
    }
  };
}

// ------------------------------------------------------------------- slopes

// The detrend slope of primed curves over [from, to), from the counts: the line
// through the first base and the last, as the core takes it for that sequence.
function slopeOf({ seqPath, length, gaps, from, to }) {
  const start = Math.max(0, Math.min(length, Math.round(from)));
  const stop = Math.max(start + 2, Math.min(length, Math.round(to)));
  const cursor = countedCursor({ seqPath, length, gaps });
  try {
    const first = cursor.z(start + 1);
    const last = cursor.z(stop);
    const steps = Math.max(1, stop - start - 1);
    const k = new Float64Array(COMPONENTS);
    for (let c = 0; c < COMPONENTS; c++) k[c] = (last[c] - first[c]) / steps;
    return k;
  } finally {
    cursor.close();
  }
}

// ------------------------------------------------------------------- a curve

// The curve of one range, on the core's convention: the raw value relative to the
// base the reader calls zero, and, when primed, the same value with the line
// through the range's own first and last value removed.
function curveOf(options) {
  const { seqPath, length, gaps, from, to, prime, strategy } = options;
  // the base whose value the curve calls zero: the molecule's start when the
  // caller names one, the genome's start otherwise
  const zeroBase = Math.max(0, Math.min(from, Math.round(options.zero ?? 0)));
  const cursor =
    strategy === 'walked'
      ? walkedCursor({ seqPath, length, gaps })
      : countedCursor({ seqPath, length, gaps });
  const k = prime ? slopeOf({ seqPath, length, gaps, from, to }) : new Float64Array(COMPONENTS);
  // read before any position, so a single-pass cursor stays monotone
  const zero = cursor.z(zeroBase);
  let last = zeroBase;

  return {
    // the plotted value at a genome position, for positions that do not decrease
    at(position) {
      if (position < last) throw new Error('curve positions must not decrease');
      const z = cursor.z(position);
      last = position;
      const values = new Array(COMPONENTS);
      for (let c = 0; c < COMPONENTS; c++) {
        let value = z[c] - zero[c];
        if (prime) value -= k[c] * (position - from - 1);
        values[c] = value;
      }
      return values;
    },
    close() {
      cursor.close();
    }
  };
}

// A cumulative curve read around one circular replicon from a new starting
// base. Two cursors cover the two physical runs (rotation point to replicon end,
// then replicon start to rotation point); no rotated sequence is materialized.
function ringCurveOf(options) {
  const {
    seqPath,
    length,
    gaps,
    ringStart = 0,
    ringLength = length,
    prime = false
  } = options;
  const start = Math.max(0, Math.min(length - 1, Math.round(ringStart)));
  const span = Math.max(1, Math.min(length - start, Math.round(ringLength)));
  const end = start + span;
  const rotation = ((Math.round(options.rotation || 0) % span) + span) % span;
  const offset = start + rotation;
  const probe = countedCursor({ seqPath, length, gaps });
  const tail = countedCursor({ seqPath, length, gaps });
  const head = countedCursor({ seqPath, length, gaps });
  let startValue;
  let offsetValue;
  let firstValue;
  let endValue;
  const slope = new Float64Array(COMPONENTS);

  try {
    startValue = probe.z(start);
    offsetValue = probe.z(offset);
    firstValue = probe.z(offset + 1);
    endValue = probe.z(end);
    if (prime) {
      const steps = Math.max(1, span - 1);
      for (let c = 0; c < COMPONENTS; c++) {
        slope[c] = (endValue[c] - startValue[c] - (firstValue[c] - offsetValue[c])) / steps;
      }
    }
  } finally {
    probe.close();
  }

  const split = span - rotation;
  return {
    at(position) {
      const local = Math.max(0, Math.min(span, Math.round(position)));
      let z;
      if (local <= split) {
        z = tail.z(offset + local);
      } else {
        z = head.z(start + local - split);
      }
      const values = new Array(COMPONENTS);
      for (let c = 0; c < COMPONENTS; c++) {
        let value;
        if (local <= split) {
          value = z[c] - offsetValue[c];
        } else {
          value =
            endValue[c] -
            offsetValue[c] +
            z[c] -
            startValue[c];
        }
        if (prime) value -= slope[c] * (local - 1);
        values[c] = value;
      }
      return values;
    },
    close() {
      tail.close();
      head.close();
    }
  };
}

module.exports = {
  COMPONENTS,
  packedIndex,
  slopeOf,
  countedCursor,
  walkedCursor,
  curveOf,
  ringCurveOf,
  components,
  BYTES,
  DELTA
};
