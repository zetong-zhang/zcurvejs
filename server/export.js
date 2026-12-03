'use strict';

// Getting the data out: a sequence as FASTA, an annotation as GFF3, a result
// set as CSV.
//
// A genome can be three billion bases, so nothing here builds that string: the
// FASTA writer decodes one chunk at a time and hands it to the response, and
// the packed bytes are read once. The GFF3 and CSV writers work on tables that
// are already bounded.

const fs = require('node:fs');
const { rotateFeature } = require('../web/rotate');

const CODES = 'ACGT';
const LINE = 60;
const CHUNK = 1 << 20; // bases decoded per write

function gapAt(gaps, position) {
  // gaps are sorted and disjoint; a binary search keeps the walk linear
  let low = 0;
  let high = gaps.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const [from, to] = gaps[mid];
    if (position < from) high = mid - 1;
    else if (position > to) low = mid + 1;
    else return true;
  }
  return false;
}

function packedBefore(gaps, position) {
  let packed = position;
  for (const [from, to] of gaps) {
    if (to < position) packed -= to - from + 1;
    else if (from < position) packed -= position - from;
  }
  return packed;
}

// The bases of [from, to) of one replicon, with a gap written as N.
function decodeRange(bytes, from, to, gaps, repliconStart) {
  const out = Buffer.alloc(to - from);
  let packed = packedBefore(gaps, repliconStart + from);
  if (gaps.length === 0) {
    for (let i = 0; i < out.length; i++) {
      out[i] = CODES.charCodeAt((bytes[packed >> 2] >> (6 - 2 * (packed & 3))) & 3);
      packed++;
    }
    return out;
  }
  for (let i = 0; i < out.length; i++) {
    const position = repliconStart + from + i;
    if (gapAt(gaps, position)) {
      out[i] = 0x4e;
      continue;
    }
    out[i] = CODES.charCodeAt((bytes[packed >> 2] >> (6 - 2 * (packed & 3))) & 3);
    packed++;
  }
  return out;
}

// FASTA for one stored genome: one record per replicon, wrapped at sixty bases.
function writeFasta(res, record, detail, packedPath, options = {}) {
  const bytes = fs.readFileSync(packedPath);
  const gaps = (detail && detail.gaps) || [];
  let replicons = (detail && detail.replicons) || [
    { name: record.accession, offset: 0, length: record.length, topology: '', molecule: '' }
  ];
  const perReplicon =
    options.rotations &&
    typeof options.rotations === 'object' &&
    !Array.isArray(options.rotations)
      ? options.rotations
      : null;
  const legacyRotated =
    Number.isInteger(options.rotation) && options.rotation % Math.max(1, record.length) !== 0;
  if (legacyRotated && !perReplicon) {
    const wanted = String(options.replicon || '');
    replicons = replicons.filter((replicon) => !wanted || replicon.name === wanted);
  }

  res.writeHead(200, {
    'content-type': 'text/plain; charset=utf-8',
    'content-disposition': 'attachment; filename="' + safeName(record.accession) + '.fasta"',
    'cache-control': 'no-store'
  });

  const organism = record.organism || record.accession;
  for (const replicon of replicons) {
    const rotation =
      perReplicon && Object.prototype.hasOwnProperty.call(perReplicon, replicon.name)
        ? perReplicon[replicon.name]
        : legacyRotated
          ? options.rotation
          : null;
    const shift = Number.isInteger(rotation)
      ? ((rotation % replicon.length) + replicon.length) % replicon.length
      : 0;
    const rotated = shift !== 0;
    const split = replicon.length - shift;
    const topology = replicon.topology ? ' ' + replicon.topology : '';
    res.write('>' + record.accession + ' ' + organism +
      ' | ' + (replicon.name || record.accession) + topology + ' ' + replicon.length + ' bp' +
      (rotated ? ' | rotated; original base ' + (shift + 1) + ' is base 1' : '') + '\n');
    for (let from = 0; from < replicon.length; from += CHUNK) {
      const to = Math.min(replicon.length, from + CHUNK);
      let bases;
      if (!rotated) {
        bases = decodeRange(bytes, from, to, gaps, replicon.offset);
      } else if (to <= split) {
        bases = decodeRange(bytes, from + shift, to + shift, gaps, replicon.offset);
      } else if (from >= split) {
        bases = decodeRange(bytes, from - split, to - split, gaps, replicon.offset);
      } else {
        bases = Buffer.concat([
          decodeRange(bytes, from + shift, replicon.length, gaps, replicon.offset),
          decodeRange(bytes, 0, to - split, gaps, replicon.offset)
        ]);
      }
      for (let at = 0; at < bases.length; at += LINE) {
        res.write(bases.subarray(at, Math.min(bases.length, at + LINE)).toString('latin1') + '\n');
      }
    }
  }
  res.end();
}

