'use strict';

/* ZCURVEDB -- the analysis page.
   Everything is computed by the local server; this file fetches, draws and
   keeps the view state.  No dependencies, no build step. */

const $ = (id) => document.getElementById(id);

const COMPONENTS = [
  { name: 'x', label: 'RY Disparity' },
  { name: 'y', label: 'MK Disparity' },
  { name: 'z', label: 'WS Disparity' },
  { name: 'AT', label: 'AT Disparity' },
  { name: 'GC', label: 'GC Disparity' },
  { name: 'CDS', label: 'CDS Skew' },
  { name: 'CpG', label: 'CpG Profile', defaultPrime: true }
];

const VIEW_TITLES = {
  home: 'Home',
  plotter: 'Z-curve Plotter',
  plotter3d: 'Z-curve Plotter (3D)',
  encoder: 'Z-curve Encoder',
  database: 'Z-curve Database',
  docs: 'Documentation',
  about: 'About'
};

const FEATURE_COLORS = {
  CDS: '#228be6',
  gene: '#40c057',
  tRNA: '#f59f00',
  rRNA: '#f59f00',
  ncRNA: '#f59f00',
  misc_RNA: '#f59f00',
  misc_feature: '#adb5bd',
  repeat_region: '#adb5bd',
  rep_origin: '#0b7285'
};
const ORIGIN_SOURCES = Object.freeze({
  genbank: Object.freeze({ colour: '#0b7285', label: 'ORI', name: 'GenBank/RefSeq' }),
  doric: Object.freeze({ colour: '#e8590c', label: 'DoriC', name: 'DoriC' }),
  orifinderarch: Object.freeze({
    colour: '#6741d9',
    label: 'OriFA',
    name: 'Ori-Finder-Arch'
  })
});
// the feature track grows downwards while features overlap
const FEATURE_LANE_HEIGHT = 24;
const FEATURE_MAX_LANES = 8;
const FEATURE_MIN_LANES = 1;

const COLORS = [
  '#228be6', '#2f9e44', '#e8590c', '#7950f2', '#1098ad', '#c2255c', '#0c8599'
];
const numberFormat = new Intl.NumberFormat('en-US');
const PAD = { left: 88, right: 26, top: 22, bottom: 58 };
const ISLAND_DEFAULTS = Object.freeze({
  standard: Object.freeze({ window: 24000, minR: 0.98, sigma: 3 }),
  profile: Object.freeze({ window: 20000, minR: 0.97, sigma: 3 })
});

function formatFraction(value, digits = 2) {
  if (!Number.isFinite(value)) return '\u2014';
  return (value * 100).toFixed(digits) + '%';
}

function formatSigned(value, digits = 3) {
  if (!Number.isFinite(value)) return '\u2014';
  const threshold = 0.5 * 10 ** -digits;
  const rounded = Math.abs(value) < threshold ? 0 : value;
  return (rounded >= 0 ? '+' : '') + rounded.toFixed(digits);
}

const plotter = {
  id: null,
  meta: null,
  record: null,
  rotation: null,
  view: null,
  tracks: [],
  sequence: 0,
  generation: 0,
  points: null,
  assessing: false,
  cdsSkew: { available: false, count: 0, required: 100 },
  hover: null,
  drag: null,
  pointVisible: { pORI: true, pTER: true },
  originVisible: { genbank: true, doric: true, orifinderarch: true },
  baseVisible: { A: true, C: true, G: true, T: true }
};

const plotCanvas = document.getElementById('plot');
const plotContext = plotCanvas ? plotCanvas.getContext('2d') : null;
let pngExportRatio = null;

function drawingPixelRatio() {
  if (pngExportRatio) return pngExportRatio;
  // Interactive canvases do not need more than two device pixels per CSS pixel.
  // Capping high-DPI ratios halves the redraw cost on 3x displays without a
  // visible difference at normal viewing distance.
  return Math.min(2, Math.max(1, window.devicePixelRatio || 1));
}

const encoder = { session: null, meta: null, result: null, generation: 0 };

/* ------------------------------------------------------------------ helpers */

// Axis labels keep their decimals when the range is smaller than one unit, and
// no tick is ever printed as "-0".
function formatAxisValue(value, step) {
  const magnitude = Math.abs(step);
  if (magnitude >= 1) return numberFormat.format(Math.round(value) || 0);
  return (value === 0 ? 0 : value).toFixed(magnitude >= 0.1 ? 1 : 2);
}

// Positions use the same unit and the same number of decimals on one axis.
function formatAxisPosition(value, step) {
  if (value === 0) return '0';
  if (step >= 1e6) {
    return (value / 1e6).toFixed(step % 1e6 === 0 ? 0 : 1) + ' Mb';
  }
  if (step >= 1e3) {
    return (value / 1e3).toFixed(step % 1e3 === 0 ? 0 : 1) + ' kb';
  }
  return numberFormat.format(value);
}

function formatBases(value) {
  if (value >= 1e6) return (value / 1e6).toFixed(value >= 1e7 ? 1 : 2) + ' Mb';
  if (value >= 1e3) return (value / 1e3).toFixed(value >= 1e4 ? 0 : 1) + ' kb';
  return String(Math.round(value));
}

function displayedCoordinate(index) {
  if (!plotter.rotation || !plotter.meta) return null;
  return window.ZCurveRotation.originalCoordinate(
    index,
    plotter.meta.length,
    plotter.rotation.offset
  );
}

function displayedCoordinateRange(start, end) {
  if (!plotter.rotation || !plotter.meta) {
    return '[' + formatBases(start) + ', ' + formatBases(end) + ']';
  }
  const ranges = window.ZCurveRotation.originalCoordinateSegments(
    start,
    end,
    plotter.meta.length,
    plotter.rotation.offset
  );
  return ranges
    .map(([from, to]) => '[' + formatBases(from) + ', ' + formatBases(to) + ']')
    .join(' ∪ ');
}

function setStatus(text, isError = false) {
  const node = $('status');
  node.textContent = text;
  node.classList.toggle('error', Boolean(isError));
}

function setEncoderStatus(text, isError = false) {
  const node = $('encoder-status');
  node.textContent = text;
  node.classList.toggle('error', Boolean(isError));
}

// Everything below talks to a *session*, never to the network: see
// web/backend.js.  Swapping the backend (server or WebAssembly) leaves the rest
// of this file alone.
const backend = window.ZCurveBackend.current;

/* -------------------------------------------------------------------- menu */

// On a narrow screen the sidebar is a bar with one button: everything else is
// behind it. The class does nothing on a wide screen, so the same handler can
// run everywhere.
function setMenuOpen(open) {
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('sidebar-toggle');
  if (!sidebar || !toggle) return;
  sidebar.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? 'Close the menu' : 'Open the menu');
}

function bindMenu() {
  const toggle = document.getElementById('sidebar-toggle');
  if (!toggle) return;

  toggle.addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar');
    setMenuOpen(!sidebar.classList.contains('open'));
  });

  // choosing an entry closes the menu; so does tapping anywhere outside it
  for (const item of document.querySelectorAll('.sidebar .menu-item')) {
    item.addEventListener('click', () => setMenuOpen(false));
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMenuOpen(false);
  });
  document.addEventListener('pointerdown', (event) => {
    const sidebar = document.getElementById('sidebar');
    if (sidebar && sidebar.classList.contains('open') && !sidebar.contains(event.target)) {
      setMenuOpen(false);
    }
  });
}

/* -------------------------------------------------------------------- views */

const VIEWS = ['home', 'plotter', 'plotter3d', 'encoder', 'database', 'docs', 'about'];

function showView(name) {
  // a view may carry a sub-path and a query of its own
  // (#database/bacteria/ACC?q=coli): the panel is chosen by the first segment,
  // the rest is left to that view
  const raw = String(name);
  const queryAt = raw.indexOf('?');
  const path = queryAt < 0 ? raw : raw.slice(0, queryAt);
  const query = queryAt < 0 ? '' : raw.slice(queryAt);
  const segments = path.split('/');
  const base = segments[0];
  const view = VIEWS.includes(base) ? base : 'home';
  for (const section of document.querySelectorAll('.panel[data-view]')) {
    section.hidden = section.dataset.view !== view;
  }
  for (const item of document.querySelectorAll('.menu-item[data-view]')) {
    item.classList.toggle('active', item.dataset.view === view);
  }
  const paper = document.getElementById('home-paper');
  if (paper) paper.classList.toggle('visible', view === 'home');
  setMenuOpen(false);
  if (location.hash.slice(1).split('/')[0].split('?')[0] !== view) {
    history.replaceState(null, '', '#' + view + query);
  }
  document.title = 'ZCURVEDB \u00b7 ' + (VIEW_TITLES[view] || 'Z-curve Plotter');
  if (view === 'plotter') {
    draw();
    drawFeatures();
  }
  if (view === 'plotter3d' && window.Plot3D) {
    window.Plot3D.refresh();
  }
  if (view === 'docs' && window.Docs) {
    window.Docs.show(segments[1] || '', segments.slice(2).join('/'));
  }
}

/* ------------------------------------------------------------------ plotter */

function trackTemplate(track) {
  const options = COMPONENTS.map(
    (component, index) =>
      '<option value="' + index + '">' + component.label + '</option>'
  ).join('');

  return (
    '<header class="track-head">' +
    '<span class="track-dot" data-slot="' + track.slot + '"></span>' +
    '<span class="track-name">Track ' + track.key + '</span>' +
    '<select class="track-component" aria-label="Component">' + options + '</select>' +
    '<label class="checkbox"><input type="checkbox" class="track-prime" /><span>Prime</span></label>' +
    '<label class="checkbox"><input type="checkbox" class="track-flip" /><span>Flip Y</span></label>' +
    '<span class="track-extrema-actions">' +
    '<button class="button button-ghost track-rotate-min" disabled>Rotate to min</button>' +
    '<button class="button button-ghost track-rotate-max" disabled>Rotate to max</button>' +
    '</span>' +
    '<span class="track-summary"></span>' +
    '<button class="icon-button track-remove" title="Remove this track">×</button>' +
    '</header>' +
    '<div class="finder-grid">' +
    '<span class="finder-label">Island finder</span>' +
    numberField('Window', 'island-window', 10, 100000, 1) +
    rangeField('Min r', 'island-minr', 0, 1, 0.001) +
    rangeField('Sigma', 'island-sigma', 1, 3, 0.1) +
    '<div class="finder-actions">' +
    '<button class="button button-primary island-run">Find islands</button>' +
    '<button class="button button-ghost island-clean">Clean</button>' +
    '</div>' +
    '</div>' +
    '<details class="track-results"><summary>Results</summary>' +
    '<div class="results-grid">' +
    '<div><h4>Islands <span class="count islands-count">0</span></h4>' +
    '<div class="table-wrap"><table class="result islands-table"><thead><tr><th>Start</th><th>End</th><th>Length</th><th>GC content</th><th>GC skew</th><th>AT skew</th><th>Slope</th></tr></thead><tbody></tbody></table></div></div>' +
    '</div></details>'
  );
}

// A parameter with a logarithmic slider and a typed input, kept in sync.
function numberField(label, name, min, max, step) {
  return (
    '<label class="field compact">' +
    '<span>' + label + ' <em class="' + name + '-value"></em></span>' +
    '<div class="slider-row">' +
    '<input type="range" class="' + name + '-range" min="0" max="' + ZSlider.STEPS + '" step="1" />' +
    '<input type="number" class="' + name + '-number" min="' + min + '" max="' + max + '" step="' + step + '" />' +
    '</div></label>'
  );
}

function rangeField(label, name, min, max, step) {
  return (
    '<label class="field compact">' +
    '<span>' + label + ' <em class="' + name + '-value"></em></span>' +
    '<div class="slider-row">' +
    '<input type="range" class="' + name + '-range" min="' + min + '" max="' + max + '" step="' + step + '" />' +
    '<input type="number" class="' + name + '-number" min="' + min + '" max="' + max + '" step="' + step + '" />' +
    '</div></label>'
  );
}

function nextSlot() {
  const used = new Set(plotter.tracks.map((track) => track.slot));
  for (let slot = 0; slot < COLORS.length; slot++) {
    if (!used.has(slot)) return slot;
  }
  return plotter.tracks.length % COLORS.length;
}

function cdsSkewAvailability(meta) {
  const required = window.ZCurveCdsSkew ? window.ZCurveCdsSkew.MIN_CDS : 100;
  if (!meta || !window.ZCurveCdsSkew) {
    return { available: false, count: 0, required };
  }
  const count = window.ZCurveCdsSkew.cdsGenes(
    meta.features || [],
    meta.length,
    { format: 'plotter' }
  ).length;
  return { available: count >= required, count, required };
}

function syncCdsSkewOptions() {
  const availability = plotter.cdsSkew;
  for (const select of document.querySelectorAll('.track-component')) {
    const option = select.querySelector('option[value="5"]');
    if (!option) continue;
    option.disabled = !availability.available;
    option.textContent = availability.available
      ? 'CDS Skew'
      : 'CDS Skew (unavailable)';
    option.title = availability.available
      ? 'CDS orientation curve'
      : 'Requires at least ' + availability.required + ' CDS records; this sequence has ' +
        availability.count;
  }
}

function islandDefaultsFor(component) {
  return component === 2 || component === 6
    ? ISLAND_DEFAULTS.profile
    : ISLAND_DEFAULTS.standard;
}

function addTrack(component = 0, prime = false) {
  if (component === 5 && !plotter.cdsSkew.available) component = 0;
  const islandDefaults = islandDefaultsFor(component);
  const track = {
    key: ++plotter.sequence,
    slot: nextSlot(),
    component,
    prime,
    flip: false,
    island: {
      window: islandDefaults.window,
      sigma: islandDefaults.sigma,
      minR: islandDefaults.minR,
      result: [],
      visible: true,
      calculated: false,
      request: 0,
      kind: null
    },
    values: null,
    stats: null,
    extrema: null,
    visible: true
  };
  buildTrack(track);
  plotter.tracks.push(track);
  syncCdsSkewOptions();
  renderLegend();
  return track;
}

