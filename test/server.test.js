'use strict';

// The local server: every endpoint, the error paths, and the page it serves.

const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const { createServer, normalizeBase } = require('../server');
const { assetPath, renderIndex } = require('../server/static');

const SEQUENCE =
  '>demo record\n' +
  'AT'.repeat(1500) +
  '\n' +
  'GC'.repeat(1500) +
  '\n';

let server;
let base;

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = 'http://127.0.0.1:' + address.port;
});

after(async () => {
  // fetch keeps connections alive, and close() would wait for them for ever
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

async function open(text = SEQUENCE) {
  const response = await fetch(base + '/api/open', {
    method: 'POST',
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: text
  });
  return { status: response.status, body: await response.json() };
}

async function post(path, body) {
  const response = await fetch(base + '/api/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const isJson = (response.headers.get('content-type') || '').includes('json');
  const text = await response.text();
  return {
    status: response.status,
    body: isJson && text ? JSON.parse(text) : null,
    headers: response.headers
  };
}


describe('a sub path deployment', () => {
  it('serves the page, the assets and the api under the prefix', async () => {
    const server = createServer({ basePath: '/tools/zcurve' });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const root = 'http://127.0.0.1:' + server.address().port;

    try {
      const page = await fetch(root + '/tools/zcurve/');
      assert.equal(page.status, 200);
      assert.match(await page.text(), /<title>ZCURVEDB/);

      const assets = await fetch(root + '/tools/zcurve/style.css');
      assert.equal(assets.status, 200);

      const health = await fetch(root + '/tools/zcurve/api/health');
      assert.equal(health.status, 200);
      assert.equal((await health.json()).name, 'ZCURVEDB');

      const open = await fetch(root + '/tools/zcurve/api/open', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'ACGTACGT'
      });
      assert.equal(open.status, 200);
      assert.equal((await open.json()).length, 8);

      // nothing outside the prefix answers
      assert.equal((await fetch(root + '/')).status, 404);
      assert.equal((await fetch(root + '/api/health')).status, 404);
      assert.equal((await fetch(root + '/tools/other/')).status, 404);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('normalises whatever prefix it is given', () => {
    assert.equal(normalizeBase('/'), '');
    assert.equal(normalizeBase(''), '');
    assert.equal(normalizeBase('/tools/zcurve/'), '/tools/zcurve');
    assert.equal(normalizeBase('tools/zcurve'), '/tools/zcurve');
  });
});

describe('the page', () => {
  it('serves the analysis page at the root', async () => {
    const response = await fetch(base + '/');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, /<title>ZCURVEDB/);
    assert.match(html, /Z-curve genome database/);
    assert.match(html, /name="robots"\s+content="index,follow/);
    assert.match(html, /name="googlebot" content="index,follow"/);
    assert.match(html, /name="baiduspider" content="index,follow"/);
    assert.match(html, /name="yandexbot" content="index,follow"/);
    assert.match(
      html,
      /rel="canonical" href="https:\/\/tubic\.tju\.edu\.cn\/zcurve\/"/
    );
    assert.match(html, /property="og:type" content="website"/);
    assert.match(html, /type="application\/ld\+json"/);
    // the canvas is created per track, so the page only has the container
    assert.match(html, /id="tracks"/);
    assert.match(html, /id="add-track"/);
    assert.match(html, /id="clean"/);
    assert.match(html, /id="example"/);
    assert.match(html, /id="rotate-ori"[^>]*disabled/);
    assert.match(html, /id="download-kind"/);
    assert.match(html, /id="rotate-target"/);
    assert.match(html, /id="rotate-position"/);
    assert.match(html, /value="curves"/);
    assert.match(html, /id="download-rotated-sequence"[^>]*disabled/);
    assert.match(html, /id="download-rotated-annotations"[^>]*disabled/);
    assert.ok(
      html.indexOf('id="reset-zoom"') < html.indexOf('id="rotate-ori"') &&
      html.indexOf('id="rotate-ori"') < html.indexOf('id="save-figure"'),
      'rotation controls sit in the Tracks action group'
    );
    assert.match(html, /id="plot-vtype"/, 'the Plotter reports a V-shape');
    assert.doesNotMatch(html, /id="plot-vtype-run"/, 'the V-shape needs no separate control');
    assert.match(html, /class="legend-help"/, 'the Plotter explains legend toggling');
    assert.doesNotMatch(html, /id="parameter-panel"/, 'the numeric parameter panel is gone');
    // the landing page exists and is the one the page opens on
    assert.match(html, /id="view-home"/);
    assert.match(html, /class="home-welcome"/);
    assert.match(html, /id="view-plotter" data-view="plotter" hidden/);
    // home has no menu entry of its own: the mark and the name both lead there
    assert.doesNotMatch(html, /menu-item[^>]*data-view="home"/);
    assert.match(html, /<h2><a href="#home">ZCURVEDB<\/a><\/h2>/);
    assert.match(html, /class="logo" href="#home"/);
    // the documentation is served by this page, not linked to a repository
    assert.doesNotMatch(html, /github\.com\/zetong-zhang\/zcurvejs#readme/);
    assert.match(html, /class="menu-item" href="#docs" data-view="docs"/);
    assert.match(html, /id="view-docs" data-view="docs"/);
    assert.match(html, /class="docs-page" id="docs-page" tabindex="-1"/);

    // the ways out of the page
    for (const id of [
      'save-figure',
      'save-results',
      'plot3d-save',
      'plot3d-tooltip',
      'plot3d-smooth',
      'plot3d-sigma',
      'database-plot-actions-template',
      'db-list-csv',
    ]) {
      assert.match(html, new RegExp('id="' + id + '"'), id + ' is on the page');
    }
    assert.match(html, /data-component="5"[^>]*>.*CDS Skew/s);
    assert.match(html, /data-component="6"[^>]*>.*CpG Profile/s);
    assert.match(html, /id="plot3d-smooth"\s+checked/, '3D Gaussian smoothing is on by default');
    assert.match(html, /class="db-provenance"/);
    assert.match(html, /How to cite/);
    assert.doesNotMatch(html, /id="db-shape-note"/, 'the old footer explanation is removed');
    assert.match(html, /name="db-landing-vshape"/, 'the all-record list filters by V-shape');
    assert.match(html, /name="database-vshape"/, 'the group list filters by V-shape');
    assert.equal(
      (html.match(/<th>V-shape<\/th>/g) || []).length,
      2,
      'both database tables show the V-shape column'
    );
    assert.match(html, /id="database-cpg-canvas"/);
    assert.match(html, /id="db-cpg-islands-pager"/);
    assert.equal(
      (html.match(/class="db-islands-toggle"/g) || []).length,
      2,
      'both island panels have expand controls'
    );
    assert.match(html, /id="db-islands-body" hidden/);
    assert.match(html, /id="db-cpg-islands-body" hidden/);
    assert.match(html, /id="genome-stats"/, 'the plotter has a compact statistics strip');
    assert.match(html, /id="genome-composition"/, 'the plotter shows base composition');
    assert.match(html, /id="db-islands-pager"/, 'the island table has its own pager');
    assert.match(html, /id="db-islands-filters"/);
    assert.match(html, /id="db-islands-kind-filter"/);
    assert.match(html, /id="db-islands-gc-min"/);
    assert.match(html, /id="db-islands-gc-max"/);
    assert.match(html, /id="db-islands-filter-reset"/);
    assert.match(html, /<th class="num">GC content<\/th>/);
    assert.match(html, /data-component="7"[^>]*>.*Segment GC content/s);
    assert.match(html, /data-marker="origin"[^>]*>.*Replication origins/s);
    assert.match(html, /data-marker="turns"[^>]*>.*pORI \/ pTER/s);
    assert.match(html, /data-island-band="AT-rich"[^>]*>.*AT-rich/s);
    assert.match(html, /data-island-band="GC-rich"[^>]*>.*GC-rich/s);
    assert.match(html, /data-island-band="CpG-rich"[^>]*>.*CpG-rich/s);
    assert.match(html, /class="db-cpg-segment-legend"[^>]*hidden/);
    for (const figure of [0, 1, 2]) {
      assert.match(html, new RegExp('data-plot-actions="' + figure + '"'));
    }
    assert.match(html, /class="database-replicon"/);
    assert.match(html, /class="database-rotate-target"/);
    assert.match(html, /class="database-rotate-position"/);
    assert.match(html, /class="button button-ghost database-rotate" disabled/);
    assert.match(
      html,
      /id="db-islands-table"[^>]*hidden/,
      'the island table header starts hidden until islands are available'
    );
    for (const heading of ['Level', 'Sequences', 'Type strain', 'Released']) {
      assert.match(html, new RegExp('<th[^>]*>' + heading + '</th>'), heading + ' is in the entry tables');
    }
    for (const id of [
      'db-stat-type-strains',
      'db-stat-complete',
      'db-stat-annotated',
      'db-stat-origins',
      'db-stat-vshape'
    ]) {
      assert.match(html, new RegExp('id="' + id + '"'), id + ' is on the database landing page');
    }
    assert.match(html, /<label>Database entries<\/label>/);
    assert.match(html, /<label>Total sequence length<\/label>/);
    assert.match(html, /<label>Stored features<\/label>/);
    assert.match(html, /<span>Complete-level entries<\/span>/);
    assert.match(html, /<span>Annotated entries<\/span>/);
    assert.match(html, /<span>Replication origin records<\/span>/);
    assert.doesNotMatch(html, /<span>DoriC oriC candidates<\/span>/);
    assert.match(html, /<span>V-shaped entries<\/span>/);
    assert.match(html, /id="db-other-cards"/, 'viral, plasmid and organelle records share one catalogue');
    assert.match(html, /<th>Host sequence<\/th>/, 'each island names its host sequence');
    assert.match(html, /class="db-legend-toggle"/, 'database legends toggle their curves');
    // the three references, with the volume, the pages and the DOI the
    // publishers deposited
    for (const doi of [
      '10.1093/bioinformatics/btg041',
      '10.1080/07391102.1994.10508031',
      '10.1093/nar/19.22.6313'
    ]) {
      assert.match(html, new RegExp('https://doi.org/' + doi.replace(/[/.]/g, '\\$&')));
    }
    assert.doesNotMatch(html, /The Z curve database\./, 'the database paper keeps its subtitle');

    // the page stamps its assets with a build hash, so the query is optional
    assert.match(html, /<script src="backend\.js(\?v=[^"]*)?"><\/script>/);
    assert.match(html, /<script src="cds-skew\.js(\?v=[^"]*)?"><\/script>/);
    assert.match(html, /<script src="cpg-profile\.js(\?v=[^"]*)?"><\/script>/);
    assert.match(html, /<script src="vshape\.js(\?v=[^"]*)?"><\/script>/);
    assert.match(html, /<script src="rotate\.js(\?v=[^"]*)?"><\/script>/);
    assert.match(html, /<script src="plot-export\.js(\?v=[^"]*)?"><\/script>/);
    assert.match(html, /<script src="plot3d-smooth\.js(\?v=[^"]*)?"><\/script>/);
    assert.match(html, /core\/fasta\.js\?v=[a-z0-9]+-[a-z0-9]+/);
    assert.doesNotMatch(html, /core\/fasta\.js\?v=0"/, 'shared scripts get a real cache stamp');
    assert.doesNotMatch(html, /composition-of-ranges/, 'fallback stamps are replaced by file stamps');
    // every local URL is relative, so the page works under any prefix
    assert.doesNotMatch(html, /(?:src|href)="\/(?!\/)[^"]*"/);
    assert.doesNotMatch(html, /example-genbank/, 'only one example button');
    assert.match(html, /id="encoder-clean"/);
    assert.match(html, /web\/slider|slider\.js/);
    assert.match(html, /zcurvejs/);
  });

  it('stamps shared scripts from the files the server actually sends', () => {
    const webRoot = path.join(__dirname, '..', 'web');
    assert.match(
      assetPath(webRoot, 'core/fasta.js'),
      /server[/\\]fasta\.js$/
    );
    const html = renderIndex(
      '<head></head><script src="core/fasta.js"></script>',
      webRoot
    );
    assert.match(html, /core\/fasta\.js\?v=(?!0")[a-z0-9]+-[a-z0-9]+/);
    const fallback = renderIndex(
      '<head></head><script src="core/fasta.js?v=composition-of-ranges"></script>',
      webRoot
    );
    assert.doesNotMatch(fallback, /composition-of-ranges/);
    assert.match(fallback, /core\/fasta\.js\?v=[a-z0-9]+-[a-z0-9]+/);
  });

  it('serves the stylesheet and the script with the right types', async () => {
    const css = await fetch(base + '/style.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
    assert.match(await css.text(), /\.download-control option:disabled\s*\{[^}]*color:\s*#adb5bd/);
    const js = await fetch(base + '/app.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
  });

  it('serves crawler metadata for the homepage', async () => {
    const robots = await fetch(base + '/robots.txt');
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type'), /text\/plain/);
    const robotsText = await robots.text();
    assert.match(robotsText, /Allow: \/zcurve\//);
    assert.match(
      robotsText,
      /Sitemap: https:\/\/tubic\.tju\.edu\.cn\/zcurve\/sitemap\.xml/
    );

    const sitemap = await fetch(base + '/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type'), /application\/xml/);
    const sitemapText = await sitemap.text();
    assert.match(
      sitemapText,
      /<loc>https:\/\/tubic\.tju\.edu\.cn\/zcurve\/<\/loc>/
    );
  });

  it('does not serve files outside the web directory', async () => {
    for (const path of ['/../package.json', '/%2e%2e/package.json', '/nope.js']) {
      const response = await fetch(base + path);
      assert.ok(response.status === 403 || response.status === 404, path + ' -> ' + response.status);
    }
  });
});

describe('health', () => {
  it('reports the version and the components', async () => {
    const response = await fetch(base + '/api/health');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.match(body.version, /^\d+\.\d+\.\d+$/);
    assert.deepEqual(
      body.components.map((entry) => entry.name),
      ['x', 'y', 'z', 'AT', 'GC']
    );
  });

  it('rejects the wrong method', async () => {
    assert.equal((await fetch(base + '/api/health', { method: 'POST' })).status, 405);
  });
});

describe('opening a sequence', () => {
  it('reads a FASTA record and reports the composition', async () => {
    const { status, body } = await open();
    assert.equal(status, 200);
    assert.equal(body.length, 6000);
    assert.equal(body.header, 'demo record');
    assert.equal(body.fasta, true);
    assert.equal(body.records, 1);
    assert.equal(body.counts.A + body.counts.C + body.counts.G + body.counts.T, 6000);
    assert.ok(Math.abs(body.gc - 0.5) < 1e-12);
    assert.equal(typeof body.id, 'string');
  });

  it('accepts plain text without a header', async () => {
    const { body } = await open('ACGTACGTAC');
    assert.equal(body.length, 10);
    assert.equal(body.fasta, false);
    assert.equal(body.header, '');
  });

  it('counts ambiguous and unknown characters separately', async () => {
    const { body } = await open('ACGTNNXX-');
    assert.equal(body.counts.N, 3);   // the two N and the gap
    assert.equal(body.counts.other, 2); // the two X
  });

  it('rejects an empty sequence', async () => {
    const { status, body } = await open('   \n ');
    assert.equal(status, 400);
    assert.match(body.error, /empty/);
  });
});


describe('a GenBank upload', () => {
  const GENBANK = [
    'LOCUS       NC_TEST.1               60 bp    DNA     circular BCT 01-JAN-2026',
    'DEFINITION  Test genome, complete sequence.',
    'ACCESSION   NC_TEST',
    '  ORGANISM  synthetic construct',
    'FEATURES             Location/Qualifiers',
    '     source          1..60',
    '                     /organism="synthetic construct"',
    '     gene            10..40',
    '                     /gene="thrL"',
    '     CDS             complement(20..30)',
    '                     /locus_tag="b0001"',
    'ORIGIN',
    '        1 atgcgatcgt agctagctag ctagctagct agctagctag ctagctagct agctagctag',
    '//',
    ''
  ].join('\n');

  it('reports the header and the features', async () => {
    const { status, body } = await open(GENBANK);
    assert.equal(status, 200);
    assert.equal(body.format, 'genbank');
    assert.equal(body.accession, 'NC_TEST');
    assert.equal(body.topology, 'circular');
    assert.equal(body.molecule, 'DNA');
    assert.equal(body.organism, 'synthetic construct');
    assert.equal(body.features.length, 2, JSON.stringify(body.features));
    assert.deepEqual(body.features[0], {
      type: 'gene',
      start: 9,
      end: 40,
      strand: 1,
      label: 'thrL',
      coding: false
    });
    assert.equal(body.features[1].strand, -1);
    assert.equal(body.features[1].coding, true);
  });

  it('computes the skews', async () => {
    const { body } = await open(GENBANK);
    assert.ok(Number.isFinite(body.gcSkew));
    assert.ok(Number.isFinite(body.atSkew));
    assert.ok(Math.abs(body.gcSkew) <= 1 && Math.abs(body.atSkew) <= 1);
  });

  it('still plots the curve', async () => {
    const { body: meta } = await open(GENBANK);
    const response = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, component: 0 })
    });
    assert.equal(response.status, 200);
    assert.equal(Number(response.headers.get('x-series-length')), 60);
  });
});



describe('the server-rendered plot', () => {
  const SEQ = 'ACGT'.repeat(25000);  // 100,000 bases

  it('returns one min/max pair per requested column', async () => {
    const { body: meta } = await open(SEQ);
    const { status, body } = await post('plot', {
      id: meta.id,
      component: 2,
      width: 8
    });
    assert.equal(status, 200);
    assert.equal(body.length, 100000);
    assert.equal(body.columns, 8);
    assert.equal(body.min.length, 8);
    assert.equal(body.max.length, 8);
    assert.equal(body.sample.length, 8);
    assert.ok(body.min.every((value) => value <= 0));
    assert.ok(body.max.every((value) => value >= 0));
  });

  it('matches the decimation the browser does', async () => {
    const { body: meta } = await open(SEQ);
    const curve = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, component: 2 })
    });
    const values = new Float64Array(await curve.arrayBuffer());

    const { body } = await post('plot', { id: meta.id, component: 2, width: 8 });
    const span = body.end - body.start;
    for (let column = 0; column < body.columns; column++) {
      const from = body.start + Math.floor((span * column) / body.columns);
      const to = Math.max(from + 1, body.start + Math.floor((span * (column + 1)) / body.columns));
      let low = Infinity;
      let high = -Infinity;
      for (let i = from; i < to; i++) {
        if (values[i] < low) low = values[i];
        if (values[i] > high) high = values[i];
      }
      assert.ok(Math.abs(body.min[column] - low) < 0.001, 'min ' + column);
      assert.ok(Math.abs(body.max[column] - high) < 0.001, 'max ' + column);
    }
  });

  it('honours a zoomed span', async () => {
    const { body: meta } = await open(SEQ);
    const { body } = await post('plot', { id: meta.id, component: 0, start: 1000, end: 2000, width: 100 });
    assert.equal(body.start, 1000);
    assert.equal(body.end, 2000);
    assert.equal(body.columns, 100);
    assert.equal(body.min.length, 100);
  });

  it('clamps a span that makes no sense', async () => {
    const { body: meta } = await open(SEQ);
    const { body } = await post('plot', { id: meta.id, component: 0, start: -50, end: 999999, width: 10000 });
    assert.equal(body.start, 0);
    assert.equal(body.end, 100000);
    assert.ok(body.columns <= 4000, String(body.columns));
  });

  it('costs a fraction of the series', async () => {
    const { body: meta } = await open(SEQ);
    const { body } = await post('plot', { id: meta.id, component: 0, width: 1000 });
    const plotBytes = JSON.stringify(body).length;

    const curve = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, component: 0 })
    });
    const seriesBytes = (await curve.arrayBuffer()).byteLength;

    assert.ok(plotBytes < seriesBytes / 20, plotBytes + ' vs ' + seriesBytes);
  });
});

