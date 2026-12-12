'use strict';

// Tests for the shape of the package itself: what it exports, what it ships,
// and that the package release and database core keep distinct versions.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const ROOT = path.join(__dirname, '..');
const manifest = require(path.join(ROOT, 'package.json'));
const zcurvejs = require('..');
const { nativeLinkFlags } = require('../build');
const {
  DEFAULT_PORT: SERVER_DEFAULT_PORT,
  DEFAULT_HOST: SERVER_DEFAULT_HOST
} = require('../server');
const {
  parseArguments,
  DEFAULT_PORT,
  DEFAULT_HOST: CLI_DEFAULT_HOST,
  DEFAULT_DATABASE_URL
} = require('../bin/zcurvejs');

describe('the manifest', () => {
  it('is named zcurvejs and points at the entry points', () => {
    assert.equal(manifest.name, 'zcurvejs');
    assert.equal(manifest.main, 'index.js');
    assert.equal(manifest.types, 'index.d.ts');
    assert.ok(manifest.files.includes('src/'), 'ships the C++ sources');
    assert.ok(manifest.files.includes('include/'), 'ships the C++ headers');
    assert.ok(
      manifest.files.includes('build/Release/zcurvejs.node'),
      'ships the compiled addon'
    );
  });

  it('declares no runtime dependencies', () => {
    assert.equal(manifest.dependencies, undefined, 'no dependencies');
    assert.equal(manifest.devDependencies, undefined, 'no devDependencies either');
  });

  it('builds on install', () => {
    assert.equal(manifest.scripts.install, 'node build.js');
    assert.equal(manifest.scripts.test, 'node --test');
  });
});

describe('native build flags', () => {
  it('uses a dynamically resolved bundle on macOS', () => {
    assert.deepEqual(nativeLinkFlags('darwin'), ['-bundle', '-undefined', 'dynamic_lookup']);
  });

  it('uses a shared object on Linux and Windows', () => {
    assert.deepEqual(nativeLinkFlags('linux'), ['-shared']);
    assert.deepEqual(nativeLinkFlags('win32'), ['-shared']);
  });
});

describe('the command line', () => {
  it('starts on the stable default port', () => {
    assert.equal(DEFAULT_PORT, 3000);
    assert.equal(SERVER_DEFAULT_PORT, DEFAULT_PORT);
    assert.equal(parseArguments([]).port, DEFAULT_PORT);
  });

  it('listens on all IPv4 interfaces by default', () => {
    assert.equal(CLI_DEFAULT_HOST, '0.0.0.0');
    assert.equal(SERVER_DEFAULT_HOST, CLI_DEFAULT_HOST);
    assert.equal(parseArguments([]).host, CLI_DEFAULT_HOST);
  });

  it('keeps explicit ports, including a free-port request', () => {
    assert.equal(parseArguments(['--port', '8080']).port, 8080);
    assert.equal(parseArguments(['--port=0']).port, 0);
  });

  it('keeps an explicit host override', () => {
    assert.equal(parseArguments(['--host', '127.0.0.1']).host, '127.0.0.1');
    assert.equal(parseArguments(['--host=localhost']).host, 'localhost');
  });

  it('uses the hosted database by default', () => {
    const saved = process.env.ZCURVE_DATABASE_URL;
    delete process.env.ZCURVE_DATABASE_URL;
    try {
      assert.equal(DEFAULT_DATABASE_URL, 'https://tubic.tju.edu.cn/zcurve');
      assert.equal(parseArguments([]).databaseUrl, DEFAULT_DATABASE_URL);
    } finally {
      if (saved === undefined) delete process.env.ZCURVE_DATABASE_URL;
      else process.env.ZCURVE_DATABASE_URL = saved;
    }
  });

  it('allows a remote URL, the local switch and the environment override', () => {
    assert.equal(parseArguments(['--database-url', 'local']).databaseUrl, 'local');
    assert.equal(
      parseArguments(['--database-url=https://example.org/zcurve']).databaseUrl,
      'https://example.org/zcurve'
    );

    const saved = process.env.ZCURVE_DATABASE_URL;
    process.env.ZCURVE_DATABASE_URL = 'http://127.0.0.1:9000/zcurve';
    try {
      assert.equal(parseArguments([]).databaseUrl, 'http://127.0.0.1:9000/zcurve');
    } finally {
      if (saved === undefined) delete process.env.ZCURVE_DATABASE_URL;
      else process.env.ZCURVE_DATABASE_URL = saved;
    }
  });
});

