'use strict';

// The query index over the local database: filters, sorting, paging.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { after, before, describe, it } = require('node:test');

const RECORDS = [
  {
    accession: 'GCF_000005845.2',
    organism: 'Escherichia coli str. K-12 substr. MG1655',
    species: 'Escherichia coli',
    kingdom: 'bacteria',
    length: 4641652,
    gc: 50.79,
    features: 8955,
    replicons: 1,
    level: 'complete',
    grade: 'A',
    typeStrain: false,
    release: '2013-09-26'
  },
  {
    accession: 'GCF_000009965.1',
    organism: 'Thermococcus kodakarensis KOD1',
    species: 'Thermococcus kodakarensis',
    kingdom: 'archaea',
    length: 2088737,
    gc: 52,
    features: 4666,
    replicons: 1,
    level: 'complete',
    grade: 'A',
    typeStrain: true,
    release: '2019-12-04'
  },
  {
    accession: 'GCF_000196515.1',
    organism: 'Nostoc azollae 0708',
    species: 'Trichormus azollae',
    kingdom: 'bacteria',
    length: 5486145,
    gc: 38.5,
    features: 5203,
    replicons: 3,
    level: 'scaffold',
    grade: 'B',
    typeStrain: false,
    release: '2010-06-01'
  },
  {
    accession: 'GCF_000919155.1',
    organism: 'Aalivirus A1',
    species: 'Aalivirus A1',
    kingdom: 'viruses',
    length: 43527,
    gc: 44.1,
    features: 42,
    replicons: 1,
    level: 'complete',
    grade: '',
    typeStrain: false,
    release: '2014-04-02'
  }
];

let root;
let database;

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcurve-db-'));
  fs.mkdirSync(path.join(root, 'genomes'));
  fs.writeFileSync(path.join(root, 'index.json.gz'), zlib.gzipSync(JSON.stringify(RECORDS)));
  fs.writeFileSync(
    path.join(root, 'lineage.json.gz'),
    zlib.gzipSync(JSON.stringify({
      'GCF_000005845.2': [
        'cellular organisms',
        'Bacteria',
        'Pseudomonadati',
        'Pseudomonadota',
        'Gammaproteobacteria',
        'Enterobacterales',
        'Enterobacteriaceae',
        'Escherichia',
        'Escherichia coli'
      ],
      'GCF_000196515.1': [
        'cellular organisms',
        'Bacteria',
        'Bacillati',
        'Cyanobacteriota/Melainabacteria group',
        'Cyanobacteriota',
        'Cyanophyceae',
        'Nostocales',
        'Nostocaceae',
        'Trichormus',
        'Trichormus azollae'
      ]
    }))
  );
  fs.writeFileSync(
    path.join(root, 'index.meta.json'),
    JSON.stringify({ built: '2026-01-01T00:00:00.000Z', genomes: RECORDS.length })
  );
  fs.writeFileSync(
    path.join(root, 'vshape.json.gz'),
    zlib.gzipSync(JSON.stringify({
      records: {
        'GCF_000005845.2': { applicable: true, vShape: true, vType: 'Full-V' },
        'GCF_000009965.1': { applicable: true, vShape: false, vType: 'Neither' },
        'GCF_000196515.1': { applicable: true, vShape: true, vType: 'CDS-V' }
      }
    }))
  );
  fs.writeFileSync(
    path.join(root, 'replicon-aliases.json.gz'),
    zlib.gzipSync(JSON.stringify({
      version: 1,
      records: {
        NC_000913: ['GCF_000005845.2'],
        NC_003272: ['GCF_000196515.1'],
        NC_003273: ['GCF_000196515.1']
      }
    }))
  );
  process.env.ZCURVE_DB = root;
  database = require('../server/database');
  database.reset();
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.ZCURVE_DB;
  database.reset();
});

describe('database status', () => {
  it('reports what the index holds', () => {
    const status = database.status();
    assert.equal(status.configured, true);
    assert.equal(status.genomes, 4);
    assert.equal(status.byKingdom.bacteria, 2);
    assert.equal(status.byKingdom.viruses, 1);
    assert.equal(status.typeStrains, 1);
    assert.equal(status.completeRecords, 3);
    assert.equal(status.annotatedRecords, 4);
    assert.equal(status.repliconCount, 6);
    assert.equal(status.totalLength, 4641652 + 2088737 + 5486145 + 43527);
    assert.deepEqual(status.vShape, {
      assessed: 3,
      yes: 2,
      no: 1,
      byType: {
        'Full-V': 1,
        'Neither': 1,
        'CDS-V': 1
      }
    });
  });

  it('says so when there is no index', () => {
    process.env.ZCURVE_DB = path.join(root, 'nope');
    database.reset();
    const status = database.status();
    assert.equal(status.configured, false);
    assert.match(status.note, /ZCURVE_DB/);
    assert.throws(() => database.search({}), /not configured/);
    process.env.ZCURVE_DB = root;
    database.reset();
  });
});

