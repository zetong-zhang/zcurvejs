'use strict';

// The GenBank reader: header fields, feature locations and the composition.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const {
  composition,
  compositionOfRanges,
  parseAll,
  parseLocation
} = require('../server/fasta');

const GENBANK = [
  'LOCUS       NC_TEST.1               60 bp    DNA     circular BCT 01-JAN-2026',
  'DEFINITION  Test genome, complete sequence.',
  'ACCESSION   NC_TEST',
  'VERSION     NC_TEST.1',
  'SOURCE      synthetic construct',
  '  ORGANISM  synthetic construct',
  '            other sequences; artificial sequences.',
  'FEATURES             Location/Qualifiers',
  '     source          1..60',
  '                     /organism="synthetic construct"',
  '     gene            10..40',
  '                     /gene="thrL"',
  '     CDS             complement(join(5..9,20..30))',
  '                     /locus_tag="b0001"',
  '                     /product="a protein"',
  '     tRNA            50..58',
  '                     /product="tRNA-Thr"',
  '     rep_origin      15..20',
  'ORIGIN',
  '        1 atgcgatcgt agctagctag ctagctagct agctagctag ctagctagct agctagctag',
  '//',
  ''
].join('\n');

describe('the format', () => {
  it('recognises GenBank', () => {
    assert.equal(parseAll(GENBANK).format, 'genbank');
  });

  it('recognises FASTA', () => {
    assert.equal(parseAll('>a\nACGT\n>b\nGGGG\n').format, 'fasta');
  });

  it('falls back to plain text', () => {
    assert.equal(parseAll('ACGTACGT').format, 'plain');
  });
});

describe('the header', () => {
  const record = parseAll(GENBANK).records[0];

  it('takes the accession, definition and organism', () => {
    assert.equal(record.accession, 'NC_TEST');
    assert.match(record.description, /Test genome/);
    assert.equal(record.organism, 'synthetic construct');
  });

  it('takes the topology and the molecule', () => {
    assert.equal(record.topology, 'circular');
    assert.equal(record.molecule, 'DNA');
  });

  it('reads the sequence from ORIGIN', () => {
    assert.equal(record.sequence.length, 60);
    assert.match(record.sequence, /^atgc/);
  });

  it('keeps a linear genome linear', () => {
    const linear = GENBANK.replace('circular BCT', 'linear    BCT');
    assert.equal(parseAll(linear).records[0].topology, 'linear');
  });
});

describe('the features', () => {
  const features = parseAll(GENBANK).records[0].features;

  it('drops the source feature', () => {
    assert.ok(!features.some((feature) => feature.type === 'source'));
  });

  it('turns 1-based inclusive locations into 0-based half-open ones', () => {
    const gene = features.find((feature) => feature.type === 'gene');
    assert.deepEqual(gene, {
      type: 'gene',
      start: 9,
      end: 40,
      strand: 1,
      label: 'thrL',
      coding: false
    });
  });

  it('keeps the strand of a complement', () => {
    const cds = features.find((feature) => feature.type === 'CDS');
    assert.equal(cds.strand, -1);
    // join(5..9, 20..30) complement: the bounding box is 4 .. 30
    assert.deepEqual([cds.start, cds.end], [4, 30]);
    assert.equal(cds.label, 'b0001', 'locus_tag is used when there is no gene');
  });

  it('falls back to the product as a label', () => {
    const trna = features.find((feature) => feature.type === 'tRNA');
    assert.equal(trna.label, 'tRNA-Thr');
  });

  it('keeps rep_origin annotations for the ORI marker', () => {
    const origin = features.find((feature) => feature.type === 'rep_origin');
    assert.deepEqual(origin, {
      type: 'rep_origin',
      start: 14,
      end: 20,
      strand: 1,
      label: '',
      coding: false
    });
  });
});

describe('a feature location on its own', () => {
  it('reads a simple range', () => {
    assert.deepEqual(parseLocation('1..10'), { start: 0, end: 10, strand: 1, wraps: false });
  });

  it('reads a complement', () => {
    assert.deepEqual(parseLocation('complement(5..9)'), {
      start: 4,
      end: 9,
      strand: -1,
      wraps: false
    });
  });

  it('takes the bounding box of a join', () => {
    assert.deepEqual(parseLocation('join(1..5,20..30)'), {
      start: 0,
      end: 30,
      strand: 1,
      wraps: false
    });
    assert.deepEqual(parseLocation('complement(join(1..5,20..30))'), {
      start: 0,
      end: 30,
      strand: -1,
      wraps: false
    });
  });

  it('ignores the partial markers', () => {
    assert.deepEqual(parseLocation('<1..>10'), { start: 0, end: 10, strand: 1, wraps: false });
    assert.deepEqual(parseLocation('complement(<1..>10)'), {
      start: 0,
      end: 10,
      strand: -1,
      wraps: false
    });
  });

  it('strips whitespace from a wrapped location', () => {
    assert.deepEqual(parseLocation('complement( join(1..5, 20..30) )'), {
      start: 0,
      end: 30,
      strand: -1,
      wraps: false
    });
  });

  it('rejects nonsense', () => {
    assert.equal(parseLocation('unknown'), null);
    assert.equal(parseLocation('0..5'), null, 'a 0-based start would be negative');
  });
});