describe('the shared scripts', () => {
  it('serves the parser the browser backend reuses', async () => {
    const response = await fetch(base + '/core/fasta.js');
    assert.equal(response.status, 200);
    assert.match(await response.text(), /window\.ZCurveParse/);
  });

  it('serves the module and its wasm with the right types', async () => {
    const glue = await fetch(base + '/wasm/zcurve.js');
    assert.equal(glue.status, 200);
    assert.match(glue.headers.get('content-type'), /javascript/);

    const wasm = await fetch(base + '/wasm/zcurve.wasm');
    assert.equal(wasm.status, 200);
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
  });

  it('refuses anything else under /core/', async () => {
    assert.equal((await fetch(base + '/core/index.js')).status, 404);
    assert.equal((await fetch(base + '/core/../server/api.js')).status, 404);
  });
});

describe('the bundled example', () => {
  it('serves the reference genome', async () => {
    const response = await fetch(base + '/examples/GCF_000410535.2.gb');
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.match(text, /^LOCUS {7}NC_021490/);
    assert.match(text, /Treponema pallidum subsp\. pallidum str\. Nichols/);
    assert.match(text, /Assembly: GCF_000410535\.2/);
    assert.match(text, /^ORIGIN\s*$/m);
    assert.ok(text.length > 3_000_000, 'the whole record is there');
  });

  it('parses into a usable genome', async () => {
    const response = await fetch(base + '/examples/GCF_000410535.2.gb');
    const { body } = await open(await response.text());
    assert.equal(body.format, 'genbank');
    assert.equal(body.accession, 'NC_021490');
    assert.equal(body.length, 1139633);
    assert.equal(body.topology, 'circular');
    assert.equal(body.molecule, 'DNA');
    assert.match(body.organism, /Treponema pallidum/);
    assert.equal(body.features.length, 1095);
    assert.ok(!body.features.some((feature) => feature.type === 'CDS'));
    assert.ok(body.features.some((feature) => feature.coding), 'CDS identity survives the gene fold');
    assert.ok(body.features.every((feature) => feature.end <= body.length));
  });
});