function buildTrack(track) {
  const element = document.createElement('article');
  element.className = 'track';
  element.innerHTML = trackTemplate(track);
  track.element = element;

  const dot = element.querySelector('.track-dot');
  dot.style.background = COLORS[track.slot % COLORS.length];

  element.querySelector('.track-component').value = String(track.component);
  element.querySelector('.track-prime').checked = track.prime;
  element.querySelector('.track-flip').checked = track.flip;

  const summary = element.querySelector('.track-summary');

  element.querySelector('.track-remove').addEventListener('click', () => removeTrack(track));

  element.querySelector('.track-component').addEventListener('change', (event) => {
    track.component = Number(event.target.value);
    if (COMPONENTS[track.component].defaultPrime) {
      track.prime = true;
      element.querySelector('.track-prime').checked = true;
    }
    Object.assign(track.island, islandDefaultsFor(track.component));
    for (const [name, value] of [
      ['island-window', track.island.window],
      ['island-sigma', track.island.sigma],
      ['island-minr', track.island.minR]
    ]) {
      setFieldValue(element, name, value);
    }
    discardIslandResults(track);
    refreshTrack(track).catch((error) => setStatus(error.message, true));
  });
  element.querySelector('.track-prime').addEventListener('change', (event) => {
    track.prime = event.target.checked;
    discardIslandResults(track);
    refreshTrack(track).catch((error) => setStatus(error.message, true));
  });
  element.querySelector('.track-flip').addEventListener('change', (event) => {
    setTrackFlip(track, event.target.checked);
  });
  element.querySelector('.track-rotate-min').addEventListener('click', () => {
    rotateToTrackExtremum(track, 'min').catch((error) =>
      setStatus(error.message, true)
    );
  });
  element.querySelector('.track-rotate-max').addEventListener('click', () => {
    rotateToTrackExtremum(track, 'max').catch((error) =>
      setStatus(error.message, true)
    );
  });

  // logarithmic island window
  wireNumberField(element, track, 'island-window', {
    get: () => track.island.window,
    set: (value) => {
      track.island.window = value;
    },
    logarithmic: true,
    min: 10,
    max: 100000
  });
  // bounded linear parameters
  wireNumberField(element, track, 'island-sigma', {
    get: () => track.island.sigma,
    set: (value) => {
      track.island.sigma = value;
    },
    min: 1,
    max: 3,
    decimals: 1
  });
  wireNumberField(element, track, 'island-minr', {
    get: () => track.island.minR,
    set: (value) => {
      track.island.minR = value;
    },
    min: 0,
    max: 1,
    decimals: 3
  });
  element.querySelector('.island-run').addEventListener('click', () => {
    findIslands(track).catch((error) => {
      summary.textContent = error.message;
      summary.classList.add('error');
    });
  });
  element.querySelector('.island-clean').addEventListener('click', () => {
    clearIslandResults(track);
  });
  const empty = $('tracks-empty');
  if (empty) empty.remove();
  $('tracks').append(element);

  for (const [name, value] of [
    ['island-window', track.island.window],
    ['island-sigma', track.island.sigma],
    ['island-minr', track.island.minR]
  ]) {
    setFieldValue(element, name, value);
  }
}

// Wires one slider + number pair.  A typed value is validated before it is
// accepted; a slider move always produces a valid value.
function wireNumberField(element, track, name, options) {
  const range = element.querySelector('.' + name + '-range');
  const number = element.querySelector('.' + name + '-number');
  const label = element.querySelector('.' + name + '-value');

  const mark = (ok, message) => {
    number.classList.toggle('invalid', !ok);
    number.title = ok ? '' : message;
    label.classList.toggle('invalid', !ok);
    if (!ok) setStatus(message, true);
  };

  range.addEventListener('input', () => {
    const value = options.logarithmic
      ? ZSlider.logToValue(range.value, options.min, options.max)
      : Number(range.value);
    options.set(value);
    setFieldValue(element, name, value);
    mark(true);
  });

  const commit = () => {
    const parsed = ZSlider.parseSize(number.value, {
      min: options.min,
      max: options.max,
      integer: !options.decimals,
      name: name.split('-').pop()
    });
    if (!parsed.ok) {
      mark(false, parsed.error);
      return;
    }
    const value = options.decimals ? Number(parsed.value.toFixed(options.decimals)) : parsed.value;
    options.set(value);
    setFieldValue(element, name, value);
    mark(true);
  };
  number.addEventListener('change', commit);
  number.addEventListener('blur', commit);
}

function setFieldValue(element, name, value) {
  const range = element.querySelector('.' + name + '-range');
  const number = element.querySelector('.' + name + '-number');
  const label = element.querySelector('.' + name + '-value');
  const logarithmic = range.max === String(ZSlider.STEPS);
  if (logarithmic) {
    range.value = String(ZSlider.valueToLog(value, Number(number.min), Number(number.max)));
  } else {
    range.value = String(value);
  }
  number.value = String(value);
  label.textContent = String(value);
}

function removeTrack(track) {
  track.element.remove();
  plotter.tracks = plotter.tracks.filter((other) => other !== track);
  renderLegend();
  if (plotter.tracks.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.id = 'tracks-empty';
    empty.textContent = 'No tracks left; add one to draw a curve';
    $('tracks').append(empty);
  }
  draw();
}

function islandKindFor(component, flip) {
  const kinds = [
    ['Purine-rich', 'Pyrimidine-rich'],
    ['Amino-rich', 'Keto-rich'],
    ['AT-rich', 'GC-rich'],
    ['A-rich', 'T-rich'],
    ['G-rich', 'C-rich'],
    ['Forward-CDS', 'Reverse-CDS']
  ];
  const pair = kinds[component] || ['Forward-strand island', 'Reverse-strand island'];
  return flip ? pair[1] : pair[0];
}

function setTrackFlip(track, flip) {
  track.flip = Boolean(flip);
  track.element.querySelector('.track-flip').checked = track.flip;
  track.extrema = null;
  discardIslandResults(track);
  track.element.querySelector('.track-summary').textContent =
    track.flip ? 'Flipped: search finds falling stretches' : 'Not flipped';
  updateTrackExtremaControls(track);
  draw();
}

function plotterOriginMarkers() {
  if (plotter.record && Array.isArray(plotter.record.origins)) {
    return plotter.record.origins.map((origin) => ({
      ...origin,
      source: Object.prototype.hasOwnProperty.call(ORIGIN_SOURCES, origin.source)
        ? origin.source
        : 'genbank'
    }));
  }
  if (!plotter.meta || !Array.isArray(plotter.meta.features)) return [];
  return plotter.meta.features
    .filter((feature) => String(feature.type || '').toLowerCase() === 'rep_origin')
    .map((feature) => {
      const length = plotter.meta.length || 1;
      const start = Number(feature.start);
      let end = Number(feature.end);
      if (end < start) end += length;
      return {
        ...feature,
        source: 'genbank',
        position: ((start + (end - start) / 2) % length + length) % length
      };
    });
}

function originMarkerLabel(origin, index, count) {
  const base = ORIGIN_SOURCES[origin.source].label;
  return count === 1 ? base : base + ' ' + (index + 1);
}

function renderLegend() {
  const legend = $('legend');
  if (!legend) return;
  legend.replaceChildren();
  for (const track of plotter.tracks) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'legend-chip' + (track.visible ? '' : ' is-hidden');
    chip.setAttribute('aria-pressed', String(track.visible));
    chip.title = track.visible ? 'Hide this curve' : 'Show this curve';
    const dot = document.createElement('span');
    dot.className = 'track-dot';
    dot.style.background = COLORS[track.slot % COLORS.length];
    const text = document.createElement('span');
    text.textContent = 'Track ' + track.key + ' · ' + COMPONENTS[track.component].label;
    chip.append(dot, text);
    chip.addEventListener('click', () => {
      track.visible = !track.visible;
      renderLegend();
      draw();
    });
    legend.append(chip);

    if (track.island.result.length) {
      const visible = track.island.visible !== false;
      const kind = track.island.kind || islandKindFor(track.component, track.flip);
      const islandChip = document.createElement('button');
      islandChip.type = 'button';
      islandChip.className = 'legend-chip island-legend' + (visible ? '' : ' is-hidden');
      islandChip.setAttribute('aria-pressed', String(visible));
      islandChip.title = visible ? 'Hide these regions' : 'Show these regions';
      const swatch = document.createElement('span');
      swatch.className = 'island-swatch';
      swatch.style.background = hexToRgba(COLORS[track.slot % COLORS.length], 0.18);
      swatch.style.borderColor = COLORS[track.slot % COLORS.length];
      const label = document.createElement('span');
      label.textContent =
        'Track ' + track.key + ' · ' + kind + ' · ' +
        numberFormat.format(track.island.result.length);
      islandChip.append(swatch, label);
      islandChip.addEventListener('click', () => {
        track.island.visible = !visible;
        renderLegend();
        draw();
      });
      legend.append(islandChip);
    }
  }
  if (plotter.points) {
    for (const point of [
      { kind: 'pORI', position: plotter.points.pORI },
      { kind: 'pTER', position: plotter.points.pTER }
    ]) {
      const visible = plotter.pointVisible[point.kind] !== false;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'legend-chip vpoint-legend ' +
        (point.kind === 'pORI' ? 'vpoint-ori' : 'vpoint-ter') +
        (visible ? '' : ' is-hidden');
      chip.setAttribute('aria-pressed', String(visible));
      chip.title = visible ? 'Hide this marker' : 'Show this marker';
      const mark = document.createElement('span');
      mark.className = 'vpoint-dot';
      const text = document.createElement('span');
      text.textContent =
        point.kind + ' (' + plotter.points.source + ') · ' +
        numberFormat.format(point.position + 1) + ' bp';
      chip.append(mark, text);
      chip.addEventListener('click', () => {
        plotter.pointVisible[point.kind] = !plotter.pointVisible[point.kind];
        renderLegend();
        draw();
      });
      legend.append(chip);
    }
  }
  const origins = plotterOriginMarkers();
  for (const source of ['genbank', 'doric', 'orifinderarch']) {
    const count = origins.filter((origin) => origin.source === source).length;
    if (!count) continue;
    const visible = plotter.originVisible[source] !== false;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'legend-chip vpoint-legend origin-legend origin-' + source +
      (visible ? '' : ' is-hidden');
    chip.setAttribute('aria-pressed', String(visible));
    chip.title = visible
      ? 'Hide ' + ORIGIN_SOURCES[source].name + ' origin markers'
      : 'Show ' + ORIGIN_SOURCES[source].name + ' origin markers';
    const mark = document.createElement('span');
    mark.className = 'vpoint-dot';
    const text = document.createElement('span');
    text.textContent =
      (source === 'genbank'
        ? 'ORI (GenBank/RefSeq)'
        : ORIGIN_SOURCES[source].name) + ' · ' + count +
      (count === 1 ? ' marker' : ' markers');
    chip.append(mark, text);
    chip.addEventListener('click', () => {
      plotter.originVisible[source] = plotter.originVisible[source] === false;
      renderLegend();
      draw();
    });
    legend.append(chip);
  }
}

// A freshly opened sequence starts with its three Z-curve components side by
// side: RY and MK as they are, WS primed.
function seedTracks() {
  for (const track of plotter.tracks) {
    track.element.remove();
  }
  plotter.tracks = [];
  plotter.sequence = 0;
  addTrack(0);
  addTrack(1);
  addTrack(2, true);
  renderLegend();
}

async function refreshTrack(track) {
  if (!plotter.session) return;
  if (track.component === 5 && !plotter.cdsSkew.available) {
    throw new Error(
      'CDS Skew is unavailable: at least ' + plotter.cdsSkew.required +
        ' CDS records are required'
    );
  }
  const generation = plotter.generation;
  const summary = track.element.querySelector('.track-summary');
  track.values = null;
  track.stats = null;
  track.extrema = null;
  updateTrackExtremaControls(track);
  summary.textContent = 'Loading…';
  summary.classList.remove('error');
  try {
    const { values, stats } = await plotter.session.curve(track.component, track.prime);
    if (generation !== plotter.generation) return;  // cleaned or reloaded meanwhile
    track.values = values;
    track.stats = stats;
    track.extrema = null;
    updateTrackExtremaControls(track);
    if (!plotter.view) {
      plotter.view = { start: 0, end: track.stats.length };
      updateViewLabel();
    }
    summary.textContent =
      'End ' + numberFormat.format(track.stats.end) +
      ' · min ' + numberFormat.format(track.stats.min) +
      ' · max ' + numberFormat.format(track.stats.max);
    summary.classList.remove('error');
  } catch (error) {
    if (generation !== plotter.generation) return;
    track.values = null;
    track.stats = null;
    track.extrema = null;
    updateTrackExtremaControls(track);
    summary.textContent = error.message;
    summary.classList.add('error');
    renderLegend();
    draw();
    throw error;
  }
  renderLegend();
  draw();
}

async function findIslands(track) {
  const summary = track.element.querySelector('.track-summary');
  if (!plotter.session) throw new Error('Load a sequence first');
  if (!track.values) throw new Error('This track has no curve yet');
  if (track.island.window > track.values.length) {
    throw new Error('The window must be at most ' + numberFormat.format(track.values.length));
  }
  const generation = plotter.generation;
  const request = ++track.island.request;
  const component = track.component;
  const flip = track.flip;
  summary.textContent = 'Finding islands…';
  summary.classList.remove('error');
  const result = await plotter.session.island({
    component,
    prime: track.prime,
    flip,
    window: track.island.window,
    sigma: track.island.sigma,
    minR: track.island.minR
  });
  if (generation !== plotter.generation || request !== track.island.request) return;
  track.island.result = result.islands;
  track.island.visible = true;
  track.island.calculated = true;
  track.island.kind = islandKindFor(component, flip);
  renderTrackResults(track);
  renderLegend();
  draw();
  summary.textContent = result.islands.length + (track.flip ? ' falling island(s)' : ' island(s)') +
    ' · window ' + numberFormat.format(track.island.window) + ' · sigma ' + track.island.sigma +
    ' · min r ' + track.island.minR;
  track.element.querySelector('.track-results').open = true;
}

