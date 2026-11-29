'use strict';

// Parsing the files a sequence arrives in: FASTA, GenBank flat files, or plain
// text.  The GenBank reader is deliberately small: it takes the header fields
// the page shows and the feature locations the feature track draws.

function parseAll(input) {
  const text = String(input);

  if (isGenBank(text)) {
    const record = parseGenBank(text);
    if (record) {
      return { records: [record], fasta: false, format: 'genbank' };
    }
  }

  const lines = text.split(/\r?\n/);
  const records = [];
  let current = null;

  for (const line of lines) {
    if (line.startsWith('>')) {
      if (current) {
        records.push(current);
      }
      current = { header: line.slice(1).trim(), sequence: '' };
      continue;
    }
    if (current) {
      current.sequence += line.replace(/\s+/g, '');
    }
  }
  if (current) {
    records.push(current);
  }

  if (records.length === 0) {
    const sequence = text.replace(/\s+/g, '');
    return {
      records: sequence ? [{ header: '', sequence }] : [],
      fasta: false,
      format: 'plain'
    };
  }
  return { records, fasta: true, format: 'fasta' };
}

// The first record, which is what a single-sequence tool wants.
function parse(input) {
  const { records, fasta, format } = parseAll(input);
  if (records.length === 0) {
    return { sequence: '', header: '', records: 0, fasta, format };
  }
  return {
    sequence: records[0].sequence,
    header: records[0].header,
    records: records.length,
    fasta,
    format
  };
}

function isGenBank(text) {
  return /^LOCUS\s/m.test(text) && /^ORIGIN\s*$/m.test(text + '\n');
}

// "LOCUS       NC_000913.3   4641652 bp    DNA     circular BCT ..."
function parseLocus(line) {
  const rest = line.slice(5).trim();
  const parts = rest.split(/\s+/);
  const name = parts[0] || '';
  const topology = /circular/i.test(rest) ? 'circular' : /linear/i.test(rest) ? 'linear' : '';
  const molecule = /(\bDNA\b|\bRNA\b)/i.exec(rest);
  return { name, topology, molecule: molecule ? molecule[1].toUpperCase() : '' };
}