describe('the version', () => {
  it('keeps the package release separate from the database core version', () => {
    const header = fs.readFileSync(
      path.join(ROOT, 'include', 'zcurve', 'version.hpp'),
      'utf8'
    );
    const match = header.match(/ZCURVE_VERSION_STRING\s+"([^"]+)"/);
    assert.ok(match, 'ZCURVE_VERSION_STRING in version.hpp');
    assert.equal(manifest.version, '0.0.5');
    assert.equal(match[1], '3.0.0');
    assert.equal(zcurvejs.version, '3.0.0');
  });

  it('is a plain semver release', () => {
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  });
});

describe('the exports', () => {
  it('exposes the three functions and the constants', () => {
    assert.deepEqual(Object.keys(zcurvejs).sort(), [
      'BASES',
      'COMPONENTS',
      'componentCount',
      'findIsland',
      'version',
      'zParam',
      'zcurve'
    ]);
    for (const name of ['zcurve', 'findIsland', 'zParam']) {
      assert.equal(typeof zcurvejs[name], 'function', name);
    }
    assert.equal(zcurvejs.componentCount, 5);
    assert.ok(Array.isArray(zcurvejs.BASES));
  });

  it('freezes the component table', () => {
    assert.ok(Object.isFrozen(zcurvejs.COMPONENTS));
    assert.throws(() => {
      zcurvejs.COMPONENTS.push({});
    }, TypeError);
  });
});