describe('the curve', () => {
  it('returns the series as raw float64', async () => {
    const { body: meta } = await open();
    const response = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, component: 2 })
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.equal(Number(response.headers.get('x-series-length')), 6000);
    const values = new Float64Array(await response.arrayBuffer());
    assert.equal(values.length, 6000);
    // AT block then GC block: z rises to 3000 and falls back to 0
    assert.equal(values[0], 1);
    assert.equal(values[2999], 3000);
    assert.equal(values[5999], 0);
    assert.equal(Number(response.headers.get('x-series-end')), 0);
    assert.equal(Number(response.headers.get('x-series-max')), 3000);
  });

  it('honours prime', async () => {
    const { body: meta } = await open();
    const response = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, component: 2, prime: true })
    });
    const values = new Float64Array(await response.arrayBuffer());
    assert.equal(response.headers.get('x-series-prime'), 'true');
    // the detrend line starts at the first value, so the first point keeps it
    assert.ok(Math.abs(values[0] - 1) < 1e-9, String(values[0]));
  });

  it('serves the cumulative CpG profile as component six', async () => {
    const { body: meta } = await open('CGCGAAAA');
    const response = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, component: 6, prime: false })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(
      Array.from(new Float64Array(await response.arrayBuffer())),
      [1, 0, 1, 0, -1, -2, -3, -4]
    );
  });

  it('rejects a component out of range', async () => {
    const { body: meta } = await open();
    const { status, body } = await post('zcurve', { id: meta.id, component: 9 });
    assert.equal(status, 400);
    assert.match(body.error, /component/);
  });

  it('rejects an unknown sequence id', async () => {
    const { status, body } = await post('zcurve', { id: 'nope', component: 0 });
    assert.equal(status, 410);
    assert.match(body.error, /no longer in memory/);
  });

  it('rejects a body that is not JSON', async () => {
    const response = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json'
    });
    assert.equal(response.status, 400);
  });
});

