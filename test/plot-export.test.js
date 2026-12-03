'use strict';

// Files exported from the Plotter retain the current coordinates and tracks.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const {
  curveCsvChunks,
  curveRows,
  fastaText,
  gff3Text,
  IMAGE_WATERMARK,
  imagePixelRatio,
  islandCsv,
  safeName
} = require('../web/plot-export');

describe('Plotter exports', () => {
  it('renders exported images at no less than three times CSS resolution', () => {
    assert.equal(imagePixelRatio(1), 3);
    assert.equal(imagePixelRatio(2), 3);
    assert.equal(imagePixelRatio(4), 4);
  });

  it('identifies the public resource in every exported image', () => {
    assert.equal(IMAGE_WATERMARK, 'ZCURVEDB · tubic.tju.edu.cn/zcurve');
  });

  it('writes the current rotated sequence as wrapped FASTA', () => {
    const record = {
      accession: 'NC_TEST.1',
      organism: 'Test bacterium',
      sequence: 'ACGT'.repeat(35)
    };
    const lines = fastaText(record, { rotatedToOrigin: 4 }).trim().split('\n');
    assert.equal(
      lines[0],
      '>NC_TEST.1 Test bacterium | rotated to pORI; original base 4 is base 1'
    );
    assert.equal(lines.slice(1).join(''), record.sequence);
    assert.ok(lines.slice(1).every((line) => line.length <= 60));
    assert.equal(
      fastaText(record, { rotatedToOrigin: 1000, rotationLabel: 'Custom' })
        .split('\n')[0],
      '>NC_TEST.1 Test bacterium | rotated to Custom; original base 1000 is base 1'
    );
  });

  it('writes rotated annotations as GFF3 in one-based coordinates', () => {
    const record = {
      accession: 'NC_TEST.1',
      sequence: 'A'.repeat(100),
      features: [
        {
          type: 'gene',
          strand: 1,
          label: 'crossing gene, alpha',
          segments: [[0, 12], [83, 100]]
        },
        { type: 'CDS', strand: -1, start: 18, end: 30, label: 'ordinary' }
      ]
    };
    const rows = gff3Text(record, { rotatedToOrigin: 23 }).trim().split('\n');
    assert.equal(rows[0], '##gff-version 3');
    assert.equal(rows[1], '##sequence-region NC_TEST.1 1 100');
    assert.match(rows[2], /original base 23 is base 1/);
    const body = rows.filter((row) => !row.startsWith('#'));
    assert.equal(body.length, 3);
    assert.deepEqual(body[0].split('\t').slice(0, 5), ['NC_TEST.1', 'ZCURVEDB', 'gene', '1', '12']);
    assert.deepEqual(body[1].split('\t').slice(3, 5), ['84', '100']);
    assert.equal(body[0].split('\t')[8], body[1].split('\t')[8]);
    assert.match(body[0].split('\t')[8], /Name=crossing%20gene%2C%20alpha/);
    assert.equal(body[2].split('\t')[6], '-');
  });

  it('exports full current trajectories with prime and flip recorded in the header', () => {
    const tracks = [
      {
        key: 1,
        component: 0,
        prime: false,
        flip: false,
        values: Float64Array.from([1, 2, 3])
      },
      {
        key: 2,
        component: 2,
        prime: true,
        flip: true,
        values: Float64Array.from([-4, -5, -6])
      }
    ];
    const rows = [...curveRows(tracks, ['RY Disparity', 'MK Disparity', 'WS Disparity'])];
    assert.deepEqual(rows, [
      'track_1_RY_Disparity_raw_unflipped,track_2_WS_Disparity_primed_flipped',
      '1,4',
      '2,5',
      '3,6'
    ]);
    const chunks = curveCsvChunks(tracks, ['RY Disparity', 'MK Disparity', 'WS Disparity'], 2);
    assert.equal(chunks.length, 2);
    assert.equal(chunks.join('').trim().split('\n').length, 4);
  });

  it('keeps integers exact and caps fractional trajectories at three decimals', () => {
    const tracks = [
      {
        key: 1,
        component: 0,
        prime: false,
        flip: false,
        values: Float64Array.from([1.23456789, 2, -0.0000004, -1.23456789])
      }
    ];
    assert.deepEqual(
      [...curveRows(tracks, ['RY Disparity'])],
      [
        'track_1_RY_Disparity_raw_unflipped',
        '1.235',
        '2',
        '0',
        '-1.235'
      ]
    );
  });

  it('exports every island and keeps the existing coordinate columns', () => {
    const result = islandCsv(
      [
        {
          key: 3,
          component: 2,
          island: {
            result: [
              { start: 10, end: 25, gc: 0.51, gcSkew: 0.1, atSkew: -0.1, slope: 0.003 }
            ]
          }
        }
      ],
      ['RY Disparity', 'MK Disparity', 'WS Disparity']
    );
    assert.equal(result.count, 1);
    assert.match(result.text, /^track,kind,component,start,end,length,gc_percent/);
    assert.match(result.text, /3,island,WS Disparity,10,25,15,51\.0000,0\.100000,-0\.100000,0\.003000/);
  });

  it('makes safe filenames from accessions', () => {
    assert.equal(safeName('NC 000913.3/test'), 'NC_000913.3_test');
  });
});