describe('database search', () => {
  it('matches an organism substring', () => {
    const result = database.search({ q: 'coli' });
    assert.equal(result.total, 1);
    assert.equal(result.items[0].accession, 'GCF_000005845.2');
  });

  it('matches any taxonomic group in the complete lineage', () => {
    const phylum = database.search({ q: 'cyanobacteriota' });
    assert.equal(phylum.total, 1);
    assert.equal(phylum.items[0].accession, 'GCF_000196515.1');

    const order = database.search({ q: 'nostocales' });
    assert.equal(order.total, 1);
    assert.equal(order.items[0].accession, 'GCF_000196515.1');

    const classRank = database.search({ q: 'gammaproteobacteria' });
    assert.equal(classRank.total, 1);
    assert.equal(classRank.items[0].accession, 'GCF_000005845.2');
  });

  it('matches an accession prefix', () => {
    const result = database.search({ q: 'gcf_000919' });
    assert.equal(result.total, 1);
    assert.equal(result.items[0].kingdom, 'viruses');
  });

  it('matches versioned and unversioned replicon accessions', () => {
    for (const query of ['NC_000913', 'NC_000913.3', 'nc_000913']) {
      const result = database.search({ q: query });
      assert.equal(result.total, 1);
      assert.equal(result.items[0].accession, 'GCF_000005845.2');
    }

    const shared = database.search({ q: 'NC_00327' });
    assert.equal(shared.total, 1);
    assert.equal(shared.items[0].accession, 'GCF_000196515.1');
  });

  it('filters by kingdom, level and grade', () => {
    assert.equal(database.search({ kingdom: 'bacteria' }).total, 2);
    assert.equal(database.search({ kingdom: 'archaea,bacteria' }).total, 3);
    assert.equal(database.search({ level: 'scaffold' }).total, 1);
    assert.equal(database.search({ grade: 'A' }).total, 2);
    assert.equal(database.search({ typeStrain: true }).total, 1);
  });

  it('filters by length', () => {
    assert.equal(database.search({ minLength: 5000000 }).total, 1);
    assert.equal(database.search({ maxLength: 100000 }).total, 1);
  });

  it('exposes and filters the stored V-shape result', () => {
    const yes = database.search({ vShape: 'yes' });
    assert.equal(yes.total, 2);
    assert.deepEqual(
      yes.items.map((item) => item.accession),
      ['GCF_000005845.2', 'GCF_000196515.1']
    );
    assert.equal(yes.items[0].vShape, true);
    assert.equal(yes.items[0].vType, 'Full-V');

    const no = database.search({ vShape: 'no' });
    assert.equal(no.total, 1);
    assert.equal(no.items[0].accession, 'GCF_000009965.1');
    assert.equal(no.items[0].vShape, false);

    const virus = database.search({ q: 'aalivirus' }).items[0];
    assert.equal(virus.vShapeApplicable, false);
    assert.equal(virus.vShape, null);
  });

  it('sorts and pages', () => {
    const byLength = database.search({ sort: 'length' });
    assert.deepEqual(
      byLength.items.map((item) => item.accession),
      ['GCF_000196515.1', 'GCF_000005845.2', 'GCF_000009965.1', 'GCF_000919155.1']
    );

    const byLengthAscending = database.search({ sort: 'length', dir: 'asc' });
    assert.deepEqual(
      byLengthAscending.items.map((item) => item.accession),
      ['GCF_000919155.1', 'GCF_000009965.1', 'GCF_000005845.2', 'GCF_000196515.1']
    );

    const bySpeciesDescending = database.search({ sort: 'species', dir: 'desc' });
    assert.deepEqual(
      bySpeciesDescending.items.map((item) => item.accession),
      ['GCF_000196515.1', 'GCF_000009965.1', 'GCF_000005845.2', 'GCF_000919155.1']
    );

    const bySpecies = database.search({ pageSize: 2, page: 2 });
    assert.equal(bySpecies.total, 4);
    assert.equal(bySpecies.items.length, 2);
    // species order: Aalivirus A1, Escherichia coli, Thermococcus, Trichormus
    assert.equal(bySpecies.items[0].species, 'Thermococcus kodakarensis');
    assert.equal(bySpecies.items[1].species, 'Trichormus azollae');
  });

  it('caps the page size', () => {
    const result = database.search({ pageSize: 10000 });
    assert.equal(result.pageSize, 500);
  });
});

describe('database lookup', () => {
  it('returns one record', () => {
    const record = database.get('GCF_000009965.1');
    assert.equal(record.organism, 'Thermococcus kodakarensis KOD1');
    assert.equal(record.grade, 'A');
  });

  it('attaches the complete lineage from the sidecar map', () => {
    const record = database.get('GCF_000005845.2');
    assert.deepEqual(record.lineage, [
      'cellular organisms',
      'Bacteria',
      'Pseudomonadati',
      'Pseudomonadota',
      'Gammaproteobacteria',
      'Enterobacterales',
      'Enterobacteriaceae',
      'Escherichia',
      'Escherichia coli'
    ]);
  });

  it('returns null for an unknown accession', () => {
    assert.equal(database.get('GCF_999999999.9'), null);
  });

  it('points at the sequence file', () => {
    assert.equal(
      database.sequencePath('GCF_000009965.1'),
      path.join(root, 'genomes', 'GCF_000009965.1.seq')
    );
  });
});
