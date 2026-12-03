'use strict';

// Client-side files for the Plotter. These functions are kept independent of
// the DOM so the formats can be tested without a browser.

(function (global) {
  const LINE = 60;
  const MIN_IMAGE_SCALE = 3;
  const IMAGE_WATERMARK = 'ZCURVEDB · tubic.tju.edu.cn/zcurve';

  function imagePixelRatio(devicePixelRatio = 1) {
    const device = Number(devicePixelRatio);
    return Math.max(MIN_IMAGE_SCALE, Number.isFinite(device) && device > 0 ? device : 1);
  }

  function safeName(value) {
    return String(value || 'sequence').replace(/[^A-Za-z0-9._-]/g, '_');
  }

  function oneLine(value) {
    return String(value || '').replace(/[\r\n\t]+/g, ' ').trim();
  }

  function fastaText(record, options = {}) {
    if (!record || typeof record.sequence !== 'string' || !record.sequence.length) {
      throw new TypeError('a non-empty sequence is required');
    }
    const base = record.header || [record.accession, record.organism].filter(Boolean).join(' ');
    const rotationLabel = options.rotationLabel || 'pORI';
    const note = Number.isInteger(options.rotatedToOrigin)
      ? ' | rotated to ' + rotationLabel + '; original base ' +
        options.rotatedToOrigin + ' is base 1'
      : '';
    const lines = ['>' + oneLine(base || 'sequence') + note];
    for (let at = 0; at < record.sequence.length; at += LINE) {
      lines.push(record.sequence.slice(at, at + LINE));
    }
    return lines.join('\n') + '\n';
  }

  function gffAttribute(value) {
    return String(value).replace(/[%&,;= \t\r\n]/g, (character) => {
      return '%' + character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
    });
  }

  function gffType(value) {
    return oneLine(value || 'misc_feature').replace(/\s+/g, '_');
  }

  function gff3Text(record, options = {}) {
    if (!record || typeof record.sequence !== 'string' || !record.sequence.length) {
      throw new TypeError('a non-empty sequence is required');
    }
    const seqid = oneLine(record.accession || record.name || 'sequence').replace(/\s+/g, '_');
    const length = record.sequence.length;
    const lines = [
      '##gff-version 3',
      '##sequence-region ' + seqid + ' 1 ' + length
    ];
    if (Number.isInteger(options.rotatedToOrigin)) {
      const rotationLabel = options.rotationLabel || 'pORI';
      lines.push(
        '# Rotated to ' + rotationLabel + ': original base ' + options.rotatedToOrigin +
          ' is base 1; coordinates below are in the rotated sequence'
      );
    }

    const features = Array.isArray(record.features) ? record.features : [];
    features.forEach((feature, index) => {
      const segments = Array.isArray(feature.segments) && feature.segments.length
        ? feature.segments
        : [[feature.start, feature.end]];
      const attributes = ['ID=feature' + (index + 1)];
      if (feature.label) attributes.push('Name=' + gffAttribute(feature.label));
      const strand = Number(feature.strand) < 0 ? '-' : '+';
      for (const [from, to] of segments) {
        const start = Number(from);
        const end = Number(to);
        if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) continue;
        lines.push(
          [
            seqid,
            'ZCURVEDB',
            gffType(feature.type),
            Math.max(1, start + 1),
            Math.min(length, end),
            '.',
            strand,
            '.',
            attributes.join(';')
          ].join('\t')
        );
      }
    });
    return lines.join('\n') + '\n';
  }

  function curveColumnName(track, labels) {
    const label = String(labels[track.component] || 'curve').replace(/[^A-Za-z0-9]+/g, '_');
    return [
      'track_' + track.key,
      label,
      track.prime ? 'primed' : 'raw',
      track.flip ? 'flipped' : 'unflipped'
    ].join('_');
  }

  function curveNumber(value) {
    if (!Number.isFinite(value)) return '';
    if (Object.is(value, -0) || value === 0) return '0';
    if (Number.isInteger(value)) return String(value);
    const rounded = value
      .toFixed(3)
      .replace(/0+$/, '')
      .replace(/\.$/, '');
    return rounded === '-0' ? '0' : rounded;
  }

  function* curveRows(tracks, labels) {
    const active = (tracks || []).filter((track) => track.values && track.values.length);
    if (!active.length) throw new Error('there are no curve trajectories to export');
    yield active.map((track) => curveColumnName(track, labels)).join(',');
    const length = Math.max(...active.map((track) => track.values.length));
    for (let index = 0; index < length; index++) {
      const cells = [];
      for (const track of active) {
        const value = index < track.values.length ? track.values[index] : NaN;
        cells.push(curveNumber(track.flip ? -value : value));
      }
      yield cells.join(',');
    }
  }

  function* curveTextChunks(tracks, labels, rowsPerChunk = 10000) {
    let block = [];
    for (const row of curveRows(tracks, labels)) {
      block.push(row);
      if (block.length >= rowsPerChunk) {
        yield block.join('\n') + '\n';
        block = [];
      }
    }
    if (block.length) yield block.join('\n') + '\n';
  }

  function curveCsvChunks(tracks, labels, rowsPerChunk = 10000) {
    return [...curveTextChunks(tracks, labels, rowsPerChunk)];
  }

  function csvNumber(value, digits = 6) {
    return Number.isFinite(value) ? value.toFixed(digits) : '';
  }

  function islandCsv(tracks, labels) {
    const lines = ['track,kind,component,start,end,length,gc_percent,gc_skew,at_skew,slope'];
    let count = 0;
    for (const track of tracks || []) {
      for (const island of track.island.result) {
        lines.push(
          [
            track.key,
            'island',
            labels[track.component],
            island.start,
            island.end,
            island.end - island.start,
            csvNumber(island.gc * 100, 4),
            csvNumber(island.gcSkew),
            csvNumber(island.atSkew),
            csvNumber(island.slope)
          ].join(',')
        );
        count++;
      }
    }
    return { text: lines.join('\n') + '\n', count };
  }

  const api = {
    curveCsvChunks,
    curveRows,
    curveTextChunks,
    fastaText,
    gff3Text,
    imagePixelRatio,
    IMAGE_WATERMARK,
    islandCsv,
    MIN_IMAGE_SCALE,
    safeName
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ZCurvePlotExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