function discardIslandResults(track) {
  track.island.request++;
  track.island.result = [];
  track.island.visible = true;
  track.island.calculated = false;
  track.island.kind = null;
  renderTrackResults(track);
  renderLegend();
}

function clearIslandResults(track) {
  discardIslandResults(track);
  const summary = track.element.querySelector('.track-summary');
  summary.textContent = 'Island results cleared';
  summary.classList.remove('error');
  track.element.querySelector('.track-results').open = false;
  draw();
}

function renderTrackResults(track) {
  const length = track.values ? track.values.length : 0;
  fillTable(
    track.element.querySelector('.islands-table'),
    track.island.result.map((island) => [
      numberFormat.format(island.start),
      // a ring symbol on the end that continues from position 0
      numberFormat.format(island.end) + (island.end > length ? ' \u21ba' : ''),
      numberFormat.format(island.end - island.start),
      formatFraction(island.gc),
      formatSigned(island.gcSkew),
      formatSigned(island.atSkew),
      island.slope.toFixed(4)
    ])
  );
  track.element.querySelector('.islands-count').textContent = track.island.result.length;
}

/* ------------------------------------------------------------------- canvas */

// A flipped track is drawn upside down, and its island finder ran on -values, so
// everything the page shows uses the same effective value.
function trackValue(track, index) {
  const value = track.values[index];
  return track.flip ? -value : value;
}

function trackExtrema(track) {
  if (track.extrema) return track.extrema;
  if (!track.values || !track.values.length) return null;
  let min = null;
  let max = null;
  for (let index = 0; index < track.values.length; index++) {
    const value = trackValue(track, index);
    if (!Number.isFinite(value)) continue;
    if (!min || value < min.value) min = { index, value };
    if (!max || value > max.value) max = { index, value };
  }
  track.extrema = min && max ? { min, max } : null;
  return track.extrema;
}

function updateTrackExtremaControls(track) {
  const minButton = track.element.querySelector('.track-rotate-min');
  const maxButton = track.element.querySelector('.track-rotate-max');
  if (!minButton || !maxButton) return;
  const extrema = trackExtrema(track);
  const distinct = Boolean(
    extrema && extrema.min.value !== extrema.max.value
  );
  for (const [button, kind] of [
    [minButton, 'minimum'],
    [maxButton, 'maximum']
  ]) {
    button.disabled = !distinct;
    button.title = distinct
      ? 'Rotate the sequence so its track ' + kind + ' becomes base 1'
      : 'This curve has no distinct ' + kind;
  }
}

function visibleRange() {
  const first = plotter.tracks.find((track) => track.values);
  if (!first || !plotter.view) return null;
  const start = Math.max(0, Math.floor(plotter.view.start));
  const end = Math.min(first.values.length, Math.ceil(plotter.view.end));
  return end > start ? { start, end } : null;
}

function hasVisibleCdsSkew() {
  return plotter.tracks.some(
    (track) => track.component === 5 && track.values && track.visible
  );
}

function isIndependentTrack(track) {
  const name = COMPONENTS[track.component] && COMPONENTS[track.component].name;
  return (
    name === 'CDS' ||
    name === 'CpG' ||
    (name === 'z' && !hasVisibleCdsSkew())
  );
}

function visibleIndependentTracks() {
  return plotter.tracks.filter(
    (track) => isIndependentTrack(track) && track.values && track.visible
  );
}

function independentAxisLabel(track) {
  if (track.component === 2 && track.prime) return 'GC profile';
  return COMPONENTS[track.component] ? COMPONENTS[track.component].label : '';
}

function plotRightPad() {
  return visibleIndependentTracks().length ? 78 : PAD.right;
}