describe('a record already parsed by the browser', () => {
  it('keeps its annotation table when the session is reopened', async () => {
    const record = {
      header: 'NC_TEST.2 rotated record',
      accession: 'NC_TEST.2',
      organism: 'synthetic construct',
      topology: 'circular',
      molecule: 'DNA',
      format: 'genbank',
      sequence: 'AACCGGTTAACCGGTT',
      features: [
        {
          type: 'gene',
          start: 2,
          end: 9,
          strand: -1,
          label: 'rotated gene',
          wraps: true,
          segments: [[2, 9]]
        },
        {
          type: 'rep_origin',
          start: 4,
          end: 8,
          strand: 1,
          label: 'rep_origin',
          segments: [[4, 8]]
        }
      ]
    };
    const { status, body } = await post('open-record', { record });
    assert.equal(status, 200);
    assert.equal(body.topology, 'circular');
    assert.equal(body.features.length, 2);
    assert.equal(body.features[0].label, 'rotated gene');
    assert.equal(body.features[0].wraps, true);
    assert.deepEqual(body.features[0].segments, [[2, 9]]);
    assert.equal(body.features[1].type, 'rep_origin');
    assert.deepEqual(body.features[1].segments, [[4, 8]]);
  });

  it('serves CDS Skew as the sixth Plotter component', async () => {
    const length = 10000;
    const features = Array.from({ length: 100 }, (_, index) => ({
      type: 'CDS',
      start: index * 100,
      end: index * 100 + 80,
      strand: index < 50 ? -1 : 1,
      segments: [[index * 100, index * 100 + 80]]
    }));
    const { body: meta } = await post('open-record', {
      record: {
        header: 'CDS Skew test',
        topology: 'circular',
        sequence: 'ACGT'.repeat(length / 4),
        features
      }
    });
    const response = await fetch(base + '/api/zcurve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: meta.id, component: 5, prime: false })
    });
    assert.equal(response.status, 200);
    assert.equal(Number(response.headers.get('x-series-length')), length);
    const values = new Float64Array(await response.arrayBuffer());
    assert.equal(values.length, length);
    assert.equal(values[0], 0);
    assert.equal(values[length - 1], 0);
    assert.ok(values[4000] < 0);
  });

  it('says when CDS Skew has no annotations to read', async () => {
    const { body: meta } = await open();
    const { status, body } = await post('zcurve', {
      id: meta.id,
      component: 5,
      prime: false
    });
    assert.equal(status, 422);
    assert.match(body.error, /at least 100 CDS records/);
  });

  it('refuses CDS Skew when fewer than 100 CDS records are available', async () => {
    const length = 10000;
    const features = Array.from({ length: 99 }, (_, index) => ({
      type: 'CDS',
      start: index * 100,
      end: index * 100 + 80,
      strand: index < 49 ? -1 : 1,
      segments: [[index * 100, index * 100 + 80]]
    }));
    const { body: meta } = await post('open-record', {
      record: {
        header: 'Sparse CDS test',
        topology: 'circular',
        sequence: 'ACGT'.repeat(length / 4),
        features
      }
    });
    const { status, body } = await post('zcurve', {
      id: meta.id,
      component: 5,
      prime: false
    });
    assert.equal(status, 422);
    assert.match(body.error, /at least 100 CDS records/);
  });
});