function parseGenBank(text) {
  const lines = text.split(/\r?\n/);
  let locus = { name: '', topology: '', molecule: '' };
  let definition = '';
  let accession = '';
  let organism = '';
  let inDefinition = false;
  const features = [];
  let current = null;
  let inFeatures = false;
  let inOrigin = false;
  let sequence = '';

  for (const line of lines) {
    if (line.startsWith('LOCUS')) {
      locus = parseLocus(line);
      inDefinition = false;
      continue;
    }
    if (line.startsWith('DEFINITION')) {
      definition = line.slice(10).trim();
      inDefinition = true;
      continue;
    }
    if (inDefinition) {
      if (/^\S/.test(line)) {
        inDefinition = false;
      } else {
        definition += ' ' + line.trim();
        continue;
      }
    }
    if (line.startsWith('ACCESSION')) {
      accession = line.slice(9).trim().split(/\s+/)[0];
      continue;
    }
    if (line.startsWith('  ORGANISM')) {
      organism = line.slice(10).trim();
      continue;
    }
    if (line.startsWith('FEATURES')) {
      inFeatures = true;
      continue;
    }
    if (line.startsWith('ORIGIN')) {
      inFeatures = false;
      inOrigin = true;
      continue;
    }
    if (line.startsWith('//')) {
      break;
    }

    if (inOrigin) {
      sequence += line.replace(/[\s\d]/g, '');
      continue;
    }

    if (!inFeatures) {
      continue;
    }

    // a new feature: the key sits in columns 6..20, the location follows
    const keyed = /^ {5}([A-Za-z_][A-Za-z0-9_]*)\s+(\S.*)$/.exec(line);
    if (keyed) {
      if (current) {
        features.push(current);
      }
      current = { type: keyed[1], location: keyed[2].trim(), label: '' };
      continue;
    }
    if (!current) {
      continue;
    }
    const stripped = line.trim();
    if (stripped.startsWith('/')) {
      current.qualified = true;  // wrapped lines from here on are qualifier text
      const qualifier = /^\/([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(stripped);
      if (qualifier) {
        const name = qualifier[1];
        const value = qualifier[2].replace(/^"|"$/g, '');
        if (name === 'locus_tag' && !current.locusTag) current.locusTag = value;
        else if (name === 'gene' && !current.gene) current.gene = value;
        else if (name === 'product' && !current.product) current.product = value;
        if (!current.label && (name === 'gene' || name === 'locus_tag' || name === 'product')) {
          current.label = value;
        }
      }
      continue;
    }
    if (stripped && !current.qualified) {
      current.location += stripped;  // a wrapped location
    }
  }
  if (current) {
    features.push(current);
  }

  if (!sequence) {
    return null;
  }

  const length = sequence.length;
  return {
    header: [locus.name, definition].filter(Boolean).join(' ').trim(),
    sequence,
    accession: accession || locus.name,
    description: definition,
    organism,
    topology: locus.topology,
    molecule: locus.molecule,
    features: visibleFeatures(features, length)
  };
}

// Turning the raw feature table into the ranges the track draws.  A CDS that
// sits under a gene -- same locus tag, same gene name, or exactly the same span --
// is folded into that gene, so one arrow is drawn per gene instead of two on top
// of each other.
function visibleFeatures(features, length) {
  const parsed = [];

  for (const feature of features) {
    const location = parseLocation(feature.location);
    if (!location) continue;
    // A feature that runs off the end of a circular genome continues from
    // position 0; `end` therefore goes past the length, the same convention the
    // island finder uses.
    const end = location.wraps ? location.end + length : location.end;
    if (end <= location.start) continue;
    parsed.push({
      type: feature.type,
      start: location.start,
      end,
      strand: location.strand,
      label: feature.label,
      key: feature.locusTag || feature.gene || '',
      span: location.start + ':' + end
    });
  }

  const genes = parsed.filter((feature) => feature.type === 'gene');
  const cdss = parsed.filter((feature) => feature.type === 'CDS');
  const geneKeys = new Set(genes.map((gene) => gene.key).filter(Boolean));
  const geneSpans = new Set(genes.map((gene) => gene.span));
  const cdsKeys = new Set(cdss.map((cds) => cds.key).filter(Boolean));
  const cdsSpans = new Set(cdss.map((cds) => cds.span));

  return parsed
    .filter((feature) => {
      if (feature.type === 'source') return false;
      if (feature.type !== 'CDS') return true;
      if (feature.key && geneKeys.has(feature.key)) return false;
      return !geneSpans.has(feature.span);
    })
    .map((feature) => ({
      type: feature.type,
      start: feature.start,
      end: feature.end,
      strand: feature.strand,
      label: feature.label,
      coding:
        feature.type === 'CDS' ||
        (feature.type === 'gene' &&
          ((feature.key && cdsKeys.has(feature.key)) || cdsSpans.has(feature.span)))
    }))
    .slice(0, 20000);
}

// "complement(join(100..200,300..400))" -> { start: 99, end: 400, strand: -1 }
// "join(9000..12000,1..300)"             -> { start: 8999, end: 300, wraps: true }
// The last case is the GenBank spelling of a feature that crosses the origin of a
// circular genome: the segments run past the end and continue from the start.
function parseLocation(text) {
  const cleaned = String(text).replace(/\s+/g, '').replace(/[<>]/g, '');
  const strand = /complement/.test(cleaned) ? -1 : 1;

  const segments = [];
  const ranges = /(\d+)\.\.(\d+)/g;
  let match;
  while ((match = ranges.exec(cleaned)) !== null) {
    const from = Number(match[1]);
    const to = Number(match[2]);
    segments.push([Math.min(from, to) - 1, Math.max(from, to)]);
  }
  if (segments.length === 0) {
    // "5^6" or a bare position: a single base
    const single = /(\d+)/.exec(cleaned);
    if (!single) return null;
    const value = Number(single[1]);
    segments.push([value - 1, value]);
  }

  const start = segments[0][0];
  const end = segments[segments.length - 1][1];
  if (start < 0) return null;

  // a join whose last segment ends before its first one starts has wrapped
  const wraps = segments.length > 1 && end < start;
  if (wraps) {
    return end > 0 ? { start, end, strand, wraps: true } : null;
  }
  const stop = Math.max(...segments.map((segment) => segment[1]));
  if (!(stop > start)) return null;
  return { start, end: stop, strand, wraps: false };
}

function addBase(counts, byte) {
  let code = byte;
  if (code >= 97 && code <= 122) {
    code -= 32; // lowercase
  }
  switch (code) {
    case 65:
      counts.A++;
      break;
    case 67:
      counts.C++;
      break;
    case 71:
      counts.G++;
      break;
    case 84:
    case 85:
      counts.T++;
      break;
    case 78:
    case 45:
    case 46:
    case 126:
    case 42:
      counts.N++;
      break;
    default:
      counts.other++;
  }
}

function compositionFromCounts(counts) {
  const length = counts.A + counts.C + counts.G + counts.T + counts.N + counts.other;
  const gc = length ? (counts.G + counts.C) / length : 0;
  const gcSkew = counts.G + counts.C ? (counts.G - counts.C) / (counts.G + counts.C) : 0;
  const atSkew = counts.A + counts.T ? (counts.A - counts.T) / (counts.A + counts.T) : 0;
  return { length, counts, gc, gcSkew, atSkew };
}

// Composition over one or more disjoint byte ranges, counted the way the
// library reads it. The ranges let a circular interval cross the origin without
// duplicating its counts.
function compositionOfRanges(bytes, ranges) {
  const counts = { A: 0, C: 0, G: 0, T: 0, N: 0, other: 0 };
  for (const [from, to] of ranges) {
    const start = Math.max(0, Math.min(bytes.length, Number(from) || 0));
    const end = Math.max(start, Math.min(bytes.length, Number(to) || 0));
    for (let i = start; i < end; i++) {
      addBase(counts, bytes[i]);
    }
  }
  return compositionFromCounts(counts);
}

function composition(bytes) {
  return compositionOfRanges(bytes, [[0, bytes.length]]);
}

const zcurveFastaExports = {
  composition,
  compositionOfRanges,
  parse,
  parseAll,
  parseGenBank,
  parseLocation
};

// The same file runs in Node (the server) and in the page (the WebAssembly
// backend), so it exports both ways.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = zcurveFastaExports;
} else if (typeof window !== 'undefined') {
  window.ZCurveParse = zcurveFastaExports;
}