// One Y scale for each family of values: composition curves share the left
// axis, while CDS Skew uses a count scale on the right.
function unionRange(range, tracks = plotter.tracks) {
  let min = Infinity;
  let max = -Infinity;
  for (const track of tracks) {
    if (!track.values || !track.visible) continue;
    const step = Math.max(1, Math.floor((range.end - range.start) / 20000));
    for (let i = range.start; i < range.end; i += step) {
      const value = trackValue(track, i);
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
  if (min === max) return { min: min - 1, max: max + 1 };
  const margin = (max - min) * 0.08;
  return { min: min - margin, max: max + margin };
}

function niceTicks(min, max, count) {
  const span = max - min;
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const scaled = rough / power;
  let step = (scaled >= 5 ? 5 : scaled >= 2 ? 2 : 1) * power;
  while (span / step > count * 2) step *= 2;
  const ticks = [];
  for (let value = Math.ceil(min / step) * step; value <= max + step * 0.5; value += step) {
    ticks.push(value);
  }
  return ticks;
}

// A 3 Mbase curve takes a few milliseconds to decimate, so hovering asks for one
// frame at most instead of redrawing on every mouse event.
let drawQueued = false;

function scheduleDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}

// redraw timings, so the cost of a zoom or a pan can be measured instead of
// guessed at: window.__zcurveProfile
const profile = { draws: 0, last: 0, total: 0, max: 0, points: 0 };
window.__zcurveProfile = profile;

function draw() {
  const started = performance.now();
  try {
    drawInner();
  } finally {
    const elapsed = performance.now() - started;
    profile.draws++;
    profile.last = elapsed;
    profile.total += elapsed;
    if (elapsed > profile.max) profile.max = elapsed;
  }
}

function drawInner() {
  if (!plotContext) return;
  const canvas = plotCanvas;
  const ratio = drawingPixelRatio();
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = plotContext;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const range = visibleRange();
  const empty = $('plot-empty');
  if (!range) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;

  const rightPad = plotRightPad();
  const plotRight = width - rightPad;
  const plotWidth = plotRight - PAD.left;
  const plotHeight = height - PAD.top - PAD.bottom;
  const compositionTracks = plotter.tracks.filter(
    (track) => track.values && track.visible && !isIndependentTrack(track)
  );
  const independentTracks = visibleIndependentTracks();
  const { min, max } = unionRange(range, compositionTracks);
  const independentRange = unionRange(range, independentTracks);
  const xOf = (index) =>
    PAD.left + ((index - range.start) / Math.max(1, range.end - range.start)) * plotWidth;
  // Each curve arrives already negated when its track is flipped, so both
  // scales always map a larger value upwards.
  const yOf = (value) => {
    const t = (value - min) / (max - min);
    return PAD.top + (1 - t) * plotHeight;
  };
  const yOfIndependent = (value) => {
    const t = (value - independentRange.min) / (independentRange.max - independentRange.min);
    return PAD.top + (1 - t) * plotHeight;
  };
  const independentColour = independentTracks.length
    ? COLORS[independentTracks[0].slot % COLORS.length]
    : '#c2255c';
  const independentLabels = [...new Set(
    independentTracks.map(independentAxisLabel).filter(Boolean)
  )];

  context.font = '12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  context.lineWidth = 1;

  // ---- the value axis: grid, ticks, labels, and a line at zero
  const yTicks = niceTicks(min, max, 6);
  const yStep = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1;
  for (const value of yTicks) {
    const y = Math.round(yOf(value)) + 0.5;
    context.strokeStyle = '#f1f3f5';
    context.beginPath();
    context.moveTo(PAD.left, y);
    context.lineTo(plotRight, y);
    context.stroke();

    context.strokeStyle = '#ced4da';
    context.beginPath();
    context.moveTo(PAD.left - 5, y);
    context.lineTo(PAD.left, y);
    context.stroke();

    context.fillStyle = '#868e96';
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    context.fillText(formatAxisValue(value, yStep), PAD.left - 11, y);
  }

  if (min < 0 && max > 0) {
    const zero = Math.round(yOf(0)) + 0.5;
    context.strokeStyle = '#adb5bd';
    context.beginPath();
    context.moveTo(PAD.left, zero);
    context.lineTo(plotRight, zero);
    context.stroke();
  }

  if (independentTracks.length) {
    const independentTicks = niceTicks(independentRange.min, independentRange.max, 6);
    const independentStep =
      independentTicks.length > 1 ? independentTicks[1] - independentTicks[0] : 1;
    for (const value of independentTicks) {
      const y = Math.round(yOfIndependent(value)) + 0.5;
      context.strokeStyle = independentColour;
      context.beginPath();
      context.moveTo(plotRight, y);
      context.lineTo(plotRight + 5, y);
      context.stroke();

      context.fillStyle = independentColour;
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      context.fillText(formatAxisValue(value, independentStep), plotRight + 9, y);
    }
    if (independentRange.min < 0 && independentRange.max > 0) {
      const zero = Math.round(yOfIndependent(0)) + 0.5;
      context.strokeStyle = hexToRgba(independentColour, 0.45);
      context.setLineDash([4, 4]);
      context.beginPath();
      context.moveTo(PAD.left, zero);
      context.lineTo(plotRight, zero);
      context.stroke();
      context.setLineDash([]);
    }
  }

  // ---- the base axis: round positions, ticks, labels
  const xTicks = niceTicks(range.start, range.end, Math.max(3, Math.round(plotWidth / 120)));
  const xStep = xTicks.length > 1 ? xTicks[1] - xTicks[0] : 1;
  if (plotter.rotation && plotter.meta) {
    const boundary =
      (plotter.meta.length - plotter.rotation.offset) % plotter.meta.length;
    if (boundary > range.start && boundary < range.end) {
      xTicks.push(boundary);
      xTicks.sort((left, right) => left - right);
    }
  }
  const drawn = new Set();
  for (const raw of xTicks) {
    const value = raw >= range.end
      ? Math.max(range.start, range.end - 1)
      : Math.floor(raw);
    if (value < range.start || value > range.end || drawn.has(value)) continue;
    drawn.add(value);

    const x = Math.round(xOf(value)) + 0.5;
    context.strokeStyle = '#f1f3f5';
    context.beginPath();
    context.moveTo(x, PAD.top);
    context.lineTo(x, PAD.top + plotHeight);
    context.stroke();

    context.strokeStyle = '#ced4da';
    context.beginPath();
    context.moveTo(x, PAD.top + plotHeight);
    context.lineTo(x, PAD.top + plotHeight + 5);
    context.stroke();

    context.fillStyle = '#868e96';
    context.textAlign = 'center';
    context.textBaseline = 'top';
    if (x < PAD.left + 24) context.textAlign = 'left';
    else if (x > plotRight - 24) context.textAlign = 'right';
    const coordinate = displayedCoordinate(value);
    context.fillText(
      formatAxisPosition(coordinate === null ? value : coordinate, xStep),
      x,
      PAD.top + plotHeight + 10
    );
  }

  // ---- the axes themselves
  context.strokeStyle = '#adb5bd';
  context.beginPath();
  context.moveTo(PAD.left + 0.5, PAD.top - 4);
  context.lineTo(PAD.left + 0.5, PAD.top + plotHeight + 0.5);
  context.lineTo(plotRight, PAD.top + plotHeight + 0.5);
  if (independentTracks.length) {
    context.moveTo(plotRight + 0.5, PAD.top - 4);
    context.lineTo(plotRight + 0.5, PAD.top + plotHeight + 0.5);
  }
  context.stroke();

  // ---- axis titles
  context.fillStyle = '#868e96';
  context.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  context.save();
  context.translate(16, PAD.top + plotHeight / 2);
  context.rotate(-Math.PI / 2);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText('Component value', 0, 0);
  context.restore();
  if (independentTracks.length) {
    context.save();
    context.translate(width - 10, PAD.top + plotHeight / 2);
    context.rotate(Math.PI / 2);
    context.fillStyle = independentColour;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(independentLabels.join(' / '), 0, 0);
    context.restore();
  }

  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillText(
    plotter.rotation ? 'Original base position (bp)' : 'Base position (bp)',
    PAD.left + plotWidth / 2,
    height - 8
  );

  // islands first, under every curve; a wrapping island is drawn twice
  for (const track of plotter.tracks) {
    if (!track.visible || track.island.visible === false) continue;
    const color = COLORS[track.slot % COLORS.length];
    for (const island of track.island.result) {
      for (const [from, to] of islandSegments(island, track.values.length)) {
        const left = Math.max(range.start, from);
        const right = Math.min(range.end, to);
        if (right <= left) continue;
        const x = xOf(left);
        const w = Math.max(1, xOf(right) - x);
        context.fillStyle = hexToRgba(color, 0.09);
        context.fillRect(x, PAD.top, w, plotHeight);
        if (w > 6) {
          context.strokeStyle = hexToRgba(color, 0.5);
          context.setLineDash([4, 4]);
          context.beginPath();
          context.moveTo(x, PAD.top);
          context.lineTo(x, PAD.top + plotHeight);
          context.moveTo(x + w, PAD.top);
          context.lineTo(x + w, PAD.top + plotHeight);
          context.stroke();
          context.setLineDash([]);
        }
      }
    }
  }

  // The curves are drawn the way the database preview draws them: a faint
  // envelope for the spread inside each pixel column, then a crisp line through
  // the middle of that spread. The envelope alone reads as hatching; the line
  // alone hides how much the column actually moves.
  const columns = Math.max(1, Math.floor(plotWidth * ratio));
  const SAMPLES_PER_COLUMN = 32;
  const span = range.end - range.start;
  const columnShape = (track, column) => {
    const from = range.start + Math.floor((span * column) / columns);
    const to = Math.max(from + 1, range.start + Math.floor((span * (column + 1)) / columns));
    const stop = Math.min(to, range.end);
    if (stop <= from) return null;

    let low = Infinity;
    let high = -Infinity;
    // A column can span millions of bases, and the screen cannot show more than
    // one pixel of it: sample at most SAMPLES bases per column instead of every
    // base, which is what made a whole-genome redraw take seconds.
    const step = Math.max(1, Math.floor((stop - from) / SAMPLES_PER_COLUMN));
    profile.points += Math.ceil((stop - from) / step);
    for (let i = from; i < stop; i += step) {
      const value = trackValue(track, i);
      if (value < low) low = value;
      if (value > high) high = value;
    }
    // the last base of the column always counts, so the envelope closes
    const last = trackValue(track, stop - 1);
    if (last < low) low = last;
    if (last > high) high = last;
    if (!Number.isFinite(low)) return null;

    const middle = trackValue(track, Math.min(stop - 1, from + Math.floor((stop - from) / 2)));
    return { low, high, sample: Number.isFinite(middle) ? middle : last };
  };

  context.save();
  context.beginPath();
  context.rect(PAD.left, PAD.top, plotWidth, plotHeight);
  context.clip();

  for (const track of plotter.tracks) {
    if (!track.values || !track.visible) continue;
    const colour = COLORS[track.slot % COLORS.length];
    const valueY = isIndependentTrack(track) ? yOfIndependent : yOf;
    const shapes = new Array(columns);
    for (let column = 0; column < columns; column++) {
      shapes[column] = columnShape(track, column);
    }

    // the spread, one hairline per column
    context.strokeStyle = hexToRgba(colour, 0.3);
    context.lineWidth = 1;
    context.beginPath();
    for (let column = 0; column < columns; column++) {
      const shape = shapes[column];
      if (!shape) continue;
    const x = PAD.left + ((column + 0.5) / columns) * plotWidth;
      context.moveTo(x, valueY(shape.high));
      context.lineTo(x, valueY(shape.low));
    }
    context.stroke();

    // the line through the middle of that spread
    context.strokeStyle = colour;
    context.lineWidth = 1.6;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.beginPath();
    let started = false;
    for (let column = 0; column < columns; column++) {
      const shape = shapes[column];
      if (!shape) {
        started = false;
        continue;
      }
    const x = PAD.left + ((column + 0.5) / columns) * plotWidth;
      const y = valueY(shape.sample);
      if (started) context.lineTo(x, y);
      else {
        context.moveTo(x, y);
        started = true;
      }
    }
    context.stroke();
  }
  context.restore();

  drawTrackExtrema(context, xOf, yOf, yOfIndependent, range, plotRight);
  drawVPoints(context, xOf, range, plotHeight);
  drawOriginAnnotations(context, xOf, range, plotHeight);

  drawFeatures();
}

function drawOriginAnnotations(context, xOf, range, plotHeight) {
  const origins = plotterOriginMarkers();
  if (!origins.length) return;
  const length = plotter.record?.sequence.length || plotter.meta?.length || 0;
  if (!length) return;
  const labels = [];
  const visible = origins.filter(
    (origin) => plotter.originVisible[origin.source] !== false
  );
  const totals = visible.reduce((counts, origin) => {
    counts[origin.source] = (counts[origin.source] || 0) + 1;
    return counts;
  }, {});
  const seen = {};
  visible.forEach((origin) => {
    const start = Number(origin.start);
    const end = Number(origin.end);
    const position = Number.isFinite(origin.position)
      ? origin.position
      : Number.isFinite(start) && Number.isFinite(end)
        ? ((start + end) / 2) % length
        : NaN;
    if (!Number.isFinite(position)) return;
    if (position < range.start || position >= range.end) return;
    const index = seen[origin.source] || 0;
    seen[origin.source] = index + 1;
    const x = Math.round(xOf(position)) + 0.5;
    const style = ORIGIN_SOURCES[origin.source];
    const label = originMarkerLabel(origin, index, totals[origin.source]);
    context.save();
    context.strokeStyle = style.colour;
    context.lineWidth = 1.5;
    if (origin.source === 'orifinderarch') context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(x, PAD.top);
    context.lineTo(x, PAD.top + plotHeight);
    context.stroke();
    context.setLineDash([]);
    labels.push({ x, label, colour: style.colour });
    context.restore();
  });

  context.save();
  context.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  labels.forEach((item, index) => {
    const width = context.measureText(item.label).width + 12;
    let left = item.x + 4;
    if (left + width > plotCanvas.clientWidth - plotRightPad()) {
      left = item.x - width - 4;
    }
    left = Math.max(PAD.left + 3, left);
    const top = PAD.top + plotHeight - 25 - (index % 3) * 20;
    context.fillStyle = 'rgba(255, 255, 255, 0.94)';
    context.fillRect(left, top, width, 18);
    context.strokeStyle = item.colour;
    context.lineWidth = 1;
    context.strokeRect(left + 0.5, top + 0.5, width - 1, 17);
    context.fillStyle = item.colour;
    context.fillText(item.label, left + 6, top + 9);
  });
  context.restore();
}

function prepareOriginMarkers(record) {
  if (!record || (Array.isArray(record.origins) && record.origins.length)) return record;
  const length = record.sequence?.length || 0;
  if (!length || !Array.isArray(record.features)) return record;
  const origins = record.features
    .filter((feature) => String(feature.type || '').toLowerCase() === 'rep_origin')
    .map((feature) => {
      const start = Number(feature.start);
      let end = Number(feature.end);
      if (end < start) end += length;
      return {
        ...feature,
        source: 'genbank',
        position: ((start + (end - start) / 2) % length + length) % length
      };
    });
  return origins.length ? { ...record, origins } : record;
}

function drawTrackExtrema(context, xOf, yOf, yOfIndependent, range, plotRight) {
  const labels = [];
  for (const track of plotter.tracks) {
    if (!track.visible || !track.values) continue;
    const extrema = trackExtrema(track);
    if (!extrema) continue;
    const valueY = isIndependentTrack(track) ? yOfIndependent : yOf;
    const same =
      extrema.min.index === extrema.max.index &&
      extrema.min.value === extrema.max.value;
    const points = same
      ? [{ index: extrema.min.index, value: extrema.min.value, kind: 'min/max' }]
      : [
          { ...extrema.min, kind: 'min' },
          { ...extrema.max, kind: 'max' }
        ];
    for (const point of points) {
      if (point.index < range.start || point.index >= range.end) continue;
      const x = xOf(point.index);
      const y = valueY(point.value);
      const colour = COLORS[track.slot % COLORS.length];

      context.save();
      context.fillStyle = '#ffffff';
      context.strokeStyle = colour;
      context.lineWidth = 2;
      context.beginPath();
      context.arc(x, y, 5, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      context.fillStyle = colour;
      context.beginPath();
      context.arc(x, y, 2, 0, Math.PI * 2);
      context.fill();
      context.restore();

      labels.push({
        x,
        y,
        colour,
        text: 'T' + track.key + ' ' + point.kind,
        above: point.kind !== 'min'
      });
    }
  }

  context.save();
  context.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  context.textBaseline = 'middle';
  for (const label of labels) {
    const width = context.measureText(label.text).width + 8;
    let left = label.x + 7;
    if (left + width > plotRight - 2) left = label.x - width - 7;
    left = Math.max(PAD.left + 2, left);
    let top = label.y + (label.above ? -17 : 17);
    top = Math.max(PAD.top + 7, Math.min(PAD.top + plotCanvas.clientHeight - 62, top));
    context.fillStyle = 'rgba(255, 255, 255, 0.86)';
    context.fillRect(left, top - 7, width, 14);
    context.fillStyle = label.colour;
    context.textAlign = 'left';
    context.fillText(label.text, left + 4, top);
  }
  context.restore();
}

function drawVPoints(context, xOf, range, plotHeight) {
  if (!plotter.points) return;
  const points = [
    { kind: 'pORI', position: plotter.points.pORI, colour: '#0b7285' },
    { kind: 'pTER', position: plotter.points.pTER, colour: '#9c36b5' }
  ];
  let previousX = null;
  let previousTop = null;
  for (const point of points) {
    if (plotter.pointVisible[point.kind] === false) continue;
    if (!Number.isInteger(point.position)) continue;
    if (point.position < range.start || point.position >= range.end) continue;
    const x = Math.round(xOf(point.position)) + 0.5;
    context.save();
    context.strokeStyle = point.colour;
    context.lineWidth = 1.5;
    context.setLineDash(point.kind === 'pORI' ? [] : [7, 5]);
    context.beginPath();
    context.moveTo(x, PAD.top);
    context.lineTo(x, PAD.top + plotHeight);
    context.stroke();
    context.setLineDash([]);

    context.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const width = context.measureText(point.kind).width + 12;
    let left = x + 4;
    if (left + width > plotCanvas.clientWidth - plotRightPad()) left = x - width - 4;
    left = Math.max(PAD.left + 3, left);
    let top = PAD.top + 7;
    if (previousX !== null && Math.abs(x - previousX) < width + 8) {
      top = previousTop + 20;
    }
    context.fillStyle = 'rgba(255, 255, 255, 0.94)';
    context.fillRect(left, top, width, 18);
    context.strokeStyle = point.colour;
    context.lineWidth = 1;
    context.strokeRect(left + 0.5, top + 0.5, width - 1, 17);
    context.fillStyle = point.colour;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText(point.kind, left + 6, top + 9);
    context.restore();
    previousX = x;
    previousTop = top;
  }
}

// The sequence is circular, so an island or a feature may run past the end; it
// is then drawn in two pieces, the second one starting at 0.
function wrappedSegments(start, end, length) {
  if (!length || end <= length) {
    return [[start, end]];
  }
  const segments = [[start, length]];
  if (end - length > 0) {
    segments.push([0, end - length]);
  }
  return segments;
}

function islandSegments(island, length) {
  return wrappedSegments(island.start, island.end, length);
}

function hexToRgba(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
}

function indexAt(clientX) {
  const rect = plotCanvas.getBoundingClientRect();
  const range = visibleRange();
  if (!range) return null;
  const plotWidth = rect.width - PAD.left - plotRightPad();
  const ratio = (clientX - rect.left - PAD.left) / plotWidth;
  if (ratio < 0 || ratio > 1) return null;
  return Math.min(
    range.end - 1,
    Math.max(range.start, Math.round(range.start + ratio * (range.end - range.start)))
  );
}

function plotOverlayMetrics() {
  const rect = plotCanvas.getBoundingClientRect();
  return {
    rect,
    top: PAD.top,
    height: Math.max(0, rect.height - PAD.top - PAD.bottom),
    plotWidth: Math.max(1, rect.width - PAD.left - plotRightPad())
  };
}

function showPlotHover(index) {
  const line = $('plot-hover-line');
  const range = visibleRange();
  if (!line || !range) return hidePlotHover();
  const metrics = plotOverlayMetrics();
  const x =
    PAD.left +
    ((index - range.start) / Math.max(1, range.end - range.start)) * metrics.plotWidth;
  line.style.left = Math.round(x) + 'px';
  line.style.top = metrics.top + 'px';
  line.style.height = metrics.height + 'px';
  line.hidden = false;
}

function hidePlotHover() {
  const line = $('plot-hover-line');
  if (line) line.hidden = true;
}

function showPlotSelection(from, to) {
  const selection = $('plot-selection');
  if (!selection) return;
  const metrics = plotOverlayMetrics();
  const left = Math.max(PAD.left, Math.min(from, to));
  const right = Math.min(PAD.left + metrics.plotWidth, Math.max(from, to));
  selection.style.left = Math.round(left) + 'px';
  selection.style.top = metrics.top + 'px';
  selection.style.width = Math.max(1, Math.round(right - left)) + 'px';
  selection.style.height = metrics.height + 'px';
  selection.hidden = false;
}

function hidePlotSelection() {
  const selection = $('plot-selection');
  if (selection) selection.hidden = true;
}

function updateViewLabel() {
  const node = $('view-status');
  if (!node) return;
  node.textContent = plotter.view
    ? 'View ' + displayedCoordinateRange(plotter.view.start, plotter.view.end)
    : '';
}

function resetZoom() {
  const first = plotter.tracks.find((track) => track.values);
  if (!first) return;
  hidePlotHover();
  hidePlotSelection();
  plotter.view = { start: 0, end: first.values.length };
  updateViewLabel();
  draw();
}

/* ---------------------------------------------------------- GenBank features */

let featureData = [];
let featureLayout = [];

function renderFeatures(meta) {
  featureData = Array.isArray(meta.features) ? meta.features : [];
  featureLayout = [];
  const track = $('feature-track');
  if (!track) return;
  track.hidden = featureData.length === 0;
  if (featureData.length === 0) return;
  $('feature-hover').textContent = '';
  drawFeatures();
}

// Drawn on its own canvas just under the plot, with the same left and right
// margins, so a feature sits exactly above the base it covers.  Overlapping
// features go on separate rows: the track grows taller as the view needs it.
function drawFeatures() {
  const canvas = $('feature-canvas');
  const track = $('feature-track');
  if (!canvas || !track || track.hidden) return;

  const ratio = drawingPixelRatio();
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(1, rect.width);

  const range = visibleRange();
  featureLayout = [];

  // 1. pack every feature of the visible slice onto the first free row
  const slots = [];
  const rowEnd = [];
  if (range) {
    const plotWidth = width - PAD.left - plotRightPad();
    const span = range.end - range.start;
    const sequenceLength = plotter.meta ? plotter.meta.length : range.end;
    const groups = [];
    for (const feature of featureData) {
      // a feature crossing the origin is packed twice, both halves on one row;
      // the database sends the intervals as separate segments, and a GenBank
      // feature that wraps arrives with an end past the sequence length
      const parts = Array.isArray(feature.segments) && feature.segments.length
        ? feature.segments
        : [[feature.start, feature.end]];
      const pieces = [];
      for (const [outerFrom, outerTo] of parts) {
        for (const [from, to] of wrappedSegments(outerFrom, outerTo, sequenceLength)) {
          if (to <= range.start || from >= range.end) continue;
          const x0 = PAD.left + ((Math.max(from, range.start) - range.start) / span) * plotWidth;
          const x1 = PAD.left + ((Math.min(to, range.end) - range.start) / span) * plotWidth;
          const left = Math.max(PAD.left, Math.min(x0, x1 - 1));
          const right = Math.min(PAD.left + plotWidth, Math.max(x1, x0 + 1));
          pieces.push({ left, right });
        }
      }
      if (!pieces.length) continue;
      groups.push({
        feature,
        pieces,
        left: Math.min(...pieces.map((piece) => piece.left)),
        right: Math.max(...pieces.map((piece) => piece.right))
      });
    }

    // Pack by display order, not by the order the annotation happened to be
    // stored. A rotated record keeps its original feature array, so an early
    // feature can now sit late in the array and must not be pushed past the
    // row cap by later intervals.
    groups.sort((a, b) => a.left - b.left || a.right - b.right);
    for (const group of groups) {
      let row = 0;
      while (row < rowEnd.length && rowEnd[row] > group.left) row++;
      if (row === rowEnd.length) rowEnd.push(0);
      rowEnd[row] = Math.max(rowEnd[row], group.right + 2);
      for (const piece of group.pieces) {
        slots.push({ feature: group.feature, left: piece.left, right: piece.right, row });
      }
    }
  }

  const rows = Math.min(
    FEATURE_MAX_LANES,
    Math.max(FEATURE_MIN_LANES, rowEnd.length)
  );
  // anything that would need a row past the cap is dropped, not stacked
  const visible = slots.filter((slot) => slot.row < rows);
  const hidden = new Set(
    slots.filter((slot) => slot.row >= rows).map((slot) => slot.feature)
  ).size;
  const height = rows * FEATURE_LANE_HEIGHT + 6;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.height = height + 'px';
  track.dataset.rows = String(rows);
  $('feature-count').textContent =
    numberFormat.format(featureData.length) + ' features \u00b7 ' + rows +
    (rows === 1 ? ' row' : ' rows') +
    (hidden ? ' \u00b7 ' + numberFormat.format(hidden) + ' hidden' : '');

  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  if (!range) return;

  context.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  context.textBaseline = 'middle';

  // 2. paint the rows that fit
  for (const slot of visible) {
    const { feature, left, right } = slot;
    const row = slot.row;
    const top = 3 + row * FEATURE_LANE_HEIGHT;
    const box = FEATURE_LANE_HEIGHT - 6;
    const color = FEATURE_COLORS[feature.type] || '#868e96';
    const width = Math.max(1, right - left);

    // the box itself is an arrow: its 3' end comes to a point.  Once a feature
    // is only a few pixels wide the point is the whole box, so a plain bar reads
    // better at genome scale.
    const tip = Math.min(8, Math.max(3, width * 0.35));
    context.fillStyle = color;
    if (width < 6) {
      context.fillRect(left, top, width, box);
    } else {
      context.beginPath();
      if (feature.strand >= 0) {
        context.moveTo(left, top);
        context.lineTo(right - tip, top);
        context.lineTo(right, top + box / 2);
        context.lineTo(right - tip, top + box);
        context.lineTo(left, top + box);
      } else {
        context.moveTo(right, top);
        context.lineTo(left + tip, top);
        context.lineTo(left, top + box / 2);
        context.lineTo(left + tip, top + box);
        context.lineTo(right, top + box);
      }
      context.closePath();
      context.fill();
    }

    if (width > 46) {
      context.fillStyle = '#ffffff';
      context.save();
      context.beginPath();
      context.rect(left + 1, top, Math.max(0, width - tip - 2), box);
      context.clip();
      context.fillText(feature.label || feature.type, left + 5, top + box / 2 + 0.5);
      context.restore();
    }

    featureLayout.push({ feature, left, right, top, bottom: top + box, row });
  }
}

function describeFeature(feature) {
  const length = plotter.meta ? plotter.meta.length : 0;
  const strand = feature.strand >= 0 ? '+' : '\u2212';
  const label = feature.label ? ' \u00b7 ' + feature.label : '';
  // the same rule the track draws by: the segments when the store sent them,
  // one range otherwise, and a range past the end of the sequence means the
  // feature runs over the origin
  const parts = Array.isArray(feature.segments) && feature.segments.length
    ? feature.segments
    : [[feature.start, feature.end]];
  const wraps = Boolean(feature.wraps) || parts.some(([, to]) => to > length);
  const span = parts
    .map(([from, to]) =>
      to > length && length
        ? numberFormat.format(from + 1) + '\u2013' + numberFormat.format(length) +
          ' + 1\u2013' + numberFormat.format(to - length)
        : numberFormat.format(from + 1) + '\u2013' + numberFormat.format(to)
    )
    .join(', ') + (length && wraps ? ' \u21ba' : '');
  return feature.type + label + ' \u00b7 ' + span + ' (' + strand + ')';
}

/* ------------------------------------------------------------------ tables */

function fillTable(table, rows) {
  const body = table.querySelector('tbody');
  body.replaceChildren();
  if (rows.length === 0) {
    const row = document.createElement('tr');
    row.className = 'empty';
    const cell = document.createElement('td');
    cell.colSpan = table.querySelectorAll('thead th').length;
    cell.textContent = 'Nothing found';
    row.append(cell);
    body.append(row);
    return;
  }
  for (const cells of rows) {
    const row = document.createElement('tr');
    for (const value of cells) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  }
}

/* ----------------------------------------------------------------- sequence */

async function loadSequence(text) {
  const parsed = window.ZCurveParse
    ? window.ZCurveParse.parseAll(text)
    : null;
  const source = parsed && parsed.records[0]
    ? { ...parsed.records[0], format: parsed.format }
    : null;
  return openSession(backend.open(text), source);
}

// A genome that came from the database arrives already decoded: the sequence,
// its feature table and its topology, so no file has to be parsed here.
async function loadRecord(record, options) {
  return openSession(backend.openRecord(record), record, options);
}

async function openSession(
  pending,
  sourceRecord,
  { rotation = null, preserveTracks = false } = {}
) {
  setStatus('opening…');
  const generation = ++plotter.generation;  // whatever was loading is stale now
  const session = await pending;
  if (generation !== plotter.generation) return;  // cleaned while it was opening
  const meta = session.meta;
  const openedRecord = prepareOriginMarkers(sourceRecord);
  plotter.session = session;
  plotter.meta = meta;
  plotter.cdsSkew = cdsSkewAvailability(meta);
  plotter.record = openedRecord;
  plotter.rotation = rotation;
  plotter.view = null;
  plotter.points = null;
  plotter.assessing = true;
  if (!preserveTracks) {
    plotter.originVisible = { genbank: true, doric: true, orifinderarch: true };
  }
  updateRotateButton();

  $('meta').hidden = false;
  renderGenomeInfo(meta);

  const refreshIslands = preserveTracks
    ? plotter.tracks.filter((track) => track.island.calculated)
    : [];
  const extra = [];
  if (meta.counts.N) extra.push(numberFormat.format(meta.counts.N) + ' N');
  if (meta.counts.other) extra.push(numberFormat.format(meta.counts.other) + ' other');
  if (meta.records > 1) extra.push(meta.records + ' records (first used)');
  setStatus(
    'Loaded ' + numberFormat.format(meta.length) + ' bases' +
      (extra.length ? ' · ' + extra.join(' · ') : '')
  );

  // A rotation changes coordinates, not the user's track layout. Keep the
  // selected components and their display/island settings, but discard cached
  // values and island coordinates because both depend on the previous origin.
  if (!preserveTracks) seedTracks();
  syncCdsSkewOptions();
  for (const track of plotter.tracks) {
    track.values = null;
    track.stats = null;
    discardIslandResults(track);
  }
  await Promise.all(plotter.tracks.map((track) => refreshTrack(track)));
  await Promise.all(
    refreshIslands.map((track) =>
      findIslands(track).catch((error) => {
        const summary = track.element.querySelector('.track-summary');
        summary.textContent = error.message;
        summary.classList.add('error');
      })
    )
  );
  if (rotation && rotation.points) {
    plotter.points = rotation.points;
    plotter.assessing = false;
    setPlotVType('Yes', 'is-yes');
    renderLegend();
    updateRotateButton();
  } else {
    await determinePlotVType().catch((error) => {
      setPlotVType('Unavailable', 'is-not-assessed', error.message);
    });
    plotter.assessing = false;
    updateRotateButton();
  }
  setStatus('Plotted ' + numberFormat.format(meta.length) + ' bases');
  draw();
  scrollToTracks();
}

// The database view hands a genome to the plotter through this.
window.openDatabaseGenome = async function openDatabaseGenome(record) {
  if (!record || !record.sequence) return;
  showView('plotter');
  try {
    await loadRecord(record);
  } catch (error) {
    setStatus('Could not open ' + (record.accession || 'That genome') + ': ' + error.message, true);
  }
};

// After a sequence is loaded the interesting part is below the fold, so the page
// goes there on its own.
function scrollToTracks() {
  const target = $('tracks-title');
  if (!target) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // a little air above the heading instead of gluing it to the top edge
  const top = target.getBoundingClientRect().top + window.scrollY - 16;
  window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
}

/* ------------------------------------------------------------------ clean up */

// Back to the state the page opens in: no sequence, no tracks, no results.
function cleanPlotter() {
  plotter.generation++;  // anything still in flight is now stale
  for (const track of plotter.tracks) {
    track.element.remove();
  }
  plotter.tracks = [];
  plotter.sequence = 0;
  plotter.session = null;
  plotter.meta = null;
  plotter.record = null;
  plotter.rotation = null;
  plotter.view = null;
  plotter.points = null;
  plotter.assessing = false;
  plotter.cdsSkew = { available: false, count: 0, required: 100 };
  plotter.hover = null;
  plotter.drag = null;
  hidePlotHover();
  hidePlotSelection();
  plotter.pointVisible = { pORI: true, pTER: true };
  plotter.originVisible = { genbank: true, doric: true, orifinderarch: true };
  plotter.baseVisible = { A: true, C: true, G: true, T: true };

  $('sequence').value = '';
  $('rotate-position').value = '';
  const file = $('file-input');
  if (file) file.value = '';

  $('meta').hidden = true;
  const stats = $('genome-stats');
  if (stats) stats.hidden = true;
  const legends = $('legend');
  if (legends) legends.replaceChildren();

  featureData = [];
  featureLayout = [];
  $('feature-track').hidden = true;
  $('feature-hover').textContent = '';

  const empty = document.createElement('p');
  empty.className = 'hint';
  empty.id = 'tracks-empty';
  empty.textContent = 'No tracks yet; add one to draw a curve';
  $('tracks').replaceChildren(empty);

  updateRotateButton();
  setStatus('');
  updateViewLabel();
  draw();
}

function cleanEncoder() {
  encoder.generation++;  // anything still in flight is now stale
  encoder.session = null;
  encoder.meta = null;
  encoder.result = null;

  $('encoder-sequence').value = '';
  $('encoder-stats').hidden = true;
  $('encoder-results').hidden = true;
  $('encoder-table').querySelector('tbody').replaceChildren();
  $('encoder-download').disabled = true;
  setEncoderStatus('');
}

/* ---------------------------------------------------------- genome information */

function setText(id, value) {
  const node = $(id);
  if (node) node.textContent = value;
}

function setPlotVType(value, tone, title = '') {
  const status = $('plot-vtype');
  if (status) {
    status.className = 'plot-vtype-result ' + tone;
    status.textContent = value;
    status.title = title;
  }
}

function updateRotateButton() {
  const button = $('rotate-ori');
  if (!button) return;
  const targetSelect = $('rotate-target');
  const custom = $('rotate-position');
  const rotated = Boolean(plotter.rotation);
  if (rotated && plotter.rotation.target) {
    targetSelect.value = plotter.rotation.target;
    if (plotter.rotation.customPosition !== undefined) {
      custom.value = plotter.rotation.customPosition;
    }
  }
  const hasPoint = Boolean(
    plotter.points &&
    Number.isInteger(plotter.points.pORI) &&
    Number.isInteger(plotter.points.pTER)
  );
  const vtype = $('plot-vtype') ? $('plot-vtype').textContent : '';
  const shapePending = plotter.assessing || vtype === 'Checking…' || vtype === 'Not assessed';
  const vTargetsUnavailable = Boolean(plotter.record) && !hasPoint && !shapePending;
  const originOption = targetSelect.querySelector('option[value="origin"]');
  const terminusOption = targetSelect.querySelector('option[value="terminus"]');
  originOption.disabled = !rotated && vTargetsUnavailable;
  terminusOption.disabled = !rotated && vTargetsUnavailable;
  if (!rotated && targetSelect.options[targetSelect.selectedIndex].disabled) {
    targetSelect.value = 'custom';
  }
  const isCustom = targetSelect.value === 'custom';
  custom.hidden = !isCustom;
  custom.max = plotter.record ? String(plotter.record.sequence.length) : '';
  const selected = window.ZCurveRotation.rotationTargetOffset({
    target: targetSelect.value,
    points: plotter.points,
    customPosition: custom.value,
    length: plotter.record ? plotter.record.sequence.length : 0
  });
  const state = window.ZCurveRotation.rotationButtonState({
    hasRecord: Boolean(plotter.record),
    offset: selected.offset,
    error: selected.error,
    rotation: plotter.rotation
  });
  targetSelect.disabled = !plotter.record || rotated;
  custom.disabled = !plotter.record || rotated || !isCustom;
  button.disabled = state.disabled;
  button.textContent = state.label;
  button.title = state.title;
  updateDownloadOptions();
}

function updateDownloadOptions() {
  const select = $('download-kind');
  if (!select) return;
  const sequenceOption = $('download-rotated-sequence');
  const annotationOption = $('download-rotated-annotations');
  const rotated = Boolean(plotter.rotation && plotter.record);
  const hasAnnotations = Boolean(
    rotated && Array.isArray(plotter.record.features) && plotter.record.features.length
  );
  sequenceOption.disabled = !rotated;
  annotationOption.disabled = !hasAnnotations;
  sequenceOption.title = rotated
    ? 'Download the current sequence orientation as FASTA'
    : 'Available after a rotation';
  annotationOption.title = hasAnnotations
    ? 'Download the shifted annotations as GFF3'
    : rotated
      ? 'This sequence has no annotations to export'
      : 'Available after a rotation';
  const selected = select.options[select.selectedIndex];
  if (selected && selected.disabled) select.value = 'curves';
}

async function resetRotation() {
  const rotation = plotter.rotation;
  if (!rotation || !rotation.originalRecord) {
    setStatus('There is no rotated sequence to restore', true);
    return;
  }
  setStatus('Restoring the original sequence orientation…');
  await loadRecord(rotation.originalRecord, { preserveTracks: true });
  setStatus('Original sequence orientation and annotation coordinates restored');
}

async function rotateToOffset(offset, { target = 'custom', label = 'Custom' } = {}) {
  const record = plotter.record;
  if (!record || !Number.isInteger(offset)) {
    setStatus('Choose a valid rotation position', true);
    return;
  }
  if (offset === 0) {
    setStatus('The sequence already starts at that position');
    return;
  }

  const length = record.sequence.length;
  const originalBase = displayedCoordinate(offset) || offset + 1;
  const previousRotation = plotter.rotation;
  const originalRecord = previousRotation
    ? previousRotation.originalRecord
    : record;
  const rotatedPoints = plotter.points
    ? window.ZCurveRotation.shiftPoints(plotter.points, offset, length)
    : null;
  let rotated;
  try {
    rotated = window.ZCurveRotation.rotateRecord(record, offset);
  } catch (error) {
    setStatus(error.message, true);
    return;
  }

  setStatus('Rotating sequence…');
  await loadRecord(rotated, {
    preserveTracks: true,
    rotation: {
      offset: previousRotation
        ? (previousRotation.offset + offset) % length
        : offset,
      points: rotatedPoints,
      originalRecord,
      target,
      customPosition: String(originalBase)
    }
  });
  setStatus(
    'Rotated to ' + label + ': original base ' + numberFormat.format(originalBase) +
      ' is now base 1 · all annotations shifted'
  );
}

async function rotateToTarget() {
  if (plotter.rotation) {
    await resetRotation();
    return;
  }
  const record = plotter.record;
  const target = $('rotate-target').value;
  const selected = window.ZCurveRotation.rotationTargetOffset({
    target,
    points: plotter.points,
    customPosition: $('rotate-position').value,
    length: record ? record.sequence.length : 0
  });
  if (!record || !Number.isInteger(selected.offset)) {
    setStatus(selected.error || 'Choose a valid rotation position', true);
    return;
  }
  const label = target === 'origin'
    ? 'origin (pORI)'
    : target === 'terminus'
      ? 'terminus (pTER)'
      : 'Custom';
  await rotateToOffset(selected.offset, { target, label });
}

async function rotateToTrackExtremum(track, kind) {
  const extrema = trackExtrema(track);
  const point = extrema && extrema[kind];
  if (!point) {
    setStatus('This track has no ' + kind + ' to rotate to', true);
    return;
  }
  await rotateToOffset(point.index, {
    label: 'Track ' + track.key + ' ' + kind
  });
}

// RY and MK are classified independently from their unprimed cumulative
// disparities. Annotated CDS skew is the fallback only when neither is a V.
async function determinePlotVType() {
  const session = plotter.session;
  if (!session) {
    plotter.points = null;
    setPlotVType('Not assessed', 'is-pending');
    renderLegend();
    updateRotateButton();
    return;
  }
  const classifier = window.ZCurveVShape;
  if (!classifier) {
    plotter.points = null;
    setPlotVType('Unavailable', 'is-not-assessed');
    renderLegend();
    updateRotateButton();
    return;
  }

  const generation = plotter.generation;
  setPlotVType('Checking…', 'is-pending');
  updateRotateButton();
  const [ry, mk] = await Promise.all([
    session.curve(0, false),
    session.curve(1, false)
  ]);
  if (generation !== plotter.generation) return;

  const ryShape = classifier.classify(ry.values);
  const mkShape = classifier.classify(mk.values);
  const ryMkCorrelation = classifier.correlation(ry.values, mk.values);
  let type = classifier.vTypeFor(ryShape.shape, mkShape.shape);
  let cdsShape = null;
  if (
    type === 'Neither' &&
    window.ZCurveCdsSkew &&
    plotter.meta &&
    Array.isArray(plotter.meta.features)
  ) {
    cdsShape = window.ZCurveCdsSkew.classify(plotter.meta.features, ry.values.length, {
      format: 'plotter'
    });
    type = classifier.vTypeFor(ryShape.shape, mkShape.shape, cdsShape.shape);
  }
  const hasVShape = type !== 'Neither';
  plotter.points = hasVShape
    ? {
        type,
        ...classifier.vPointsFor(ryShape, mkShape, cdsShape, ryMkCorrelation)
      }
    : null;
  setPlotVType(
    hasVShape ? 'Yes' : 'No',
    hasVShape ? 'is-yes' : 'is-no',
    hasVShape ? type : 'RY and MK are not V-shaped, and CDS Skew is unavailable or not V-shaped'
  );
  renderLegend();
  updateRotateButton();
}

function renderGenomeInfo(meta) {
  const isGenBank = meta.format === 'genbank';
  const header = meta.header || '';

  setText('genome-name', meta.accession || header || 'Unnamed sequence');
  const description = meta.description || (isGenBank ? header : '');
  setText('genome-description', description);

  const format =
    meta.format === 'genbank'
      ? 'GenBank'
      : meta.format === 'fasta'
        ? 'FASTA'
        : meta.format === 'database' || meta.format === 'record'
          ? 'Database record'
          : 'Plain text';
  setText('genome-format', format);
  for (const [id, value] of [
    ['genome-topology', meta.topology],
    ['genome-molecule', meta.molecule]
  ]) {
    const node = $(id);
    if (!node) continue;
    node.hidden = !value;
    if (value) node.textContent = value;
  }

  setPlotVType('Not assessed', 'is-pending');
  renderBasicStats(meta);

  const extra = $('genome-extra');
  if (extra) {
    extra.hidden = !meta.organism;
    if (meta.organism) setText('genome-organism', meta.organism);
  }

  renderFeatures(meta);
}

function renderBasicStats(meta) {
  const panel = $('genome-stats');
  if (!panel) return;
  panel.hidden = false;

  const counts = meta.counts || { A: 0, C: 0, G: 0, T: 0, N: 0, other: 0 };
  setText('genome-stat-length', numberFormat.format(meta.length || 0) + ' bp');
  setText('genome-stat-gc', formatFraction(meta.gc));
  setText('genome-stat-gc-skew', formatSigned(meta.gcSkew));
  setText('genome-stat-at-skew', formatSigned(meta.atSkew));
  setText('genome-stat-ambiguous', numberFormat.format((counts.N || 0) + (counts.other || 0)));

  const features = Array.isArray(meta.features) ? meta.features.length : 0;
  const featureBox = $('genome-stat-features-box');
  if (featureBox) featureBox.hidden = meta.format !== 'genbank' && features === 0;
  setText('genome-stat-features', numberFormat.format(features));

  const bar = $('genome-composition');
  const legend = $('genome-composition-legend');
  if (!bar || !legend) return;
  const bases = ['A', 'C', 'G', 'T'];
  const canonical = bases.reduce((sum, base) => sum + Number(counts[base] || 0), 0);
  bar.replaceChildren();
  if (!canonical) {
    bar.hidden = true;
    legend.textContent = 'No A/C/G/T bases';
    return;
  }

  bar.hidden = false;
  legend.replaceChildren();
  const visibleParts = () => bases
    .filter((base) => plotter.baseVisible[base] !== false)
    .map((base) => base + ' ' + formatFraction(Number(counts[base] || 0) / canonical));
  const updateCompositionLabel = () => {
    const parts = visibleParts();
    bar.setAttribute(
      'aria-label',
      parts.length ? parts.join(', ') : 'All base-composition segments are hidden'
    );
  };
  for (const base of bases) {
    const count = Number(counts[base] || 0);
    const fraction = count / canonical;
    const visible = plotter.baseVisible[base] !== false;
    const segment = document.createElement('span');
    segment.className = 'base-segment base-' + base.toLowerCase();
    segment.dataset.base = base;
    segment.style.flexGrow = String(fraction);
    segment.hidden = !visible;
    segment.title = base + ' ' + formatFraction(fraction);
    bar.append(segment);

    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'base-composition-item' + (visible ? '' : ' is-hidden');
    item.setAttribute('aria-pressed', String(visible));
    item.title = visible ? 'Hide ' + base : 'Show ' + base;
    const swatch = document.createElement('span');
    swatch.className = 'base-swatch base-' + base.toLowerCase();
    const label = document.createElement('span');
    label.textContent = base + ' ' + formatFraction(fraction);
    item.append(swatch, label);
    item.addEventListener('click', () => {
      const next = !plotter.baseVisible[base];
      plotter.baseVisible[base] = next;
      segment.hidden = !next;
      item.classList.toggle('is-hidden', !next);
      item.setAttribute('aria-pressed', String(next));
      item.title = next ? 'Hide ' + base : 'Show ' + base;
      updateCompositionLabel();
    });
    legend.append(item);
  }
  updateCompositionLabel();
}

/* ---------------------------------------------------------------------- CSV */

// A file the reader keeps: the canvases of one figure stacked, on white. Callers
// provide render callbacks so every source is redrawn at the export resolution
// instead of enlarging a screen-resolution bitmap.
async function downloadPng(
  canvases,
  name,
  {
    render = null,
    restore = null,
    overlay = null,
    extraHeight = 0,
    drawExtra = null
  } = {}
) {
  const live = canvases.filter(Boolean);
  if (!live.length) return;
  const previousRatio = pngExportRatio;
  pngExportRatio = window.ZCurvePlotExport.imagePixelRatio(window.devicePixelRatio);
  try {
    if (render) await render();
    const width = Math.max(...live.map((canvas) => canvas.width));
    const gap = Math.round(12 * pngExportRatio);
    const plotHeight =
      live.reduce((sum, canvas) => sum + canvas.height, 0) + gap * (live.length - 1);
    const extraPixels = Math.max(0, Math.round(Number(extraHeight) * pngExportRatio));
    const contentHeight = plotHeight + extraPixels;
    const footerHeight = Math.round(28 * pngExportRatio);
    const height = contentHeight + footerHeight;
    const sheet = document.createElement('canvas');
    sheet.width = width;
    sheet.height = height;
    const context = sheet.getContext('2d');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    let at = 0;
    for (let index = 0; index < live.length; index++) {
      const canvas = live[index];
      const left = Math.round((width - canvas.width) / 2);
      context.drawImage(canvas, left, at);
      if (overlay) {
        await overlay(context, {
          canvas,
          index,
          x: left,
          y: at,
          width: canvas.width,
          height: canvas.height,
          pixelRatio: pngExportRatio
        });
      }
      at += canvas.height + gap;
    }
    if (drawExtra) {
      await drawExtra(context, {
        x: 0,
        y: plotHeight,
        width,
        height: extraPixels,
        pixelRatio: pngExportRatio
      });
    }
    const watermark = window.ZCurvePlotExport.IMAGE_WATERMARK;
    context.save();
    context.globalAlpha = 0.065;
    context.fillStyle = '#0a2463';
    context.font =
      '700 ' + Math.round(42 * pngExportRatio) + 'px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.translate(width / 2, plotHeight / 2);
    context.rotate(-Math.PI / 6);
    context.fillText('ZCURVEDB', 0, 0);
    context.restore();

    context.save();
    context.strokeStyle = 'rgba(173, 181, 189, 0.55)';
    context.beginPath();
    context.moveTo(0, contentHeight + 0.5);
    context.lineTo(width, contentHeight + 0.5);
    context.stroke();
    context.fillStyle = 'rgba(73, 80, 87, 0.82)';
    context.font =
      '600 ' + Math.round(11 * pngExportRatio) + 'px system-ui, sans-serif';
    context.textAlign = 'right';
    context.textBaseline = 'bottom';
    context.fillText(
      watermark,
      width - Math.round(14 * pngExportRatio),
      height - Math.round(8 * pngExportRatio)
    );
    context.restore();
    const link = document.createElement('a');
    link.href = sheet.toDataURL('image/png');
    link.download = name;
    link.click();
  } finally {
    pngExportRatio = previousRatio;
    if (restore) await restore();
  }
}

function drawPlotterLegend(context, area, legend) {
  if (!legend || area.height <= 0) return;
  const ratio = area.pixelRatio;
  const width = area.width / ratio;
  context.save();
  context.translate(area.x, area.y);
  context.scale(ratio, ratio);
  let cursorX = 5;
  let cursorY = 10;
  let rowHeight = 18;
  for (const button of legend.querySelectorAll('.legend-chip')) {
    if (!button.getClientRects().length) continue;
    const buttonRect = button.getBoundingClientRect();
    const icon =
      button.querySelector('.track-dot') ||
      button.querySelector('.island-swatch') ||
      button.querySelector('.vpoint-dot');
    const iconRect = icon && icon.getBoundingClientRect();
    if (cursorX > 5 && cursorX + buttonRect.width > width - 5) {
      cursorX = 5;
      cursorY += rowHeight + 7;
    }
    if (icon && iconRect) {
      const iconStyle = window.getComputedStyle(icon);
      const x = cursorX + iconRect.left - buttonRect.left;
      const y = cursorY + (rowHeight - iconRect.height) / 2;
      context.save();
      context.globalAlpha = button.classList.contains('is-hidden')
        ? 0.3
        : Number(iconStyle.opacity) || 1;
      if (icon.classList.contains('track-dot')) {
        context.fillStyle = iconStyle.backgroundColor;
        context.beginPath();
        context.arc(
          x + iconRect.width / 2,
          y + iconRect.height / 2,
          Math.min(iconRect.width, iconRect.height) / 2,
          0,
          Math.PI * 2
        );
        context.fill();
      } else if (icon.classList.contains('island-swatch')) {
        context.fillStyle = iconStyle.backgroundColor;
        context.fillRect(x, y, iconRect.width, iconRect.height);
        context.strokeStyle = iconStyle.borderTopColor;
        context.setLineDash([2, 2]);
        context.strokeRect(
          x + 0.5,
          y + 0.5,
          iconRect.width - 1,
          iconRect.height - 1
        );
      } else {
        const colour = window.getComputedStyle(button).color;
        context.strokeStyle = colour;
        context.lineWidth = 2;
        if (button.classList.contains('vpoint-ter')) context.setLineDash([3, 2]);
        context.beginPath();
        context.moveTo(x + iconRect.width / 2, y);
        context.lineTo(x + iconRect.width / 2, y + iconRect.height);
        context.stroke();
      }
      context.restore();
    }
    const buttonStyle = window.getComputedStyle(button);
    context.fillStyle = buttonStyle.color;
    context.font =
      buttonStyle.fontWeight + ' ' + buttonStyle.fontSize + ' ' +
      buttonStyle.fontFamily;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    const textX =
      cursorX +
      (iconRect ? iconRect.left - buttonRect.left + iconRect.width + 7 : 5);
    context.fillText(button.textContent.trim(), textX, cursorY + rowHeight / 2);
    cursorX += buttonRect.width + 18;
    rowHeight = Math.max(18, buttonRect.height);
  }
  context.restore();
}

window.ZCurveExports = {
  png: downloadPng,
  pixelRatio: drawingPixelRatio,
  parts: (name, parts, type) => downloadParts(name, parts, type),
  text: (name, text, type) => download(name, text, type)
};

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function downloadParts(name, parts, type = 'text/csv;charset=utf-8') {
  const blob = new Blob(parts, { type });
  downloadBlob(name, blob);
}

function download(name, text, type) {
  downloadParts(name, [text], type);
}

function exportStem() {
  return window.ZCurvePlotExport.safeName(
    plotter.meta && (plotter.meta.accession || plotter.meta.header) ||
      (plotter.record && plotter.record.accession) ||
      'sequence'
  );
}

function downloadCurveTrajectories() {
  const tracks = plotter.tracks.filter((track) => track.values && track.values.length);
  if (!tracks.length) {
    setStatus('Load a sequence first', true);
    return;
  }
  const labels = COMPONENTS.map((component) => component.label);
  const length = Math.max(...tracks.map((track) => track.values.length));
  const rotated = plotter.rotation ? '.rotated' : '';
  const chunks = window.ZCurvePlotExport.curveCsvChunks(tracks, labels);
  window.ZCurveExports.parts(
    exportStem() + rotated + '.curves.csv',
    chunks,
    'text/csv;charset=utf-8'
  );
  setStatus(
    'Saved ' + tracks.length + ' full curve ' +
      (tracks.length === 1 ? 'trajectory' : 'trajectories') + ' over ' +
      numberFormat.format(length) + ' bases'
  );
}

function downloadIslandCoordinates() {
  const result = window.ZCurvePlotExport.islandCsv(
    plotter.tracks,
    COMPONENTS.map((component) => component.label)
  );
  if (!result.count) {
    setStatus('Find islands first', true);
    return;
  }
  const rotated = plotter.rotation ? '.rotated' : '';
  window.ZCurveExports.text(
    exportStem() + rotated + '.islands.csv',
    result.text,
    'text/csv;charset=utf-8'
  );
  setStatus('Saved ' + numberFormat.format(result.count) + ' island coordinates');
}

function downloadRotatedSequence() {
  if (!plotter.rotation || !plotter.record) {
    setStatus('Rotate the sequence first', true);
    return;
  }
  const rotationLabel = plotter.rotation.target === 'origin'
    ? 'pORI'
    : plotter.rotation.target === 'terminus'
      ? 'pTER'
      : 'Custom';
  const text = window.ZCurvePlotExport.fastaText(plotter.record, {
    rotatedToOrigin: plotter.rotation.offset + 1,
    rotationLabel
  });
  window.ZCurveExports.text(
    exportStem() + '.rotated.fasta',
    text,
    'text/plain;charset=utf-8'
  );
  setStatus('Saved the rotated sequence');
}

function downloadRotatedAnnotations() {
  const record = plotter.record;
  if (!plotter.rotation || !record || !Array.isArray(record.features) || !record.features.length) {
    setStatus('No rotated annotations are available', true);
    return;
  }
  const rotationLabel = plotter.rotation.target === 'origin'
    ? 'pORI'
    : plotter.rotation.target === 'terminus'
      ? 'pTER'
      : 'Custom';
  const text = window.ZCurvePlotExport.gff3Text(record, {
    rotatedToOrigin: plotter.rotation.offset + 1,
    rotationLabel
  });
  window.ZCurveExports.text(
    exportStem() + '.rotated.gff3',
    text,
    'text/plain;charset=utf-8'
  );
  setStatus('Saved ' + numberFormat.format(record.features.length) + ' rotated annotations');
}

function downloadPlotterResults() {
  const kind = $('download-kind').value;
  if (kind === 'curves') downloadCurveTrajectories();
  else if (kind === 'islands') downloadIslandCoordinates();
  else if (kind === 'sequence') downloadRotatedSequence();
  else if (kind === 'annotations') downloadRotatedAnnotations();
}

/* ------------------------------------------------------------------ encoder */

function formatNumber(value) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  if (magnitude >= 0.001 && magnitude < 10000) {
    return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  }
  return value.toExponential(3);
}

async function encoderLoad(text) {
  setEncoderStatus('Reading sequences…');
  const session = await backend.open(text);
  const meta = session.meta;
  encoder.session = session;
  encoder.meta = meta;
  encoder.result = null;
  $('encoder-results').hidden = true;
  $('encoder-download').disabled = true;
  setEncoderStatus(
    'Loaded ' + numberFormat.format(meta.records) + ' sequence' + (meta.records === 1 ? '' : 's')
  );
  await encoderRun();
}

// One row per encoding. A layer is a k-mer length plus whether the three
// phases are encoded too; the layers are concatenated left to right.
const LAYER_K = [
  { value: 1, label: 'Context 1 · single bases (3 columns)' },
  { value: 2, label: 'Context 2 · dinucleotides (12 columns)' },
  { value: 3, label: 'Context 3 · trinucleotides (48 columns)' },
  { value: 4, label: 'Context 4 · 4-mers (192 columns)' }
];

function layerRow(k = 1, phase = false) {
  const row = document.createElement('div');
  row.className = 'layer-row';
  row.innerHTML =
    '<span class="layer-badge"></span>' +
    '<div class="layer-body">' +
    '<div class="layer-controls">' +
    '<select class="layer-k">' +
    LAYER_K.map(
      (option) =>
        '<option value="' + option.value + '"' + (option.value === k ? ' selected' : '') + '>' +
        option.label + '</option>'
    ).join('') +
    '</select>' +
    '<label class="switch">' +
    '<input type="checkbox" class="layer-phase-input"' + (phase ? ' checked' : '') + ' />' +
    '<span class="switch-track"><span class="switch-dot"></span></span>' +
    '<span class="switch-label">phases</span>' +
    '</label>' +
    '<span class="layer-columns"></span>' +
    '</div>' +
    '<div class="layer-track"><span class="layer-fill"></span></div>' +
    '</div>' +
    '<button class="layer-remove" type="button" title="Remove this layer" aria-label="Remove this layer">&times;</button>';
  return row;
}

// six accents, so neighbouring layers never share a colour
const LAYER_COLOURS = ['#228be6', '#2f9e44', '#e8590c', '#7950f2', '#0c8599', '#d6336c'];

function renderLayers() {
  const box = $('encoder-layers');
  const rows = [...box.querySelectorAll('.layer-row')];
  const widths = rows.map((row) => {
    const k = Number(row.querySelector('.layer-k').value);
    const phase = row.querySelector('.layer-phase-input').checked;
    return 3 * 4 ** (k - 1) * (phase ? 3 : 1);
  });
  const total = widths.reduce((sum, width) => sum + width, 0) || 1;

  rows.forEach((row, index) => {
    const colour = LAYER_COLOURS[index % LAYER_COLOURS.length];
    row.style.setProperty('--layer-accent', colour);
    row.querySelector('.layer-badge').textContent = index + 1;

    const k = Number(row.querySelector('.layer-k').value);
    const phase = row.querySelector('.layer-phase-input').checked;
    const width = widths[index];
    const shape = '3 · 4<sup>' + (k - 1) + '</sup>' + (phase ? ' · 3' : '');
    row.querySelector('.layer-columns').innerHTML =
      '<b>' + width + '</b> columns <span class="layer-shape">' + shape + '</span>';
    row.querySelector('.layer-fill').style.width =
      Math.max(2, (width / total) * 100).toFixed(2) + '%';
    row.querySelector('.layer-fill').style.background = colour;
    row.querySelector('.layer-remove').disabled = rows.length === 1;
  });

  $('encoder-layer-note').textContent =
    rows.length + ' layer' + (rows.length === 1 ? '' : 's') + ' · ' + total + ' columns together';

  const summary = $('encoder-layer-summary');
  for (const chip of summary.querySelectorAll('.layer-chip')) {
    const index = Number(chip.dataset.index);
    chip.style.setProperty('--layer-accent', LAYER_COLOURS[index % LAYER_COLOURS.length]);
  }
}

function addLayer(k = 1, phase = false) {
  const box = $('encoder-layers');
  const row = layerRow(k, phase);
  row.querySelector('.layer-remove').addEventListener('click', () => {
    row.remove();
    renderLayers();
    if (encoder.session) encoderRun();
  });
  row.querySelector('.layer-k').addEventListener('change', () => {
    renderLayers();
    if (encoder.session) encoderRun();
  });
  row.querySelector('.layer-phase-input').addEventListener('change', () => {
    renderLayers();
    if (encoder.session) encoderRun();
  });
  box.append(row);
  renderLayers();
  return row;
}

function currentLayers() {
  return [...$('encoder-layers').querySelectorAll('.layer-row')].map((row) => ({
    k: Number(row.querySelector('.layer-k').value),
    phase: row.querySelector('.layer-phase-input').checked
  }));
}

async function encoderRun() {
  if (!encoder.session) {
    setEncoderStatus('Load the sequences first', true);
    return;
  }
  const layers = currentLayers();
  if (!layers.length) {
    setEncoderStatus('Add a layer first', true);
    return;
  }
  setEncoderStatus('encoding…');
  const generation = ++encoder.generation;
  let result;
  try {
    result = await encoder.session.encode({
      layers,
      scale: $('encoder-scale').value
    });
  } catch (error) {
    setEncoderStatus(error.message, true);
    return;
  }
  if (generation !== encoder.generation) return;  // cleaned while it was running
  encoder.result = result;
  renderEncoder(result);
  $('encoder-download').disabled = false;
  setEncoderStatus(
    result.rows + ' × ' + result.columns + ' matrix · ' + result.layers.length + ' layer' +
      (result.layers.length === 1 ? '' : 's') +
      (result.scaling.kind === 'none' ? '' : ' · ' + result.scaling.kind)
  );
}

function renderEncoder(result) {
  const table = $('encoder-table');
  const thead = table.querySelector('thead');
  thead.replaceChildren();

  // the layers are named above the table rather than in a second header row:
  // the column names already carry the k1/k2 prefix, and a sticky group row and
  // a sticky name row fight for the same offset inside the scroll box
  const summary = $('encoder-layer-summary');
  if (summary) {
    summary.replaceChildren();
    result.layers.forEach((layer, index) => {
      const chip = document.createElement('span');
      chip.className = 'layer-chip';
      chip.dataset.index = String(index);
      chip.style.setProperty('--layer-accent', LAYER_COLOURS[index % LAYER_COLOURS.length]);
      chip.innerHTML =
        '<span class="chip-badge">' + (index + 1) + '</span>' +
        '<b>' + layer.label + '</b> · ' + layer.columns + ' columns' +
        '<span class="chip-range">' + layer.from + '–' + (layer.to - 1) + '</span>';
      summary.append(chip);
    });
  }

  const head = document.createElement('tr');
  for (const name of ['#', 'Header', 'Length'].concat(result.names)) {
    const cell = document.createElement('th');
    cell.textContent = name;
    if (name === 'header') cell.className = 'left';
    head.append(cell);
  }
  thead.append(head);

  $('encoder-results').hidden = false;
  $('encoder-stats').hidden = false;
  $('encoder-rows').textContent = numberFormat.format(result.rows);
  $('encoder-columns').textContent = numberFormat.format(result.columns);
  $('encoder-scaler').textContent = result.scaling.kind;

  const limit = Math.min(result.rows, 200);
  const rows = [];
  for (let i = 0; i < limit; i++) {
    const sequence = result.sequences[i];
    rows.push(
      [String(i + 1), sequence.header || '(unnamed)', numberFormat.format(sequence.length)].concat(
        result.values[i].map(formatNumber)
      )
    );
  }
  fillTable(table, rows);
}

function downloadEncoder() {
  const result = encoder.result;
  if (!result) return;
  const lines = [['#', 'header', 'length'].concat(result.names).join(',')];
  for (let i = 0; i < result.rows; i++) {
    const sequence = result.sequences[i];
    const cells = [i + 1, JSON.stringify(sequence.header || ''), sequence.length].concat(
      result.values[i].map((value) => value.toPrecision(17))
    );
    lines.push(cells.join(','));
  }
  const layers = result.layers.map((layer) => layer.label.replace(/[\[\]]/g, '')).join('+');
  download('zcurvedb-encoder-' + layers + '-' + result.scaling.kind + '.csv', lines.join('\n'));
}

/* ----------------------------------------------------------------- database */

/* --------------------------------------------------------------- demo data */

function demoSequences(count, length) {
  let seed = 7;
  const next = () => {
    seed ^= seed << 13;
    seed >>>= 0;
    seed ^= seed >> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed / 4294967296;
  };
  const draw = (size, weights) => {
    const bases = 'ACGT';
    const total = weights.reduce((a, b) => a + b, 0);
    let out = '';
    for (let i = 0; i < size; i++) {
      let pick = next() * total;
      for (let b = 0; b < 4; b++) {
        pick -= weights[b];
        if (pick < 0) {
          out += bases[b];
          break;
        }
      }
    }
    return out;
  };
  const records = [];
  for (let i = 0; i < count; i++) {
    const head = draw(Math.floor(length / 4) + i, [40, 10, 10, 40]);
    const body = draw(Math.floor(length / 2) - i, [25, 10, 55, 10]);
    const tail = draw(length - head.length - body.length, [40, 10, 10, 40]);
    records.push('>demo sequence ' + (i + 1) + '\n' + head + body + tail);
  }
  return records.join('\n');
}

// The bundled example: the primary chromosome of GCF_000410535.2
// (Treponema pallidum subsp. pallidum str. Nichols, NC_021490.2), with its
// complete RefSeq annotation, served from web/examples.
const EXAMPLE_FILE = 'examples/GCF_000410535.2.gb';

async function loadExample() {
  setStatus('loading the example genome\u2026');
  const response = await fetch(EXAMPLE_FILE);
  if (!response.ok) {
    throw new Error('The example genome could not be loaded (' + response.status + ')');
  }
  const text = await response.text();
  await loadSequence(text);
  const wsTrack = plotter.tracks.find((track) => track.component === 2);
  if (wsTrack) setTrackFlip(wsTrack, true);

  // only the WS track runs the island finder: RY and MK stay as plain curves
  setStatus('finding islands on WS Disparity\u2026');
  for (const track of plotter.tracks.filter((entry) => entry.component === 2)) {
    await findIslands(track).catch(() => {});
  }
  await rotateToOffset(249999, {
    target: 'custom',
    label: 'original base 250,000 bp'
  });
  setStatus(
    'GCF_000410535.2 loaded \u00b7 ' + numberFormat.format(plotter.meta.length) +
      ' bases \u00b7 WS flipped \u00b7 islands found \u00b7 rotated to original base 250,000 bp'
  );
}

/* ------------------------------------------------------------------- events */

function dropTarget(zone, onFiles) {
  ['dragenter', 'dragover'].forEach((name) =>
    zone.addEventListener(name, (event) => {
      event.preventDefault();
      zone.classList.add('dragging');
    })
  );
  ['dragleave', 'drop'].forEach((name) =>
    zone.addEventListener(name, (event) => {
      event.preventDefault();
      zone.classList.remove('dragging');
    })
  );
  zone.addEventListener('drop', (event) => {
    const files = event.dataTransfer.files;
    if (files && files.length) onFiles(files);
  });
}

function wire() {
  // The menu entries are plain `#view` links, and every view reacts to the
  // hash: let the navigation happen instead of calling showView() here, because
  // showView() rewrites the hash with replaceState, which would make the link's
  // own jump a no-op and swallow the hashchange the views listen for.
  for (const item of document.querySelectorAll('.menu-item[data-view]')) {
    item.addEventListener('click', (event) => {
      if (location.hash === '#' + item.dataset.view) {
        event.preventDefault();
        showView(item.dataset.view);
      }
    });
  }
  window.addEventListener('hashchange', () => showView(location.hash.slice(1) || 'plotter'));
  bindMenu();

  // --------------------------------------------------------------------- home

  // The counters climb to their value the first time the database card is seen.
  (function animateStats() {
    const block = document.getElementById('home-stats');
    if (!block) return;
    const values = [...block.querySelectorAll('.home-stat-value')];

    function countUp(element) {
      const target = Number(element.dataset.count) || 0;
      const started = performance.now();
      const duration = 1400;
      function step(now) {
        const progress = Math.min(1, (now - started) / duration);
        // ease out, so the number settles instead of stopping dead
        const eased = 1 - Math.pow(1 - progress, 3);
        element.textContent = Math.round(target * eased).toLocaleString('en-US');
        if (progress < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }

    if (!('IntersectionObserver' in window)) {
      for (const element of values) {
        element.textContent = Number(element.dataset.count).toLocaleString('en-US');
      }
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.disconnect();
        for (const element of values) countUp(element);
      }
    }, { threshold: 0.25 });
    observer.observe(block);
  })();

  // Panels and cards lift in as they scroll into view.
  (function revealOnScroll() {
    const targets = [...document.querySelectorAll('.home-panel, .home-card')];
    if (!targets.length) return;
    if (!('IntersectionObserver' in window)) {
      for (const element of targets) element.classList.add('visible');
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('visible');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.12 });
    for (const element of targets) observer.observe(element);
  })();

  // ---------------------------------------------------------------- encoder
  addLayer(1, false);
  $('encoder-add-layer').addEventListener('click', () => {
    addLayer(1, false);
    if (encoder.session) encoderRun();
  });

  // ---------------------------------------------------------------- plotter
  $('load').addEventListener('click', () => {
    const text = $('sequence').value.trim();
    if (!text) {
      setStatus('Paste a sequence or choose a file', true);
      return;
    }
    loadSequence(text).catch((error) => setStatus(error.message, true));
  });

  $('example').addEventListener('click', () => {
    loadExample().catch((error) => setStatus(error.message, true));
  });

  $('add-track').addEventListener('click', () => {
    const track = addTrack(0);
    if (plotter.session) {
      refreshTrack(track).catch((error) => setStatus(error.message, true));
    }
  });

  $('reset-zoom').addEventListener('click', resetZoom);

  $('save-figure').addEventListener('click', () => {
    if (!plotter.meta) {
      setStatus('Load a sequence first', true);
      return;
    }
    const legend = $('legend');
    const legendHeight = legend
      ? Math.ceil(legend.getBoundingClientRect().height) + 16
      : 0;
    const redraw = () => draw();
    window.ZCurveExports.png(
      [plotCanvas],
      'zcurvedb-plot.png',
      {
        render: redraw,
        restore: redraw,
        extraHeight: legendHeight,
        drawExtra: (context, area) => drawPlotterLegend(context, area, legend)
      }
    ).catch((error) => setStatus('Could not save figure: ' + error.message, true));
  });

  $('save-results').addEventListener('click', downloadPlotterResults);

  $('rotate-ori').addEventListener('click', () => {
    rotateToTarget().catch((error) => setStatus(error.message, true));
  });
  $('rotate-target').addEventListener('change', updateRotateButton);
  $('rotate-position').addEventListener('input', updateRotateButton);

  $('clean').addEventListener('click', cleanPlotter);

  plotCanvas.addEventListener('mousemove', (event) => {
    if (plotter.drag) return;
    const index = indexAt(event.clientX);
    if (index === null) {
      plotter.hover = null;
      hidePlotHover();
      $('tooltip').hidden = true;
      return;
    }
    const rect = plotCanvas.getBoundingClientRect();
    const host = plotCanvas.parentElement.getBoundingClientRect();
    plotter.hover = { index };
    showPlotHover(index);
    const tooltip = $('tooltip');
    tooltip.hidden = false;
    tooltip.style.left = event.clientX - host.left + 'px';
    tooltip.style.top = event.clientY - host.top + 'px';
    const coordinate = displayedCoordinate(index);
    const lines = [
      (coordinate === null ? 'base ' : 'original base ') +
      numberFormat.format(coordinate === null ? index : coordinate)
    ];
    for (const track of plotter.tracks) {
      if (!track.values || !track.visible) continue;
      lines.push(
        COMPONENTS[track.component].label + '  ' + trackValue(track, index).toFixed(3)
      );
    }
    tooltip.textContent = lines.join('\n');
    tooltip.style.whiteSpace = 'pre';
  });

  const featureCanvas = $('feature-canvas');
  if (featureCanvas) {
    featureCanvas.addEventListener('mousemove', (event) => {
      const rect = featureCanvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const hit = featureLayout.find(
        (slot) => x >= slot.left && x <= slot.right && y >= slot.top && y <= slot.bottom
      );
      $('feature-hover').textContent = hit ? describeFeature(hit.feature) : '';
    });
    featureCanvas.addEventListener('mouseleave', () => {
      $('feature-hover').textContent = '';
    });
  }

  plotCanvas.addEventListener('mouseleave', () => {
    plotter.hover = null;
    hidePlotHover();
    $('tooltip').hidden = true;
  });

  plotCanvas.addEventListener('mousedown', (event) => {
    const rect = plotCanvas.getBoundingClientRect();
    hidePlotHover();
    $('tooltip').hidden = true;
    plotter.drag = { from: event.clientX - rect.left, to: event.clientX - rect.left };
    showPlotSelection(plotter.drag.from, plotter.drag.to);
  });

  plotCanvas.addEventListener('mousemove', (event) => {
    if (!plotter.drag) return;
    const rect = plotCanvas.getBoundingClientRect();
    plotter.drag.to = event.clientX - rect.left;
    showPlotSelection(plotter.drag.from, plotter.drag.to);
  });

  window.addEventListener('mouseup', () => {
    if (!plotter.drag) return;
    const drag = plotter.drag;
    plotter.drag = null;
    hidePlotSelection();
    const rect = plotCanvas.getBoundingClientRect();
    const from = Math.min(drag.from, drag.to);
    const to = Math.max(drag.from, drag.to);
    const first = plotter.tracks.find((track) => track.values);
    if (to - from < 8 || !plotter.view || !first) {
      return;
    }
    const plotWidth = rect.width - PAD.left - plotRightPad();
    const span = plotter.view.end - plotter.view.start;
    const start = plotter.view.start + ((from - PAD.left) / plotWidth) * span;
    const end = plotter.view.start + ((to - PAD.left) / plotWidth) * span;
    plotter.view = {
      start: Math.max(0, Math.floor(start)),
      end: Math.min(first.values.length, Math.ceil(end))
    };
    updateViewLabel();
    draw();
  });

  plotCanvas.addEventListener('dblclick', resetZoom);

  const plotFile = $('file-input');
  plotFile.addEventListener('change', () => {
    const file = plotFile.files && plotFile.files[0];
    if (!file) return;
    file
      .text()
      .then((text) => {
        $('sequence').value = text.slice(0, 200000);
        return loadSequence(text);
      })
      .catch((error) => setStatus(error.message, true));
  });

  dropTarget($('drop-zone'), (files) => {
    files[0]
      .text()
      .then((text) => {
        $('sequence').value = text.slice(0, 200000);
        return loadSequence(text);
      })
      .catch((error) => setStatus(error.message, true));
  });

  // ---------------------------------------------------------------- encoder
  $('encoder-clean').addEventListener('click', cleanEncoder);

  $('encoder-load').addEventListener('click', () => {
    const text = $('encoder-sequence').value.trim();
    if (!text) {
      setEncoderStatus('Paste a FASTA file or choose one', true);
      return;
    }
    encoderLoad(text).catch((error) => setEncoderStatus(error.message, true));
  });

  $('encoder-example').addEventListener('click', () => {
    const text = demoSequences(6, 3000);
    $('encoder-sequence').value = text;
    encoderLoad(text).catch((error) => setEncoderStatus(error.message, true));
  });

  $('encoder-run').addEventListener('click', () => {
    encoderRun().catch((error) => setEncoderStatus(error.message, true));
  });

  $('encoder-download').addEventListener('click', downloadEncoder);

  const encoderFile = $('encoder-file');
  encoderFile.addEventListener('change', () => {
    const files = Array.from(encoderFile.files || []);
    if (files.length === 0) return;
    Promise.all(files.map((file) => file.text()))
      .then((texts) => {
        const text = texts.join('\n');
        $('encoder-sequence').value = text.slice(0, 200000);
        return encoderLoad(text);
      })
      .catch((error) => setEncoderStatus(error.message, true));
  });

  dropTarget($('encoder-drop'), (files) => {
    Promise.all(Array.from(files).map((file) => file.text()))
      .then((texts) => {
        const text = texts.join('\n');
        $('encoder-sequence').value = text.slice(0, 200000);
        return encoderLoad(text);
      })
      .catch((error) => setEncoderStatus(error.message, true));
  });

  // --------------------------------------------------------------- database

  window.addEventListener('resize', () => draw());

  backend.health()
    .then((health) => {
      // the build stamp comes from the page itself, so a stale tab is visible
      const build = document.querySelector('meta[name="build"]');
      const stamp = build ? build.getAttribute('content') : '';
      // the sidebar carries the product version, major and minor only; the
      // build stamp lives on the About page where it is of use
      const product = String(health.version || '').replace(/\.0$/, '');
      $('sidebar-version').textContent = 'Version ' + product;
      $('about-version').textContent = stamp ? health.version + ' (' + stamp + ')' : health.version;
      $('about-components').textContent = health.components.map((entry) => entry.label).join(', ');
      $('about-host').textContent = location.host;
    })
    .catch(() => {
      $('sidebar-version').textContent = 'Version —';
    });
}