describe('islands', () => {
  it('finds the block that changes composition', async () => {
    const { body: meta } = await open();
    const { status, body } = await post('island', {
      id: meta.id,
      component: 2,
      window: 200,
      sigma: 3,
      minR: 0.9
    });
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.islands));
    assert.ok(body.islands.length > 0, 'the AT block should be an island on z');
    for (const island of body.islands) {
      assert.ok(Number.isInteger(island.start));
      assert.ok(island.end > island.start);
      assert.ok(island.slope > 0);
      assert.ok(island.gc >= 0 && island.gc <= 1);
      assert.ok(island.gcSkew >= -1 && island.gcSkew <= 1);
      assert.ok(island.atSkew >= -1 && island.atSkew <= 1);
    }
  });

  it('rejects a window larger than the series', async () => {
    const { body: meta } = await open('ACGT');
    const { status, body } = await post('island', { id: meta.id, window: 60 });
    assert.equal(status, 400);
    assert.match(body.error, /window/);
  });

});

describe('parameters', () => {
  it('returns the classical triple', async () => {
    const { body: meta } = await open('AACG');
    const { status, body } = await post('param', { id: meta.id, k: 1 });
    assert.equal(status, 200);
    assert.equal(body.values.length, 3);
    assert.deepEqual(body.values.map((value) => Math.round(value * 1000) / 1000), [0.5, 0.5, 0]);
  });

  it('returns the phase parameters', async () => {
    const { body: meta } = await open('AAAACCCCGGGG');
    const { status, body } = await post('param', { id: meta.id, k: 1, phase: true });
    assert.equal(status, 200);
    assert.equal(body.values.length, 9);
    assert.deepEqual(body.values.map((value) => Math.round(value * 1000) / 1000), [
      0.5, 0.5, 0, 0, 0.5, -0.5, 0.5, 0, -0.5
    ]);
  });

  it('sizes the k-mer output', async () => {
    const { body: meta } = await open('ACGTACGTACGTACGT');
    for (const [k, size] of [[1, 3], [2, 12], [3, 48]]) {
      const { body } = await post('param', { id: meta.id, k });
      assert.equal(body.values.length, size, 'k=' + k);
    }
  });

  it('rejects a phase on a length that is not a multiple of three', async () => {
    const { body: meta } = await open('ACGT');
    const { status, body } = await post('param', { id: meta.id, phase: true });
    assert.equal(status, 400);
    assert.match(body.error, /multiple of 3/);
  });
});


