'use strict';

// The independent references the tests compare against.
//
// Nothing here is shared with the package: `series` is written from the
// definition of the five components, `findIsland` is a literal transcription of
// the Zisland finder, and `kmerParams` enumerates every k-mer and every base
// its context could be.

const STEPS = {
  A: [1, 1, 1, 1, 0],
  C: [-1, 1, -1, 0, -1],
  G: [1, -1, -1, 0, 1],
  T: [-1, -1, 1, -1, 0]
};

const IUPAC = {
  A: 'A', C: 'C', G: 'G', T: 'T', U: 'T',
  R: 'AG', Y: 'CT', S: 'CG', W: 'AT', K: 'GT', M: 'AC',
  B: 'CGT', D: 'AGT', H: 'ACT', V: 'ACG', N: 'ACGT'
};

// The finder's correlation scale: 2 * sqrt(3), as the original spells it.
const PCC_CONST = 3.4641016151;

function decode(sequence) {
  if (typeof sequence === 'string') return sequence;
  return Buffer.from(sequence).toString('latin1');
}

// Per-component increments of one character: the mean over the bases it stands
// for, with a character outside the alphabet standing for nothing (like N).
function steps(letter) {
  const members = IUPAC[letter.toUpperCase()] || 'ACGT';
  const share = 1 / members.length;
  const out = [0, 0, 0, 0, 0];
  for (let comp = 0; comp < 5; comp++) {
    let sum = 0;
    for (const base of members) sum += STEPS[base][comp];
    out[comp] = sum * share;
  }
  return out;
}

function series(sequence, comp, prime = false) {
  const text = decode(sequence);
  const values = [];
  let running = 0;
  for (let i = 0; i < text.length; i++) {
    running += steps(text[i])[comp];
    values.push(running);
  }
  if (prime && values.length > 1) {
    // the line through the first value is removed, so the first value stays and
    // the last one lands on it
    const k = (values[values.length - 1] - values[0]) / (values.length - 1);
    for (let i = 0; i < values.length; i++) {
      values[i] -= k * i;
    }
  }
  return values;
}

function findIsland(values, window = 60, sigma = 3.0, minR = 0.98) {
  const n = values.length;
  const source = Array.from(values, Number);

  // 1. detrend through the two endpoints
  const origin = source.slice();
  const k = (origin[n - 1] - origin[0]) / (n - 1);
  for (let i = 1; i < n; i++) origin[i] -= k * i;

  // 2. Gaussian kernel, 6*ceil(sigma)+1 taps
  const half = Math.floor((6 * Math.ceil(sigma) + 1) / 2);
  let weights = [];
  for (let i = -half; i <= half; i++) weights.push(Math.exp((-0.5 * i * i) / (sigma * sigma)));
  const total = weights.reduce((a, b) => a + b, 0);
  weights = weights.map((w) => w / total);

  // 3. circular smoothing, taps in increasing order
  const filtered = [];
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = -half; j <= half; j++) {
      acc += origin[(((i + j) % n) + n) % n] * weights[j + half];
    }
    filtered.push(acc);
  }

  // 4. the sliding window walks the ring
  const pcc = (sums) => {
    const lxy = sums.xy / (window - 1) - sums.y / 2;
    const variance = sums.y2 - (sums.y * sums.y) / window;
    if (!(variance > 0)) return 0;
    return (PCC_CONST * lxy) / Math.sqrt(variance) / Math.sqrt(window);
  };
  const sumsAt = (begin) => {
    const sums = { xy: 0, y: 0, y2: 0 };
    for (let i = 0; i < window; i++) {
      const value = filtered[(begin + i) % n];
      sums.xy += i * value;
      sums.y += value;
      sums.y2 += value * value;
    }
    return sums;
  };
  const slide = (sums, begin) => {
    const leaving = filtered[begin % n];
    const arriving = filtered[(begin + window) % n];
    sums.y += arriving - leaving;
    sums.xy += window * arriving - sums.y;
    sums.y2 += arriving * arriving - leaving * leaving;
  };

  // start at a quiet window, so no region is cut in half by the origin
  let sums = sumsAt(0);
  let cut = n;
  if (pcc(sums) <= minR) {
    cut = 0;
  } else {
    for (let begin = 1; begin < n; begin++) {
      slide(sums, begin - 1);
      if (pcc(sums) <= minR) {
        cut = begin;
        break;
      }
    }
  }

  const regions = [];
  if (cut === n) {
    regions.push({ start: 0, end: n });
  } else {
    sums = sumsAt(cut);
    let recording = false;
    let start = 0;
    for (let step = 1; step < n; step++) {
      const begin = cut + step;
      slide(sums, begin - 1);
      const value = pcc(sums);
      if (recording) {
        if (value <= minR) {
          regions.push({ start, end: begin + window });
          recording = false;
        }
      } else if (value > minR) {
        start = begin;
        recording = regions.length === 0 || start > regions[regions.length - 1].end;
        if (!recording) {
          regions[regions.length - 1].end = begin + window;
        }
      }
    }
    if (recording) {
      regions.push({ start, end: cut + n - 1 + window });
    }
  }

  // 5. narrow to the lowest/highest point and drop short stretches
  const islands = [];
  for (const region of regions) {
    let low = region.start;
    let high = region.end - 1;
    let lowValue = filtered[low % n];
    let highValue = filtered[high % n];
    for (let i = region.start; i < region.end; i++) {
      const value = filtered[i % n];
      if (value < lowValue) {
        low = i;
        lowValue = value;
      }
      if (value > highValue) {
        high = i;
        highValue = value;
      }
    }
    if (high > low && high - low >= 10) {
      const start = low % n;
      islands.push({
        start,
        end: start + (high + 1 - low),
        slope: (highValue - lowValue) / (high - low)
      });
    }
  }
  islands.sort((a, b) => a.start - b.start);
  return { filtered, islands };
}

function contextShares(letter) {
  const members = IUPAC[letter.toUpperCase()] || 'ACGT';
  const share = { A: 0, C: 0, G: 0, T: 0 };
  for (const base of members) share[base] += 1 / members.length;
  return share;
}

function contexts(sequence, start, k) {
  const order = 'ACGT';
  let combinations = [[0, 1.0]];
  for (let position = start; position < start + k - 1; position++) {
    const share = contextShares(sequence[position]);
    const expanded = [];
    for (const [index, weight] of combinations) {
      for (let digit = 0; digit < 4; digit++) {
        const base = order[digit];
        if (share[base] !== 0) expanded.push([index * 4 + digit, weight * share[base]]);
      }
    }
    combinations = expanded;
  }
  return combinations;
}

function kmerParams(sequence, k = 1, phases = 1) {
  const text = decode(sequence);
  const length = text.length;
  const bucket = 4 ** (k - 1);
  const out = new Array(phases * 3 * bucket).fill(0);
  for (let start = 0; start + k <= length; start++) {
    const phase = phases === 3 ? start % 3 : 0;
    const increments = steps(text[start + k - 1]);
    for (const [index, weight] of contexts(text, start, k)) {
      for (let component = 0; component < 3; component++) {
        out[phase * 3 * bucket + index * 3 + component] += weight * increments[component];
      }
    }
  }
  const divisor = phases === 1 ? length : Math.floor(length / 3);
  return out.map((value) => value / divisor);
}

module.exports = {
  IUPAC,
  PCC_CONST,
  STEPS,
  findIsland,
  kmerParams,
  series,
  steps
};