describe('a feature that crosses the origin', () => {
  it('is a join whose last segment ends before the first one starts', () => {
    assert.deepEqual(parseLocation('join(9000..12000,1..300)'), {
      start: 8999,
      end: 300,
      strand: 1,
      wraps: true
    });
  });

  it('keeps its strand', () => {
    assert.deepEqual(parseLocation('complement(join(9000..12000,1..300))'), {
      start: 8999,
      end: 300,
      strand: -1,
      wraps: true
    });
  });

  it('is turned into an end past the sequence length', () => {
    const text = GENBANK.replace(
      '     tRNA            50..58',
      '     gene            join(51..60,1..4)\n                     /gene="wrap"'
    );
    const feature = parseAll(text)
      .records[0].features.find((entry) => entry.label === 'wrap');
    assert.ok(feature, 'the wrapped feature is kept');
    assert.equal(feature.start, 50);
    assert.equal(feature.end, 64, '60 + 4');
    assert.ok(feature.end > 60, 'it runs past the length');
  });

  it('does not trigger for an ordinary join', () => {
    assert.equal(parseLocation('join(1..5,20..30)').wraps, false);
  });
});


describe('a CDS and its gene', () => {
  const record = (features) =>
    [
      'LOCUS       TEST.1                    600 bp    DNA     circular BCT 01-JAN-2026',
      'DEFINITION  Parent test.',
      'ACCESSION   TEST',
      'FEATURES             Location/Qualifiers',
      ...features,
      'ORIGIN',
      '        1 ' + 'acgt'.repeat(15),
      '//',
      ''
    ].join('\n');

  const parse = (features) => parseAll(record(features)).records[0].features;

  it('draws the gene when the CDS hangs under it', () => {
    const features = parse([
      '     gene            100..300',
      '                     /locus_tag="b0001"',
      '     CDS             100..300',
      '                     /locus_tag="b0001"'
    ]);
    assert.deepEqual(features, [
      { type: 'gene', start: 99, end: 300, strand: 1, label: 'b0001', coding: true }
    ]);
  });

  it('matches on the span when the tags differ', () => {
    const features = parse([
      '     gene            100..300',
      '                     /gene="thrL"',
      '     CDS             100..300',
      '                     /locus_tag="b0001"'
    ]);
    assert.equal(features.length, 1);
    assert.equal(features[0].type, 'gene');
  });

  it('keeps a CDS that has no parent gene', () => {
    const features = parse([
      '     CDS             complement(400..500)',
      '                     /locus_tag="b0002"'
    ]);
    assert.deepEqual(features, [
      { type: 'CDS', start: 399, end: 500, strand: -1, label: 'b0002', coding: true }
    ]);
  });

  it('keeps both when the CDS sits somewhere else', () => {
    const features = parse([
      '     gene            100..200',
      '                     /gene="a"',
      '     CDS             300..400',
      '                     /gene="b"'
    ]);
    assert.equal(features.length, 2);
    assert.deepEqual(
      features.map((feature) => feature.type),
      ['gene', 'CDS']
    );
  });
});

describe('the composition', () => {
  it('counts the bases and the skews', () => {
    const result = composition(Buffer.from('AACCGGTT'));
    assert.equal(result.length, 8);
    assert.equal(result.counts.A, 2);
    assert.equal(result.gc, 0.5);
    assert.equal(result.gcSkew, 0);  // G and C are equal
    assert.equal(result.atSkew, 0);
  });

  it('gives GC skew a sign', () => {
    const result = composition(Buffer.from('GGGGCCAA'));
    assert.ok(Math.abs(result.gcSkew - 2 / 6) < 1e-12, String(result.gcSkew)); // (4-2)/6
    assert.ok(Math.abs(result.atSkew - 1) < 1e-12, String(result.atSkew));     // (2-0)/2
  });

  it('counts N, gaps and anything else apart', () => {
    const result = composition(Buffer.from('ACGTNN-.X'));
    assert.equal(result.counts.N, 4);
    assert.equal(result.counts.other, 1);
  });

  it('adds disjoint ranges without counting the gap between them', () => {
    const result = compositionOfRanges(Buffer.from('GGCCAATT'), [[0, 2], [6, 8]]);
    assert.equal(result.length, 4);
    assert.deepEqual(result.counts, { A: 0, C: 0, G: 2, T: 2, N: 0, other: 0 });
    assert.equal(result.gc, 0.5);
    assert.equal(result.gcSkew, 1);
    assert.equal(result.atSkew, -1);
  });
});