describe('several records in one file', () => {
  const MULTI = '>first\nAAAA\n>second\nCCCC\n>third\nACGT\n';

  it('keeps every record and reports them', async () => {
    const { body } = await open(MULTI);
    assert.equal(body.records, 3);
    assert.equal(body.length, 4);
    assert.deepEqual(
      body.list.map((entry) => [entry.header, entry.length]),
      [['first', 4], ['second', 4], ['third', 4]]
    );
  });

  it('lets a request pick a record by index', async () => {
    const { body: meta } = await open(MULTI);
    const first = await post('param', { id: meta.id, k: 1, index: 0 });
    const second = await post('param', { id: meta.id, k: 1, index: 1 });
    assert.deepEqual(first.body.values, [1, 1, 1]);
    assert.deepEqual(second.body.values, [-1, 1, -1]);
  });

  it('rejects an index out of range', async () => {
    const { body: meta } = await open(MULTI);
    const { status, body } = await post('param', { id: meta.id, index: 9 });
    assert.equal(status, 400);
    assert.match(body.error, /index/);
  });
});

describe('the encoder endpoint', () => {
  const MULTI = '>a\nAAAAAAAA\n>b\nCCCCCCCC\n>c\nACGTACGT\n';

  it('returns one row per sequence', async () => {
    const { body: meta } = await open(MULTI);
    const { status, body } = await post('encode', { id: meta.id, k: 1 });
    assert.equal(status, 200);
    assert.equal(body.rows, 3);
    assert.equal(body.columns, 3);
    assert.deepEqual(body.names, ['k1.x', 'k1.y', 'k1.z']);
    assert.deepEqual(
      body.sequences.map((sequence) => sequence.header),
      ['a', 'b', 'c']
    );
    assert.equal(body.values.length, 3);
    assert.equal(body.scaling.kind, 'none');
  });

  it('sizes the matrix for the k-mer length', async () => {
    // phases need lengths divisible by three, so this uses its own records
    const { body: meta } = await open('>a\nAAAAAAAAA\n>b\nCCCCCCCCC\n>c\nACGTACGTA\n');
    for (const [k, phase, columns] of [
      [1, false, 3],
      [1, true, 9],
      [2, false, 12],
      [3, false, 48]
    ]) {
      const { body } = await post('encode', { id: meta.id, k, phase });
      assert.equal(body.columns, columns, 'k=' + k + ' phase=' + phase);
      assert.equal(body.values[0].length, columns);
    }
  });

  it('standardises the columns', async () => {
    const { body: meta } = await open(MULTI);
    const { body } = await post('encode', { id: meta.id, k: 1, scale: 'standard' });
    assert.equal(body.scaling.kind, 'standard');
    for (let j = 0; j < body.columns; j++) {
      const column = body.values.map((row) => row[j]);
      const mean = column.reduce((a, b) => a + b, 0) / column.length;
      const variance = column.reduce((a, b) => a + (b - mean) ** 2, 0) / column.length;
      assert.ok(Math.abs(mean) < 1e-12, 'mean of column ' + j);
      assert.ok(Math.abs(Math.sqrt(variance) - 1) < 1e-12, 'std of column ' + j);
    }
    // x is 1, -1 and 0 over these three, so the standard deviation is sqrt(2/3)
    assert.deepEqual(
      body.scaling.columns[0],
      { mean: 0, std: Math.sqrt(2 / 3) }
    );
  });

  it('maps the columns to [0, 1] with min-max', async () => {
    const { body: meta } = await open(MULTI);
    const { body } = await post('encode', { id: meta.id, k: 1, scale: 'minmax' });
    assert.deepEqual(
      body.values.map((row) => row[0]),
      [1, 0, 0.5]
    );
    assert.deepEqual(body.scaling.columns[0], { min: -1, max: 1 });
  });

  it('rejects an unknown scaler', async () => {
    const { body: meta } = await open(MULTI);
    const { status, body } = await post('encode', { id: meta.id, scale: 'zscore' });
    assert.equal(status, 400);
    assert.match(body.error, /scale must be one of/);
  });

  it('honours a limit', async () => {
    const { body: meta } = await open(MULTI);
    const { body } = await post('encode', { id: meta.id, limit: 2 });
    assert.equal(body.rows, 2);
  });
});