describe('the layout', () => {
  it('names the five components', () => {
    assert.deepEqual(
      zcurvejs.COMPONENTS.map((component) => component.label),
      ['RY Disparity', 'MK Disparity', 'WS Disparity', 'AT Disparity', 'GC Disparity']
    );
    assert.deepEqual(
      zcurvejs.COMPONENTS.map((component) => component.name),
      ['x', 'y', 'z', 'AT', 'GC']
    );
  });

  it('has the sources the addon is built from', () => {
    for (const file of ['src/zcurve.cpp', 'src/addon.cpp', 'build.js', 'index.d.ts']) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    }
  });

  it('ships the local server and its page', () => {
    for (const file of [
      'bin/zcurvejs.js',
      'server/index.js',
      'server/api.js',
      'server/cpg-index.js',
      'server/island-segments.js',
      'server/session.js',
      'server/static.js',
      'web/index.html',
      'web/style.css',
      'web/app.js',
      'web/cds-skew.js',
      'web/cpg-profile.js',
      'web/rotate.js',
      'web/plot-export.js',
      'web/plot3d-smooth.js',
      'web/slider.js',
      'web/logo.svg',
      'web/favicon.ico',
      'web/examples/GCF_000410535.2.gb'
    ]) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    }
    for (const entry of ['bin/', 'server/', 'web/', 'test/', 'examples/', 'bench/']) {
      assert.ok(manifest.files.includes(entry), entry + ' is packed');
    }
    assert.equal(manifest.bin.zcurvejs, 'bin/zcurvejs.js');
  });

  it('keeps the current track layout when rotating or resetting', () => {
    const source = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
    assert.match(source, /rotation = null, preserveTracks = false/);
    assert.match(source, /if \(!preserveTracks\) seedTracks\(\);/);
    assert.match(
      source,
      /loadRecord\(rotation\.originalRecord, \{ preserveTracks: true \}\)/
    );
    assert.match(source, /loadRecord\(rotated, \{\s*preserveTracks: true,/);
    assert.match(source, /track\.island\.calculated = true/);
    assert.match(source, /refreshIslands\.map/);
    assert.match(source, /track-rotate-min/);
    assert.match(source, /track-rotate-max/);
    assert.match(source, /async function rotateToTrackExtremum/);
    assert.match(source, /function plotterOriginMarkers\(\)/);
    assert.match(source, /function drawOriginAnnotations\(/);
    assert.match(source, /ORI \(GenBank\/RefSeq\)/);
    assert.match(source, /originVisible: \{ genbank: true, doric: true, orifinderarch: true \}/);
    assert.match(source, /doric: Object\.freeze\(\{ colour: '#e8590c'/);
    assert.match(source, /orifinderarch: Object\.freeze\(/);
    assert.match(source, /origin-' \+ source/);
    const extrema = source.slice(
      source.indexOf('function drawTrackExtrema'),
      source.indexOf('function drawVPoints')
    );
    assert.ok(extrema.length > 0);
    assert.match(extrema, /context\.arc\(/);
    assert.doesNotMatch(extrema, /context\.moveTo\(/);
  });

  it('keeps original coordinates on rotated database plots', () => {
    const source = fs.readFileSync(path.join(ROOT, 'web', 'database.js'), 'utf8');
    assert.match(source, /ZCurveRotation\.originalCoordinate\(/);
    assert.match(source, /ZCurveRotation\.originalCoordinateSegments\(/);
    assert.match(source, /Original position in /);
    assert.match(source, /formatDisplayedLocalRange\(baseStart - origin, baseEnd - origin\)/);
    assert.match(source, /join\(' ∪ '\)/);
    assert.match(source, /Refreshing islands after rotation/);
    assert.match(source, /if \(refreshIslands\) loadIslands\(record, \{ refresh: true \}\)/);
    assert.match(source, /rotations: Object\.create\(null\)/);
    assert.match(source, /rememberedRotationOffsets\(\)/);
    assert.match(source, /state\.rotation = state\.rotations\[chosen\.name\] \|\| null/);
    assert.match(source, /function customRotationApplicable/);
    assert.match(source, /hasRecord: rotationApplicable/);
    assert.doesNotMatch(source, /points && target === 'custom' && !customPosition/);
    assert.doesNotMatch(source, /displayOriginPosition/);
    assert.doesNotMatch(source, /displayPosition\(candidate/);
    assert.match(source, /markerVisible: \{ origin: true, turns: true \}/);
    assert.match(source, /mark\.hidden = state\.markerVisible\.origin === false/);
    assert.match(source, /mark\.hidden = state\.markerVisible\.turns === false/);
    assert.match(source, /function syncMarkerLegend/);
    assert.match(source, /function setMarkerPlotRange/);
    assert.match(source, /wrap\.clientHeight - AXIS\.top - AXIS\.bottom/);
    assert.match(source, /islandKindVisible/);
    assert.match(source, /function syncIslandKindLegend/);
    assert.match(source, /state\.islandKindVisible\[island\.kind\] !== false/);
  });

  it('shows plot windows as mathematical intervals', () => {
    const source = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
    assert.match(source, /'View ' \+ displayedCoordinateRange/);
    assert.match(source, /join\(' ∪ '\)/);
    assert.match(source, /'\[' \+ formatBases\(start\) \+ ', ' \+ formatBases\(end\) \+ '\]'/);
  });

  it('redraws every image export at high resolution', () => {
    const app = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
    const database = fs.readFileSync(path.join(ROOT, 'web', 'database.js'), 'utf8');
    const plot3d = fs.readFileSync(path.join(ROOT, 'web', 'plot3d.js'), 'utf8');
    assert.match(app, /pixelRatio: drawingPixelRatio/);
    for (const source of [database, plot3d]) {
      assert.match(source, /ZCurveExports\??\.pixelRatio/);
    }
    assert.match(app, /imagePixelRatio\(window\.devicePixelRatio\)/);
    assert.match(app, /ZCurvePlotExport\.IMAGE_WATERMARK/);
    assert.match(app, /fillText\('ZCURVEDB', 0, 0\)/);
    assert.match(app, /overlay = null/);
    assert.match(app, /extraHeight = 0/);
    assert.match(app, /drawExtra = null/);
    assert.match(app, /render: redraw,\s*restore: redraw/);
    assert.match(app, /function drawPlotterLegend/);
    assert.match(app, /drawExtra: \(context, area\) => drawPlotterLegend/);
    assert.match(database, /overlay: \(context, area\) => drawDatabasePlotOverlay/);
    assert.match(database, /extraHeight: legendHeight/);
    assert.match(database, /drawExtra: \(context, area\) =>/);
    assert.match(database, /function drawDatabaseLegend/);
    const plotterLegend = app.slice(
      app.indexOf('function drawPlotterLegend'),
      app.indexOf('window.ZCurveExports')
    );
    const databaseLegend = database.slice(
      database.indexOf('function drawDatabaseLegend'),
      database.indexOf('// The origin and V-turn markers')
    );
    assert.doesNotMatch(plotterLegend, /fillRect\(0, 0, width, 1\)/);
    assert.doesNotMatch(databaseLegend, /fillRect\(0, 0, width, 1\)/);
    assert.match(database, /querySelectorAll\('\.db-origin, \.db-v-turn'\)/);
    assert.match(database, /getComputedStyle\(element\)/);
    assert.match(app, /\[plotCanvas\],\s*'zcurvedb-plot\.png'/);
    assert.doesNotMatch(
      app,
      /\[plotCanvas,\s*track\s*&&\s*!track\.hidden\s*\?\s*\$\('feature-canvas'\)\s*:\s*null\]/
    );
    assert.match(database, /render: redraw,\s*restore: redraw/);
    assert.match(plot3d, /\{ render, restore: render \}/);
  });

  it('ships only the documentation meant for users', () => {
    assert.deepEqual(
      manifest.files.filter((entry) => entry.startsWith('docs/')).sort(),
      ['docs/architecture.md', 'docs/deployment.md', 'docs/development.md', 'docs/guide/']
    );
  });

  it('has the compiled addon', () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'build', 'Release', 'zcurvejs.node')));
  });

  it('no longer carries the Python package', () => {
    for (const file of [
      'setup.py',
      'pyproject.toml',
      'build.py',
      'zcurvepy',
      'MANIFEST.in',
      'src/_zcurve_module.cpp'
    ]) {
      assert.ok(!fs.existsSync(path.join(ROOT, file)), file + ' should be gone');
    }
  });

  it('runs without the Python-era test support', () => {
    assert.ok(!fs.existsSync(path.join(ROOT, 'tests')), 'tests/ should be gone');
  });

  // the documentation view reads a render of the Markdown; a stale or broken
  // render would show up as raw syntax in the page
  it('renders the documentation the view reads', () => {
    const file = path.join(__dirname, '..', 'web', 'docs.json');
    assert.ok(fs.existsSync(file), 'web/docs.json exists');
    const pages = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(pages.length >= 5, 'all pages are there');
    for (const page of pages) {
      assert.ok(
        page.title && page.description && page.html && page.headings.length,
        page.slug + ' is complete'
      );
      // a code block may legitimately start a line with a hash: a shell comment
      const prose = page.html.replace(/<pre class="docs-code"[^>]*>[\s\S]*?<\/pre>/g, '');
      assert.ok(prose.indexOf('](') < 0, page.slug + ' has no raw link');
      assert.doesNotMatch(prose, /^#{1,6} /m, page.slug + ' has no raw heading');
      assert.doesNotMatch(page.html, /```/, page.slug + ' has no unclosed fence');
      // every figure the page asks for is a file that ships
      for (const [, src] of page.html.matchAll(/<img src="([^"]+)"/g)) {
        assert.ok(fs.existsSync(path.join(__dirname, '..', 'web', src)), src + ' exists');
      }
    }

    const running = pages.find((page) => page.slug === 'running');
    assert.match(
      running.html,
      /<code>--database-url &lt;url\|local&gt;<\/code>/,
      'escaped pipes in table cells stay inside the option name'
    );

    const islands = fs.readFileSync(
      path.join(ROOT, 'web', 'img', 'docs', 'islands.svg'),
      'utf8'
    );
    assert.match(islands, /primed WS disparity/, 'the island example uses primed WS disparity');
    assert.doesNotMatch(islands, /RY disparity/, 'the island example is no longer RY');

  });

  it('uses full database labels and a Yes/No V-shape field', () => {
    const source = fs.readFileSync(path.join(ROOT, 'web', 'database.js'), 'utf8');
    assert.match(source, /\[\s*'V-shape',/);
    assert.match(source, /id="db-v-components"/);
    assert.match(source, /\['Putative origin \/ terminus',/);
    assert.match(source, /\['Lineage',/);
    assert.match(source, /\['Genome size',/);
    assert.match(source, /\['Sequences',/);
    assert.match(source, /yesNoBadge\(record\.typeStrain\)/);
    assert.doesNotMatch(source, /\['V-curve type',/);
    assert.doesNotMatch(source, /\['pORI \/ pTER',/);
    assert.match(source, /'pORI '/);
    assert.match(source, /'pTER '/);
    assert.match(source, /if \(!data\) \{\s*output\.textContent = 'No pORI\/pTER\.'/);
    assert.match(source, /notApplicable: true/);
    assert.match(source, /setVShape\(\s*'Not applicable'/);
    assert.doesNotMatch(source, /\['Species',/);
    assert.doesNotMatch(source, /\['Kingdom',/);
    assert.doesNotMatch(source, /\['Sequence length',/);
    assert.doesNotMatch(source, /\['Assembly grade',/);
    assert.doesNotMatch(source, /\['Coding sequences',/);
    assert.match(source, / coding\)'/);
    assert.doesNotMatch(source, /\['Replicons',/);
    assert.doesNotMatch(source, /\['Sequence',/);
    const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
    assert.match(
      html,
      /name="robots"\s+content="index,follow,max-snippet:-1,max-image-preview:large,max-video-preview:-1"/
    );
    assert.match(html, /name="bingbot" content="index,follow"/);
    for (const crawler of [
      'googlebot',
      'baiduspider',
      'yandexbot',
      'sogou web spider',
      '360spider',
      'yisouspider',
      'petalbot',
      'bytespider',
      'naverbot',
      'yeti',
      'applebot',
      'duckduckbot',
      'slurp',
      'msnbot'
    ]) {
      assert.match(
        html,
        new RegExp(`name="${crawler}" content="index,follow"`),
        crawler
      );
    }
    assert.match(
      html,
      /<link rel="canonical" href="https:\/\/tubic\.tju\.edu\.cn\/zcurve\/" \/>/
    );
    assert.match(html, /<title>ZCURVEDB \| Z-curve genome database<\/title>/);
    assert.match(html, /"@type": "WebSite"/);
    const robots = fs.readFileSync(path.join(ROOT, 'web', 'robots.txt'), 'utf8');
    assert.match(robots, /Sitemap: https:\/\/tubic\.tju\.edu\.cn\/zcurve\/sitemap\.xml/);
    const sitemap = fs.readFileSync(path.join(ROOT, 'web', 'sitemap.xml'), 'utf8');
    assert.match(sitemap, /<loc>https:\/\/tubic\.tju\.edu\.cn\/zcurve\/<\/loc>/);
    const deploy = fs.readFileSync(path.join(ROOT, 'deploy.js'), 'utf8');
    assert.match(deploy, /'robots\.txt',\s*'sitemap\.xml'/);
    assert.match(html, /<span>Sequence<\/span>/);
    assert.match(html, /class="drop-zone input-drop"/);
    assert.match(html, /class="drop-copy"/);
    assert.equal((html.match(/class="drop-zone input-drop"/g) || []).length, 3);
    const css = fs.readFileSync(path.join(ROOT, 'web', 'style.css'), 'utf8');
    const databaseCss = fs.readFileSync(
      path.join(ROOT, 'web', 'database.css'),
      'utf8'
    );
    assert.match(css, /\.input-drop \.drop-label \{[^}]*justify-content: center;/s);
    assert.match(html, /<dl class="db-info" id="db-detail-info">/);
    assert.match(source, /class="db-info-item"/);
    assert.match(source, /class="db-info-value-inner"/);
    const plotter = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
    assert.match(plotter, /function renderBasicStats\(meta\)/);
    assert.match(plotter, /minR: 0\.98/);
    assert.match(plotter, /profile: Object\.freeze\(\{ window: 20000, minR: 0\.97, sigma: 3 \}\)/);
    assert.match(
      plotter,
      /<th>GC content<\/th><th>GC skew<\/th><th>AT skew<\/th><th>Slope<\/th>/
    );
    assert.match(css, /\.results-grid \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s);
    assert.match(
      databaseCss,
      /#db-islands,\s*#db-cpg-islands \{\s*padding: 12px 14px;\s*\}/s
    );
    assert.match(
      source,
      /const EUKARYOTE_GROUPS = new Set\(\['animals', 'plants', 'fungi'\]\)/
    );
    assert.match(source, /id: 'eukaryota',\s*label: 'Eukaryota'/s);
    assert.match(source, /function setGroupParam\(params, group\)/);
    assert.match(
      source,
      /query \? query \+ '&' : '\?'\) \+ 'format=csv'/
    );
    assert.doesNotMatch(source, /group\.note/);
    assert.match(
      databaseCss,
      /\.db-card\.eukaryota \{\s*background-image: url\('img\/database\/plants\.png'\);\s*\}/s
    );
    assert.doesNotMatch(databaseCss, /\.db-card\.(fungi|animals|plants) \{/);
    assert.match(html, /class="db-bar-actions"/);
    assert.equal((html.match(/class="db-bar-rest"/g) || []).length, 2);
    assert.match(
      databaseCss,
      /\.db-bar-actions \{[^}]*margin-left: 0;/s
    );
    assert.match(
      databaseCss,
      /\.db-bar-rest \{[^}]*justify-content: flex-end;[^}]*justify-self: end;/s
    );
    assert.match(html, /id="plot-hover-line"/);
    assert.match(html, /id="plot-selection"/);
    assert.match(css, /\.plot-hover-line,[\s\S]*\.plot-selection \{/);
    assert.match(plotter, /Math\.min\(2, Math\.max\(1, window\.devicePixelRatio \|\| 1\)\)/);
    assert.match(plotter, /function showPlotHover\(index\)/);
    assert.match(plotter, /function showPlotSelection\(from, to\)/);
    const plot3d = fs.readFileSync(path.join(ROOT, 'web', 'plot3d.js'), 'utf8');
    assert.match(plot3d, /hoverFrame = requestAnimationFrame/);
    assert.match(plotter, /hasVShape \? 'Yes' : 'No'/);
    assert.match(plotter, /ZCurveCdsSkew\.classify/);
    assert.match(plotter, /function cdsSkewAvailability\(meta\)/);
    assert.match(plotter, /CDS Skew \(unavailable\)/);
    assert.match(plotter, /label: 'CpG Profile'/);
    assert.match(plotter, /defaultPrime: true/);
    assert.match(plotter, /function hasVisibleCdsSkew\(\)/);
    assert.match(plotter, /name === 'z' && !hasVisibleCdsSkew\(\)/);
    assert.match(
      plotter,
      /track\.component === 2 && track\.prime\) return 'GC profile'/
    );
    assert.match(plotter, /independentTracks\.map\(independentAxisLabel\)/);
    assert.match(
      plotter,
      /find\(\(track\) => track\.component === 2\);\s*if \(wsTrack\) setTrackFlip\(wsTrack, true\)/s
    );
    assert.match(plotter, /rotateToOffset\(249999,/);
    assert.match(plotter, /function plotRightPad\(\)/);
    assert.match(plotter, /const yOfIndependent =/);
    assert.match(plotter, /independentLabels\.join/);
    assert.match(plotter, /function drawVPoints\(context, xOf, range, plotHeight\)/);
    assert.match(plotter, /plotter\.points = hasVShape/);
    assert.doesNotMatch(
      source,
      /setVShape\('(?:Full-V|RY-V|MK-V|CDS-V|Mixed|Neither|Not assessed|Unavailable)/
    );
    assert.match(source, /' · CDS-skew: '/);
    assert.doesNotMatch(source, /db-shape-note/);
    assert.match(source, /featureBreakdown\.cdss >= required/);
    assert.match(source, /function axisRightFor\(figure\)/);
    assert.match(source, /component: 6,\s+prime: true/);
    assert.match(source, /ISLAND_PAGE_SIZES = \[5, 10\]/);
    assert.match(source, /renderIslands\(data, 'cpg'\)/);
    assert.match(source, /function watchChartResize\(\)/);
    assert.match(source, /new ResizeObserver\(resizeDatabaseCharts\)/);
    assert.match(source, /function positionOf\(event, canvas, figure\)/);
    assert.match(source, /rect\.width - axisRightFor\(figure\)/);
    assert.match(source, /line\.style\.left = Math\.round\(x\)/);
    assert.match(source, /function filteredIslands\(data, profile = 'gc'\)/);
    assert.match(source, /function applyGcIslandFilter\(\)/);
    assert.match(source, /gc_content_percent/);
    assert.match(source, /function segmentGcSeries\(figure, width\)/);
    assert.match(source, /function segmentsForFigure\(figure\)/);
    assert.match(source, /canvas: 'database-cpg-canvas'[\s\S]*component: 7/);
    assert.match(source, /component: 7/);
    assert.match(source, /Segment GC content/);
    assert.match(source, /SECONDARY_AXIS_TITLE_OFFSET = 45/);
    assert.match(source, /async function rotateDatabase\(\)/);
    assert.match(source, /function updateDatabaseRotation\(\)/);
    assert.match(source, /function vRotationApplicable\(\)/);
    assert.match(source, /function customRotationApplicable\(\)/);
    assert.match(source, /const predictedOrigins = orifinderarch\.configured/);
    assert.match(source, /const annotatedOrigins = genbankOrigins\.configured/);
    assert.match(
      source,
      /const originRecords = curatedOrigins \+ predictedOrigins \+ annotatedOrigins/
    );
    assert.match(source, /' curated'\)/);
    assert.match(source, /' predicted'\)/);
    assert.match(source, /' annotated'\)/);
    assert.match(source, /rep_origin \(GenBank\/RefSeq\)/);
    assert.match(source, /GenBank\/RefSeq rep_origin/);
    assert.match(databaseCss, /\.db-origin\.is-annotated/);
    assert.match(source, /rotation: state\.rotation\.offset/);
    assert.match(source, /function buildPlotActionGroups\(\)/);
    assert.match(source, /function saveDatabasePlot\(index\)/);
    assert.match(source, /function resetDatabasePlotZoom\(index\)/);
    assert.match(source, /function syncRepliconSelects\(value\)/);
    assert.match(source, /record\.repliconTable\.length >= expected/);
    assert.match(source, /Promise\.allSettled/);
    assert.match(source, /curve\.component === 5\) \{\s*cdsUnavailable = true/);
  });

});
