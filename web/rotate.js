'use strict';

// Rotate a V-shaped record without changing its biological content. Coordinates
// are zero-based, half-open, and may run past the sequence length when a feature
// crosses the new origin.

(function (global) {
  function modulo(value, length) {
    return ((value % length) + length) % length;
  }

  // Split one rotated interval into concrete pieces inside [0, length].
  function splitInterval(from, to, length) {
    const pieces = [];
    let start = from;
    let end = to;
    while (end > length) {
      pieces.push([start, length]);
      end -= length;
      start = 0;
    }
    if (end > start) pieces.push([start, end]);
    return pieces;
  }

  function rotateFeature(feature, offset, length) {
    const source = Array.isArray(feature.segments) && feature.segments.length
      ? feature.segments
      : [[feature.start, feature.end]];
    const segments = [];
    let wraps = Boolean(feature.wraps);
    for (const [from, to] of source) {
      const start = Number(from);
      const end = Number(to);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const span = end - start;
      const shifted = modulo(start - offset, length);
      const pieces = splitInterval(shifted, shifted + span, length);
      if (pieces.length > 1) wraps = true;
      segments.push(...pieces);
    }
    if (!segments.length) return { ...feature };
    segments.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return {
      ...feature,
      start: segments[0][0],
      end: segments[segments.length - 1][1],
      segments,
      wraps
    };
  }

  function rotateRecord(record, offset) {
    if (!record || typeof record.sequence !== 'string' || !record.sequence.length) {
      throw new TypeError('a non-empty sequence is required');
    }
    if (!Number.isInteger(offset)) {
      throw new TypeError('the rotation offset must be an integer');
    }
    const length = record.sequence.length;
    const shift = modulo(offset, length);
    const sequence = record.sequence.slice(shift) + record.sequence.slice(0, shift);
    return {
      ...record,
      sequence,
      features: (record.features || []).map((feature) =>
        rotateFeature(feature, shift, length)
      ),
      origins: (record.origins || []).map((origin) => {
        const rotated = rotateFeature(origin, shift, length);
        if (Number.isInteger(origin.position)) {
          rotated.position = modulo(origin.position - shift, length);
        }
        return rotated;
      }),
      rotation: { offset: shift }
    };
  }

  function shiftPoints(points, offset, length) {
    if (!points || !Number.isInteger(points.pORI) || !Number.isInteger(points.pTER)) {
      throw new TypeError('pORI and pTER must be integer positions');
    }
    if (!Number.isInteger(offset) || !Number.isInteger(length) || length <= 0) {
      throw new TypeError('the rotation offset and sequence length must be integers');
    }
    const shift = modulo(offset, length);
    return {
      ...points,
      pORI: modulo(points.pORI - shift, length),
      pTER: modulo(points.pTER - shift, length)
    };
  }

  function rotationPoints(points, offset, length) {
    return { ...shiftPoints(points, offset, length), pORI: 0 };
  }

  // Display a base in the original coordinate frame while the curve remains
  // ordered from the rotation point. Coordinates are one-based for display.
  function originalCoordinate(index, length, offset = 0) {
    if (
      !Number.isInteger(index) ||
      !Number.isInteger(length) ||
      !Number.isInteger(offset) ||
      length <= 0
    ) {
      throw new TypeError('index, length and offset must be integers and length must be positive');
    }
    return modulo(offset + index, length) + 1;
  }

  // Split a half-open internal display interval where the original coordinate
  // wraps. Each returned segment is an inclusive original-coordinate range.
  function originalCoordinateSegments(start, end, length, offset = 0) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      !Number.isInteger(length) ||
      !Number.isInteger(offset) ||
      length <= 0
    ) {
      throw new TypeError('start, end, length and offset must be integers');
    }
    const from = Math.max(0, Math.min(length, start));
    const to = Math.max(0, Math.min(length, end));
    if (to <= from) return [];
    const shift = modulo(offset, length);
    const boundary = (length - shift) % length;
    const cuts = [from];
    if (boundary > from && boundary < to) cuts.push(boundary);
    cuts.push(to);
    const segments = [];
    for (let i = 1; i < cuts.length; i++) {
      const left = cuts[i - 1];
      const right = cuts[i];
      if (right <= left) continue;
      segments.push([
        originalCoordinate(left, length, shift),
        originalCoordinate(right - 1, length, shift)
      ]);
    }
    return segments;
  }

  function rotationTargetOffset({
    target = 'origin',
    points = null,
    customPosition = null,
    length = 0
  } = {}) {
    const kind = String(target || 'origin').toLowerCase();
    let position = null;
    if (kind === 'origin') {
      if (!points || !Number.isInteger(points.pORI)) {
        return { offset: null, error: 'Origin requires a confirmed V-shape' };
      }
      position = points.pORI;
    } else if (kind === 'terminus') {
      if (!points || !Number.isInteger(points.pTER)) {
        return { offset: null, error: 'Terminus requires a confirmed V-shape' };
      }
      position = points.pTER;
    } else if (kind === 'custom') {
      const oneBased = Number(customPosition);
      if (!Number.isInteger(oneBased) || oneBased < 1 || oneBased > length) {
        return {
          offset: null,
          error: length ? 'Enter a whole number from 1 to ' + length : 'Load a sequence first'
        };
      }
      position = oneBased - 1;
    } else {
      return { offset: null, error: 'Choose Origin, Terminus or Custom' };
    }
    if (!Number.isInteger(length) || length <= 0 || position < 0 || position >= length) {
      return { offset: null, error: 'The rotation base is outside the sequence' };
    }
    return { offset: position, error: '' };
  }

  // The same control alternates between moving the origin and restoring the
  // original orientation. Keeping this state machine pure makes the transition
  // testable without a browser.
  function rotationButtonState({
    hasRecord = false,
    offset = null,
    error = '',
    rotation = null
  } = {}) {
    if (rotation) {
      return {
        disabled: !rotation.originalRecord,
        label: 'Reset',
        title: rotation.originalRecord
          ? 'Restore the original sequence orientation and annotation coordinates'
          : 'The original orientation is unavailable'
      };
    }

    const hasOffset = Number.isInteger(offset);
    let title = 'Move the selected base to base 1 and recompute every annotation';
    if (!hasRecord) title = 'Load a sequence first';
    else if (!hasOffset) title = error || 'Choose a valid rotation base';
    else if (offset === 0) title = 'The sequence already starts at this base';
    return {
      disabled: !hasRecord || !hasOffset || offset === 0,
      label: 'Rotate',
      title
    };
  }

  const api = {
    rotateFeature,
    rotateRecord,
    rotationButtonState,
    originalCoordinate,
    originalCoordinateSegments,
    rotationPoints,
    shiftPoints,
    rotationTargetOffset
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ZCurveRotation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