describe('a flipped track', () => {
  // the z component rises through the AT block and falls through the GC block
  const A_BLOCK = 'A'.repeat(2000) + 'C'.repeat(2000) + 'A'.repeat(2000);

  it('finds the falling stretch as an island', async () => {
    const { body: meta } = await open(A_BLOCK);
    const plain = await post('island', { id: meta.id, component: 2, window: 500, minR: 0.9 });
    const flipped = await post('island', {
      id: meta.id,
      component: 2,
      window: 500,
      minR: 0.9,
      flip: true
    });
    assert.equal(plain.status, 200);
    assert.equal(flipped.status, 200);
    assert.equal(flipped.body.flip, true);
    // the A -> C transition falls from 2000 back to 0
    assert.ok(
      flipped.body.islands.some((island) => island.start < 2000 && island.end > 2000),
      JSON.stringify(flipped.body.islands)
    );
    // and the rising stretches are not islands any more
    assert.ok(
      !flipped.body.islands.some((island) => island.start < 100 && island.end <= 2000),
      JSON.stringify(flipped.body.islands)
    );
  });

  it('leaves the unflipped result untouched', async () => {
    const { body: meta } = await open(A_BLOCK);
    const plain = await post('island', { id: meta.id, component: 2, window: 500, minR: 0.9 });
    assert.equal(plain.body.flip, false);
    assert.ok(plain.body.islands.length > 0);
    assert.ok(plain.body.islands.every((island) => island.slope > 0));
  });
});