wire();

const search = new URLSearchParams(location.search);
showView(location.hash.slice(1) || search.get('view') || 'home');

// ?demo=plotter|encoder fills a view for a screenshot or a quick look, and
// &flip=1 inverts every Y axis so the flip can be inspected
const demo = search.get('demo');
if (demo === 'plotter') {
  showView('plotter');
  loadExample()
    .then(async () => {
      if (search.get('flip') !== '1') return null;
      const ws = plotter.tracks[2];
      setTrackFlip(ws, true);
      await refreshTrack(ws);
      await findIslands(ws);
      return null;
    })
    .catch((error) => setStatus(error.message, true));
} else if (demo === 'genbank') {
  showView('plotter');
  loadExample().catch((error) => setStatus(error.message, true));
} else if (demo === 'encoder') {
  showView('encoder');
  const text = demoSequences(6, 3000);
  $('encoder-sequence').value = text;
  $('encoder-scale').value = 'standard';
  for (const row of [...$('encoder-layers').querySelectorAll('.layer-row')].slice(1)) row.remove();
  const layer = $('encoder-layers').querySelector('.layer-row');
  if (layer) {
    layer.querySelector('.layer-k').value = '3';
    layer.querySelector('.layer-phase-input').checked = true;
    renderLayers();
  }
  encoderLoad(text).catch((error) => setEncoderStatus(error.message, true));
}
