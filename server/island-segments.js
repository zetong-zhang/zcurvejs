'use strict';

// Turn every GC Profile island boundary into one partition of the replicon.
// The resulting segments cover the complete molecule, including the stretches
// between islands, so the chart can show how GC content differs from one
// boundary-defined region to the next.

const { compositionOfRanges } = require('./fasta');

function wrapped(value, length) {
  return ((value % length) + length) % length;
}

function breakpointsFor(islands, length) {
  const points = new Set([0, length]);
  for (const island of islands || []) {
    const start = Number(island.start);
    const end = Number(island.end);
    if (Number.isFinite(start)) points.add(wrapped(start, length));
    if (Number.isFinite(end)) points.add(wrapped(end, length));
  }
  return [...points].sort((left, right) => left - right);
}

function gcSegments(sequence, islands) {
  const length = sequence.length;
  if (!length) return [];
  const points = breakpointsFor(islands, length);
  const segments = [];
  for (let index = 0; index + 1 < points.length; index++) {
    const start = points[index];
    const end = points[index + 1];
    if (end <= start) continue;
    const stats = compositionOfRanges(sequence, [[start, end]]);
    segments.push({
      start,
      end,
      length: end - start,
      gc: stats.gc
    });
  }
  return segments;
}

module.exports = { breakpointsFor, gcSegments };
