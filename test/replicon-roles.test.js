'use strict';

// Chromosome roles come from the assembly sequence report, not from a size
// guess. These tests pin the distinction between completed chromosome
// molecules, plasmids and unplaced sequence.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const roles = require('../server/replicon-roles');

const REPLICONS = [
  { name: 'NC_100001', length: 3000000, topology: 'circular' },
  { name: 'NC_100002', length: 1200000, topology: 'circular' },
  { name: 'NC_100003', length: 250000, topology: 'circular' },
  { name: 'NZ_CONTIG', length: 50000, topology: 'linear' }
];

const REPORTS = [
  {
    refseq_accession: 'NC_100001.1',
    assigned_molecule_location_type: 'Chromosome',
    role: 'assembled-molecule'
  },
  {
    refseq_accession: 'NC_100002.1',
    assigned_molecule_location_type: 'Chromosome',
    role: 'assembled-molecule',
    sort_order: 2
  },
  {
    refseq_accession: 'NC_100003.1',
    assigned_molecule_location_type: 'Plasmid',
    role: 'assembled-molecule',
    sort_order: 3
  },
  {
    genbank_accession: 'NZ_CONTIG.1',
    assigned_molecule_location_type: 'Chromosome',
    role: 'unlocalized-scaffold'
  }
];

describe('replicon chromosome roles', () => {
  it('keeps primary and secondary chromosomes in report order', () => {
    const result = roles.selectChromosomes(REPLICONS, REPORTS);
    assert.deepEqual(
      result.chromosomes.map(({ name, role }) => ({ name, role })),
      [
        { name: 'NC_100001', role: 'primary' },
        { name: 'NC_100002', role: 'secondary' }
      ]
    );
  });

  it('excludes plasmids and unplaced sequence by report role, not size', () => {
    const result = roles.selectChromosomes(REPLICONS, REPORTS);
    assert.deepEqual(
      result.excluded.map(({ name, type, role }) => ({ name, type, role })),
      [
        { name: 'NC_100003', type: 'Plasmid', role: 'assembled-molecule' },
        { name: 'NZ_CONTIG', type: 'Chromosome', role: 'unlocalized-scaffold' }
      ]
    );
  });

  it('normalises accession versions before matching', () => {
    assert.equal(roles.normalize('NC_100001.12'), 'NC_100001');
    assert.equal(roles.normalize(' nc_100001 '), 'NC_100001');
  });

  it('recognises a dominant chromosome scaffold in a draft assembly', () => {
    const result = roles.selectChromosomes(
      [
        { name: 'NZ_CHROMOSOME', length: 1_623_765, topology: 'linear' },
        { name: 'NZ_FRAGMENT', length: 6_791, topology: 'linear' }
      ],
      [
        {
          refseq_accession: 'NZ_CHROMOSOME.1',
          assigned_molecule_location_type: 'Chromosome',
          role: 'unplaced-scaffold'
        },
        {
          refseq_accession: 'NZ_FRAGMENT.1',
          assigned_molecule_location_type: 'Chromosome',
          role: 'unplaced-scaffold'
        }
      ]
    );
    assert.deepEqual(
      result.chromosomes.map(({ name, role }) => ({ name, role })),
      [{ name: 'NZ_CHROMOSOME', role: 'primary' }]
    );
    assert.deepEqual(result.excluded.map((entry) => entry.name), ['NZ_FRAGMENT']);
  });

  it('does not call a fragmented chromosome a whole chromosome', () => {
    const result = roles.selectChromosomes(
      [
        { name: 'NZ_PART_A', length: 800_000, topology: 'linear' },
        { name: 'NZ_PART_B', length: 700_000, topology: 'linear' }
      ],
      [
        {
          refseq_accession: 'NZ_PART_A.1',
          assigned_molecule_location_type: 'Chromosome',
          role: 'unplaced-scaffold'
        },
        {
          refseq_accession: 'NZ_PART_B.1',
          assigned_molecule_location_type: 'Chromosome',
          role: 'unplaced-scaffold'
        }
      ]
    );
    assert.equal(result.chromosomes.length, 0);
  });
});