describe('the default island window', () => {
  it('is 24000 bases with min r 0.98 for ordinary curves', async () => {
    const { body: meta } = await open('ACGT'.repeat(6000));
    const { status, body } = await post('island', { id: meta.id, component: 0 });
    assert.equal(status, 200);
    assert.equal(body.window, 24000);
    assert.equal(body.minR, 0.98);
  });

  it('is 20000 bases with min r 0.97 for GC Profile and CpG-Profile', async () => {
    const { body: meta } = await open('ACGT'.repeat(6000));
    for (const component of [2, 6]) {
      const { status, body } = await post('island', { id: meta.id, component });
      assert.equal(status, 200);
      assert.equal(body.window, 20000);
      assert.equal(body.minR, 0.97);
      assert.equal(body.sigma, 3);
    }
  });

  it('is refused when the sequence is shorter', async () => {
    const { body: meta } = await open('ACGT'.repeat(10));
    const { status, body } = await post('island', { id: meta.id, component: 0 });
    assert.equal(status, 400);
    assert.match(body.error, /window/);
  });
});

describe('the database status', () => {
  it('reports that it is not configured when there is no index', async () => {
    const saved = process.env.ZCURVE_DB;
    process.env.ZCURVE_DB = path.join(os.tmpdir(), 'zcurve-missing-db');
    try {
      const response = await fetch(base + '/api/database');
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.configured, false);
      assert.match(body.note, /ZCURVE_DB/);
      assert.ok(Array.isArray(body.categories) && body.categories.length > 0);
    } finally {
      if (saved === undefined) delete process.env.ZCURVE_DB;
      else process.env.ZCURVE_DB = saved;
    }
  });

  it('is read-only', async () => {
    assert.equal((await fetch(base + '/api/database', { method: 'POST' })).status, 405);
  });
});

describe('routing', () => {
  it('answers an unknown endpoint with 404', async () => {
    const { status, body } = await post('nope', {});
    assert.equal(status, 404);
    assert.match(body.error, /no such endpoint/);
  });

  it('answers a GET on a POST endpoint with 405', async () => {
    assert.equal((await fetch(base + '/api/zcurve')).status, 405);
  });
});

describe('the session store', () => {
  it('keeps the sequence between requests and forgets the oldest', async () => {
    const ids = [];
    for (let i = 0; i < 9; i++) {
      const { body } = await open('ACGT'.repeat(10));
      ids.push(body.id);
    }
    const old = await post('zcurve', { id: ids[0], component: 0 });
    assert.equal(old.status, 410);
    const recent = await post('zcurve', { id: ids[ids.length - 1], component: 0 });
    assert.equal(recent.status, 200);
  });
});