// GFF3 for one stored genome: one line per interval, so a frame spliced across
// two places keeps its identity through a shared ID.
function gff3Text(record, detail, features, options = {}) {
  const lines = ['##gff-version 3'];
  lines.push('# ' + (record.organism || record.accession) + ' (' + record.accession + ')');
  const replicons = (detail && detail.replicons) || [];
  const rotations =
    options.rotations &&
    typeof options.rotations === 'object' &&
    !Array.isArray(options.rotations)
      ? options.rotations
      : null;
  features = features || [];

  let counter = 0;
  for (const feature of features) {
    if (feature.key === 's') continue;
    const replicon = replicons[feature.replicon];
    if (!replicon) continue;
    if (options.replicon && replicon.name !== options.replicon) continue;
    counter++;
    const id = 'feature' + counter;
    const type = feature.key === 'c' ? 'CDS' : 'gene';
    const qualifiers = feature.qualifiers || {};
    const attributes = ['ID=' + id];
    if (qualifiers.locus_tag) attributes.push('locus_tag=' + clean(qualifiers.locus_tag));
    if (qualifiers.gene) attributes.push('gene=' + clean(qualifiers.gene));
    if (qualifiers.product) attributes.push('product=' + clean(qualifiers.product));
    let intervals = feature.intervals;
    const rotation =
      rotations && Object.prototype.hasOwnProperty.call(rotations, replicon.name)
        ? rotations[replicon.name]
        : options.rotation;
    if (Number.isInteger(rotation) && rotation !== 0) {
      const rotatedFeature = rotateFeature(
        {
          start: Math.min(...feature.intervals.map(([from]) => from - 1)),
          end: Math.max(...feature.intervals.map(([, to]) => to)),
          intervals: feature.intervals,
          segments: feature.intervals.map(([from, to]) => [from - 1, to]),
          strand: feature.strand
        },
        rotation,
        replicon.length
      );
      intervals = rotatedFeature.segments.map(([from, to]) => [from + 1, to]);
    }
    for (const [from, to] of intervals) {
      lines.push(
        [
          replicon.name || record.accession,
          'ZCURVEDB',
          type,
          from,
          to,
          '.',
          feature.strand >= 0 ? '+' : '-',
          '.',
          attributes.join(';')
        ].join('\t')
      );
    }
  }
  return lines.join('\n') + '\n';
}

// CSV of a result set: a header, then one row per record.
const COLUMNS = [
  'accession',
  'organism',
  'species',
  'group',
  'level',
  'length',
  'gc',
  'features',
  'replicons',
  'vShape',
  'vType',
  'typeStrain',
  'release'
];

function csvText(items) {
  const rows = [COLUMNS.join(',')];
  for (const item of items) {
    rows.push(
      COLUMNS.map((column) => {
        const value = item[column];
        if (value === undefined || value === null) return '';
        if (typeof value === 'boolean') return value ? 'true' : 'false';
        const text = String(value);
        return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
      }).join(',')
    );
  }
  return rows.join('\n') + '\n';
}

function clean(value) {
  return String(value).replace(/[\t\n;]/g, ' ');
}

function safeName(value) {
  return String(value).replace(/[^A-Za-z0-9._-]/g, '_');
}

module.exports = { writeFasta, gff3Text, csvText, decodeRange, COLUMNS };
