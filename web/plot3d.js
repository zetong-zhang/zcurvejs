'use strict';

/* ZCURVEDB -- the three-dimensional plotter.
 *
 * The 2-D plotter draws one component against position. Here the position axis
 * is gone: every base advances the RY, MK and WS disparities, and the triple
 * (X, Y, Z) after that base is a point in space. The accumulated path is the
 * Z-curve of the sequence.
 *
 * Any number of sequences can share the space, which is what makes the view
 * useful: two genomes with the same composition but a different order trace
 * different shapes, and the difference is visible without a statistic.
 *
 * The component is fixed at X, Y, Z -- this view is a comparison, not a chooser.
 */

(function (global) {
  const PALETTE = [
    '#228be6', '#40c057', '#e8590c', '#7950f2',
    '#1098ad', '#d6336c', '#b8860b', '#495057'
  ];
  const MAX_POINTS = 1200;
  const MAX_SEQUENCES = 8;
  const DEFAULT_VIEW = { yaw: 0.45, pitch: 0.60, zoom: 0.76 };

  const state = {
    entries: [],
    nextId: 1,
    yaw: DEFAULT_VIEW.yaw,
    pitch: DEFAULT_VIEW.pitch,
    zoom: DEFAULT_VIEW.zoom,
    drag: null,
    hover: null,
    hitPoints: [],
    busy: 0,
    canvas: null,
    context: null,
    frame: 0
  };

  const $ = (id) => document.getElementById(id);

  function setStatus(text, isError = false) {
    const node = $('plot3d-status');
    if (!node) return;
    node.textContent = text;
    node.classList.toggle('error', Boolean(isError));
  }

  // ---------------------------------------------------------------- input

  // One FASTA or GenBank text may hold several records; each becomes a path.
  // A GenBank header is not sequence, and a FASTA header names the record that
  // follows it, so the two formats are tracked separately: only lines inside
  // ORIGIN, or under a `>` header, are read as bases.
  function splitRecords(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return [];

    const records = [];
    let current = null;
    let inSequence = false;
    let genbank = false;

    for (const raw of trimmed.split(/\r?\n/)) {
      const line = raw.trimEnd();

      if (line.startsWith('LOCUS')) {
        genbank = true;
        if (current && current.lines.length) records.push(current);
        current = { name: line.split(/\s+/)[1] || '', lines: [] };
        inSequence = false;
        continue;
      }
      if (line.startsWith('ORIGIN')) {
        inSequence = true;
        continue;
      }
      if (line.startsWith('//')) {
        if (current && current.lines.length) records.push(current);
        current = null;
        inSequence = false;
        continue;
      }
      if (line.startsWith('>')) {
        if (current && current.lines.length) records.push(current);
        current = { name: line.slice(1).trim().replace(/\s+/g, ' '), lines: [] };
        inSequence = true;
        continue;
      }
      if (genbank && !inSequence) continue;   // DEFINITION, FEATURES, qualifiers
      if (!inSequence) {
        // plain text: bases with no header at all
        if (!/^[A-Za-z\s\d]+$/.test(line)) continue;
        if (!current) current = { name: '', lines: [] };
      }

      const sequence = line.replace(/[\d\s]/g, '').toUpperCase();
      if (!sequence || !/^[A-Z]+$/.test(sequence)) continue;
      if (!current) current = { name: '', lines: [] };
      current.lines.push(sequence);
    }
    if (current && current.lines.length) records.push(current);

    return records
      .map((record) => ({ name: record.name, sequence: record.lines.join('') }))
      .filter((record) => record.sequence.length >= 20);
  }

  function baseComplement(base) {
    if (base === 'A') return 'T';
    if (base === 'T') return 'A';
    if (base === 'G') return 'C';
    if (base === 'C') return 'G';
    if (base === 'U') return 'A';
    return 'N';
  }

  function reverseComplement(sequence) {
    let out = '';
    for (let i = sequence.length - 1; i >= 0; i--) out += baseComplement(sequence[i]);
    return out;
  }

  function wrapFasta(name, sequence) {
    let text = '>' + name + '\n';
    for (let i = 0; i < sequence.length; i += 70) {
      text += sequence.slice(i, i + 70) + '\n';
    }
    return text;
  }

  // ---------------------------------------------------------------- curves

  // The three components, sampled down to a fixed number of points so that a
  // 5 Mbase genome costs the same to draw as a 5 kbase one.
  function shapeOf(x, y) {
    const classifier = global.ZCurveVShape;
    if (!classifier) {
      return { hasV: false, type: 'Unassessed', source: null, pORI: null, pTER: null };
    }
    const ry = classifier.classify(x.values);
    const mk = classifier.classify(y.values);
    const type = classifier.vTypeFor(ry.shape, mk.shape);
    if (type === 'Neither') {
      return { hasV: false, type, source: null, pORI: null, pTER: null };
    }
    const ryMkCorrelation = classifier.correlation(x.values, y.values);
    return {
      hasV: true,
      type,
      ...classifier.vPointsFor(ry, mk, null, ryMkCorrelation)
    };
  }

  function markerAt(x, y, z, position) {
    if (!Number.isInteger(position) || position < 0 || position >= x.values.length) return null;
    return {
      position,
      x: x.values[position],
      y: y.values[position],
      z: z.values[position]
    };
  }

  function smoothingOptions() {
    const toggle = $('plot3d-smooth');
    const sigma = $('plot3d-sigma');
    return {
      enabled: Boolean(toggle && toggle.checked),
      percent: sigma ? Number(sigma.value) : 0
    };
  }

  function applyEntrySmoothing(entry) {
    if (!entry.rawPoints || !entry.rawMarkers) return;
    const options = smoothingOptions();
    const sigma = global.ZCurvePlot3DSmooth.sigmaForPercent(entry.count, options.percent);
    entry.smoothing = options.enabled ? sigma : 0;
    entry.points = options.enabled
      ? global.ZCurvePlot3DSmooth.gaussianSmooth(entry.rawPoints, sigma)
      : entry.rawPoints;
    if (!options.enabled) {
      entry.shape = { ...entry.shape, markers: entry.rawMarkers };
      return;
    }
    const markers = {};
    for (const kind of ['pORI', 'pTER']) {
      const marker = entry.rawMarkers[kind];
      if (!marker) {
        markers[kind] = null;
        continue;
      }
      const index = global.ZCurvePlot3DSmooth.nearestSample(entry.positions, marker.position);
      markers[kind] = index < 0
        ? marker
        : {
            ...marker,
            x: entry.points[index * 3],
            y: entry.points[index * 3 + 1],
            z: entry.points[index * 3 + 2]
          };
    }
    entry.shape = { ...entry.shape, markers };
  }

  function applyAllSmoothing() {
    hideTooltip();
    for (const entry of state.entries) applyEntrySmoothing(entry);
    schedule();
  }

  async function trajectoryFor(session, requestedShape = null) {
    const [x, y, z] = await Promise.all([
      session.curve(0),
      session.curve(1),
      session.curve(2)
    ]);
    const shape = requestedShape
      ? { ...requestedShape, hasV: true }
      : shapeOf(x, y);
    const markers = shape.hasV
      ? {
          pORI: markerAt(x, y, z, shape.pORI),
          pTER: markerAt(x, y, z, shape.pTER)
        }
      : { pORI: null, pTER: null };
    const length = Math.min(x.values.length, y.values.length, z.values.length);
    const count = Math.min(MAX_POINTS, length);
    const stride = Math.max(1, Math.floor(length / count));
    const points = new Float32Array(count * 3);
    const positions = new Uint32Array(count);

    let written = 0;
    for (let i = 0; i < length && written < count; i += stride) {
      points[written * 3] = x.values[i];
      points[written * 3 + 1] = y.values[i];
      points[written * 3 + 2] = z.values[i];
      positions[written] = i;
      written++;
    }
    // the last base is where the curve ends, always worth keeping
    const last = length - 1;
    if (written === count) {
      points[(count - 1) * 3] = x.values[last];
      points[(count - 1) * 3 + 1] = y.values[last];
      points[(count - 1) * 3 + 2] = z.values[last];
      positions[count - 1] = last;
    } else {
      points[written * 3] = x.values[last];
      points[written * 3 + 1] = y.values[last];
      points[written * 3 + 2] = z.values[last];
      positions[written] = last;
      written++;
    }

    return {
      points: points.subarray(0, written * 3),
      positions: positions.subarray(0, written),
      count: written,
      length,
      shape: { ...shape, markers }
    };
  }

  async function addText(text, label) {
    if (state.entries.length >= MAX_SEQUENCES) {
      setStatus('Up to ' + MAX_SEQUENCES + ' sequences fit in one plot', true);
      return;
    }

    const records = splitRecords(text);
    if (!records.length) {
      setStatus('No sequence found: paste FASTA, GenBank or plain bases', true);
      return;
    }

    const backend = global.ZCurveBackend.current;
    let added = 0;

    for (const record of records) {
      if (state.entries.length >= MAX_SEQUENCES) {
        setStatus('Up to ' + MAX_SEQUENCES + ' sequences fit in one plot', true);
        break;
      }
      const name = record.name || (label ? label + ' ' + (added + 1) : 'sequence ' + (added + 1));
      setStatus('Computing ' + name + '…');
      try {
        const session = await backend.open(wrapFasta(name, record.sequence));
        const trajectory = await trajectoryFor(session);
        const id = state.nextId++;
        state.entries.push({
          id,
          name,
          length: trajectory.length,
          points: trajectory.points,
          positions: trajectory.positions,
          count: trajectory.count,
          shape: trajectory.shape,
          rawPoints: Float32Array.from(trajectory.points),
          rawMarkers: trajectory.shape.markers,
          smoothing: 0,
          originalShape: {
            type: trajectory.shape.type,
            source: trajectory.shape.source,
            pORI: trajectory.shape.pORI,
            pTER: trajectory.shape.pTER,
            hasV: trajectory.shape.hasV
          },
          originalSequence: record.sequence,
          rotated: false,
          rotating: false,
          rotationTarget: trajectory.shape.hasV ? 'origin' : 'custom',
          customPosition: '',
          colour: PALETTE[(id - 1) % PALETTE.length],
          visible: true
        });
        applyEntrySmoothing(state.entries[state.entries.length - 1]);
        added++;
        renderLegend();
        schedule();
      } catch (error) {
        setStatus('Could not compute ' + name + ': ' + error.message, true);
      }
    }

    if (added) {
      setStatus('Added ' + added + ' sequence' + (added === 1 ? '' : 's'));
    }
  }

  async function addFiles(files) {
    for (const file of files) {
      if (state.entries.length >= MAX_SEQUENCES) {
        setStatus('Up to ' + MAX_SEQUENCES + ' sequences fit in one plot', true);
        return;
      }
      try {
        const text = await file.text();
        await addText(text, file.name.replace(/\.[^.]+$/, ''));
      } catch (error) {
        setStatus('Could not read ' + file.name + ': ' + error.message, true);
      }
    }
  }

  // The example compares two genomes of the same species: the laboratory
  // strain and the pathogen. Same composition, different arrangement, which is
  // exactly the difference a path through space shows.
  const EXAMPLES = [
    { accession: 'GCF_000005845.2', label: 'E. coli K-12 MG1655' },
    { accession: 'GCF_000008865.2', label: 'E. coli O157:H7 Sakai' }
  ];

  // the same 2-bit payload the database view decodes
  function decodePacked(buffer, length, gaps) {
    const bytes = new Uint8Array(buffer);
    const codes = 'ACGT';
    const out = new Array(length);
    let gapIndex = 0;
    let packed = 0;
    for (let position = 0; position < length; position++) {
      if (gapIndex < gaps.length && position > gaps[gapIndex][1]) gapIndex++;
      if (gapIndex < gaps.length && position >= gaps[gapIndex][0]) {
        out[position] = 'N';
        continue;
      }
      const byte = bytes[packed >> 2];
      out[position] = codes[(byte >> (6 - 2 * (packed & 3))) & 3];
      packed++;
    }
    return out.join('');
  }

  // one stored genome, cut down to its first replicon: the chromosome is what
  // the comparison is about, not the plasmids that come with it
  async function genomeFromDatabase(accession) {
    const detailResponse = await fetch('api/database/genome/' + encodeURIComponent(accession));
    if (!detailResponse.ok) throw new Error('HTTP ' + detailResponse.status);
    const detail = await detailResponse.json();
    const replicon =
      (detail.repliconTable && detail.repliconTable[0]) || {
        name: accession,
        offset: 0,
        length: detail.length
      };

    const response = await fetch('api/database/sequence/' + encodeURIComponent(accession));
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const buffer = await response.arrayBuffer();
    const view = new DataView(buffer);
    const magic = String.fromCharCode(
      view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)
    );
    if (magic !== 'ZCS1') throw new Error('unexpected sequence payload');

    const length = view.getUint32(4, true);
    const gapCount = view.getUint32(8, true);
    const gaps = [];
    for (let i = 0; i < gapCount; i++) {
      gaps.push([view.getUint32(12 + i * 8, true), view.getUint32(16 + i * 8, true)]);
    }
    const whole = decodePacked(buffer.slice(12 + gapCount * 8), length, gaps);
    return whole.slice(replicon.offset, replicon.offset + replicon.length);
  }

  async function addExample() {
    removeAll();
    setStatus('Loading the example genomes…');
    try {
      for (const item of EXAMPLES) {
        const sequence = await genomeFromDatabase(item.accession);
        await addText(wrapFasta(item.label, sequence));
      }
      setStatus('Escherichia coli K-12 MG1655 and O157:H7 Sakai');
      return;
    } catch (error) {
      // no database behind the page: fall back to the genome it ships, drawn
      // twice so there is still something to compare
      removeAll();
      setStatus('The database is not available; using the bundled genome…');
      try {
        const response = await fetch('examples/GCF_000410535.2.gb');
        if (!response.ok) throw new Error('The example could not be loaded (' + response.status + ')');
        const records = splitRecords(await response.text());
        const sequence = records[0] ? records[0].sequence : '';
        if (!sequence) throw new Error('The example holds no sequence');
        await addText(wrapFasta('GCF_000410535.2 T. pallidum Nichols', sequence));
        await addText(wrapFasta('GCF_000410535.2 reverse complement', reverseComplement(sequence)));
        setStatus('Treponema pallidum subsp. pallidum str. Nichols and its reverse complement');
      } catch (fallbackError) {
        setStatus('The example failed: ' + fallbackError.message, true);
      }
    }
  }

  function removeAll() {
    hideTooltip();
    state.entries = [];
    state.nextId = 1;
    renderLegend();
    schedule();
  }

  function removeEntry(id) {
    hideTooltip();
    state.entries = state.entries.filter((entry) => entry.id !== id);
    // colours stay with the row they were given while it exists
    renderLegend();
    schedule();
  }

  async function setEntryRotation(entry, rotate) {
    if (entry.rotating) return;
    const selected = rotate
      ? global.ZCurveRotation.rotationTargetOffset({
          target: entry.rotationTarget,
          points: entry.originalShape,
          customPosition: entry.customPosition,
          length: entry.originalSequence.length
        })
      : { offset: null, error: '' };
    if (rotate && (!Number.isInteger(selected.offset) || selected.offset === 0)) {
      setStatus(selected.error || 'The sequence already starts at that position', true);
      return;
    }
    entry.rotating = true;
    renderLegend();
    setStatus((rotate ? 'Rotating ' : 'Restoring ') + entry.name + '…');
    try {
      let sequence = entry.originalSequence;
      let shape = entry.originalShape.hasV ? entry.originalShape : null;
      if (rotate) {
        const shifted = global.ZCurveRotation.rotateRecord(
          { sequence: entry.originalSequence },
          selected.offset
        );
        sequence = shifted.sequence;
        shape = entry.originalShape.hasV
          ? global.ZCurveRotation.shiftPoints(
              entry.originalShape,
              selected.offset,
              entry.originalSequence.length
            )
          : null;
      }
      const backend = global.ZCurveBackend.current;
      const session = await backend.open(wrapFasta(entry.name, sequence));
      const trajectory = await trajectoryFor(session, shape);
      if (!state.entries.includes(entry)) return;
      entry.length = trajectory.length;
      entry.points = trajectory.points;
      entry.positions = trajectory.positions;
      entry.count = trajectory.count;
      entry.shape = trajectory.shape;
      entry.rawPoints = Float32Array.from(trajectory.points);
      entry.rawMarkers = trajectory.shape.markers;
      applyEntrySmoothing(entry);
      entry.rotated = rotate;
      const targetName = entry.rotationTarget === 'origin'
        ? 'origin'
        : entry.rotationTarget === 'terminus'
          ? 'terminus'
          : 'Custom';
      setStatus(
        rotate
          ? 'Rotated ' + entry.name + ' to ' + targetName
          : 'Restored ' + entry.name + ' to its original orientation'
      );
    } catch (error) {
      setStatus('Could not rotate ' + entry.name + ': ' + error.message, true);
    } finally {
      entry.rotating = false;
      renderLegend();
      schedule();
    }
  }

  // ---------------------------------------------------------------- legend

  function renderLegend() {
    const list = $('plot3d-legend');
    if (!list) return;
    list.innerHTML = '';

    if (!state.entries.length) {
      const empty = document.createElement('li');
      empty.className = 'plot3d-empty';
      empty.textContent =
        'No sequence yet. Paste FASTA below, drop a file, or try the example.';
      list.append(empty);
      return;
    }

    for (const entry of state.entries) {
      const item = document.createElement('li');
      item.className = 'plot3d-legend-item' +
        (entry.visible ? '' : ' is-hidden') +
        (entry.rotated ? ' is-rotated' : '');
      item.dataset.id = String(entry.id);

      const swatch = document.createElement('span');
      swatch.className = 'plot3d-swatch';
      swatch.style.background = entry.colour;

      const index = document.createElement('span');
      index.className = 'plot3d-index';
      index.textContent = '#' + entry.id;

      const name = document.createElement('span');
      name.className = 'plot3d-name';
      name.textContent = entry.name;
      name.title = entry.name;

      const length = document.createElement('span');
      length.className = 'plot3d-length';
      length.textContent = formatBases(entry.length);

      const shape = document.createElement('span');
      shape.className = 'plot3d-shape';
      shape.textContent = entry.shape.hasV ? entry.shape.type : 'No V';
      shape.title = entry.shape.hasV
        ? entry.shape.source + ' · pORI ' + numberFormat.format(entry.shape.pORI + 1) +
          ' bp · pTER ' + numberFormat.format(entry.shape.pTER + 1) + ' bp'
        : 'RY and MK do not form a V-shape';

      const target = document.createElement('select');
      target.className = 'plot3d-target';
      target.setAttribute('aria-label', 'Rotation target for ' + entry.name);
      for (const [value, label, disabled] of [
        ['origin', 'Origin', !entry.originalShape.hasV],
        ['terminus', 'Terminus', !entry.originalShape.hasV],
        ['custom', 'Custom', false]
      ]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        option.disabled = disabled;
        target.append(option);
      }
      if (!entry.originalShape.hasV && entry.rotationTarget !== 'custom') {
        entry.rotationTarget = 'custom';
      }
      target.value = entry.rotationTarget;
      target.disabled = entry.rotating || entry.rotated;
      target.addEventListener('change', (event) => {
        event.stopPropagation();
        entry.rotationTarget = target.value;
        renderLegend();
      });
      target.addEventListener('click', (event) => event.stopPropagation());

      const position = document.createElement('input');
      position.type = 'number';
      position.className = 'plot3d-position';
      position.min = '1';
      position.max = String(entry.originalSequence.length);
      position.step = '1';
      position.placeholder = 'Base';
      position.value = entry.customPosition;
      position.hidden = entry.rotationTarget !== 'custom';
      position.disabled = entry.rotating || entry.rotated || entry.rotationTarget !== 'custom';
      position.setAttribute('aria-label', 'Custom rotation base for ' + entry.name);
      position.addEventListener('click', (event) => event.stopPropagation());
      position.addEventListener('change', () => {
        entry.customPosition = position.value;
        renderLegend();
      });

      const selectedTarget = global.ZCurveRotation.rotationTargetOffset({
        target: entry.rotationTarget,
        points: entry.originalShape,
        customPosition: entry.customPosition,
        length: entry.originalSequence.length
      });
      const rotateState = global.ZCurveRotation.rotationButtonState({
        hasRecord: true,
        offset: selectedTarget.offset,
        error: selectedTarget.error,
        rotation: entry.rotated ? { originalRecord: entry.originalSequence } : null
      });
      const rotate = document.createElement('button');
      rotate.type = 'button';
      rotate.className = 'plot3d-rotate' + (entry.rotated ? ' is-active' : '');
      rotate.textContent = entry.rotating ? '…' : rotateState.label;
      rotate.disabled = entry.rotating || rotateState.disabled;
      rotate.title = entry.rotating
        ? 'Recomputing this path'
        : rotateState.title;
      rotate.setAttribute('aria-pressed', String(entry.rotated));
      rotate.addEventListener('click', (event) => {
        event.stopPropagation();
        setEntryRotation(entry, !entry.rotated);
      });

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = entry.visible;
      toggle.title = 'Show or hide this path';
      toggle.addEventListener('change', () => {
        hideTooltip();
        entry.visible = toggle.checked;
        item.classList.toggle('is-hidden', !entry.visible);
        schedule();
      });

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'plot3d-remove';
      remove.textContent = '×';
      remove.title = 'Remove this path';
      remove.addEventListener('click', () => removeEntry(entry.id));

      item.addEventListener('click', (event) => {
        if (
          event.target === remove ||
          event.target === toggle ||
          event.target === rotate ||
          event.target === target ||
          event.target === position
        ) return;
        hideTooltip();
        toggle.checked = !toggle.checked;
        entry.visible = toggle.checked;
        item.classList.toggle('is-hidden', !entry.visible);
        schedule();
      });
      item.append(swatch, index, name, length, shape, target, position, rotate, toggle, remove);
      list.append(item);
    }
  }

  function formatBases(value) {
    if (value >= 1e6) return (value / 1e6).toFixed(2) + ' Mb';
    if (value >= 1e3) return (value / 1e3).toFixed(1) + ' kb';
    return value + ' bp';
  }

  // ---------------------------------------------------------------- drawing

  function boundsOf(entries) {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (const entry of entries) {
      if (!entry.visible) continue;
      const points = entry.points;
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i];
        const y = points[i + 1];
        const z = points[i + 2];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
    }

    if (!Number.isFinite(minX)) {
      return { minX: -1, maxX: 1, minY: -1, maxY: 1, minZ: -1, maxZ: 1 };
    }

    // the origin belongs to every curve and anchors the axes
    minX = Math.min(minX, 0);
    minY = Math.min(minY, 0);
    minZ = Math.min(minZ, 0);
    maxX = Math.max(maxX, 0);
    maxY = Math.max(maxY, 0);
    maxZ = Math.max(maxZ, 0);

    const pad = (maxX - minX + maxY - minY + maxZ - minZ) / 6 * 0.08;
    return {
      minX: minX - pad, maxX: maxX + pad,
      minY: minY - pad, maxY: maxY + pad,
      minZ: minZ - pad, maxZ: maxZ + pad
    };
  }

  // The three components are bounded by the sequence length, but not equally:
  // in a GC-rich genome the WS sum drifts hundreds of times further than RY or
  // MK, and a plot that kept the true proportions would be a needle. Each axis
  // is therefore mapped onto the same edge of the box, and the axis labels carry
  // the span it covers, so what the picture stretches is stated rather than
  // hidden. Every sequence shares one set of spans, which keeps comparisons fair.
  function makeCamera(bounds, width, height) {
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const sizeX = Math.max(1e-9, bounds.maxX - bounds.minX);
    const sizeY = Math.max(1e-9, bounds.maxY - bounds.minY);
    const sizeZ = Math.max(1e-9, bounds.maxZ - bounds.minZ);

    const yaw = state.yaw;
    const pitch = state.pitch;
    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);

    const half = Math.min(width, height) * 0.62 * state.zoom;
    const originX = width / 2;
    const originY = height / 2;

    function project(x, y, z) {
      // each axis onto [-1, 1]
      const nx = ((x - cx) / sizeX) * 2;
      const ny = ((y - cy) / sizeY) * 2;
      const nz = ((z - cz) / sizeZ) * 2;

      // yaw about the world's vertical axis
      const rx = nx * cosYaw - ny * sinYaw;
      const ry = nx * sinYaw + ny * cosYaw;

      // pitch: the world's Z rises on the screen
      const up = nz * cosPitch - ry * sinPitch;
      const depth = ry * cosPitch + nz * sinPitch;

      const near = 3 / (3 + depth * 0.35);
      return { x: originX + rx * half * near, y: originY - up * half * near, depth };
    }

    project.spans = { x: sizeX, y: sizeY, z: sizeZ };
    return project;
  }

  function schedule() {
    if (state.frame) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = 0;
      render();
    });
  }

  function render() {
    const canvas = state.canvas;
    if (!canvas) return;
    const context = state.context;
    const ratio = window.ZCurveExports?.pixelRatio
      ? window.ZCurveExports.pixelRatio()
      : window.devicePixelRatio || 1;
    const rect = canvas.parentElement.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);

    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const visible = state.entries.filter((entry) => entry.visible);
    if (!visible.length) {
      context.fillStyle = '#adb5bd';
      context.font = '14px system-ui, sans-serif';
      context.textAlign = 'center';
      context.fillText('Add a sequence to draw its Z-curve path.', width / 2, height / 2);
      return;
    }

    const bounds = boundsOf(visible);
    const project = makeCamera(bounds, width, height);

    drawBox(context, bounds, project);
    drawAxes(context, bounds, project);

    // far paths first, so the near ones sit on top
    state.hitPoints = [];
    const ordered = visible
      .map((entry) => {
        let sum = 0;
        const projected = new Float32Array((entry.points.length / 3) * 2);
        let at = 0;
        for (let i = 0; i < entry.points.length; i += 3) {
          const point = project(entry.points[i], entry.points[i + 1], entry.points[i + 2]);
          sum += point.depth;
          projected[at++] = point.x;
          projected[at++] = point.y;
          state.hitPoints.push({
            entry,
            index: i / 3,
            x: point.x,
            y: point.y,
            depth: point.depth
          });
        }
        return {
          entry,
          projected,
          depth: sum / Math.max(1, entry.points.length / 3)
        };
      })
      .sort((a, b) => b.depth - a.depth);

    for (const { entry, projected } of ordered) {
      drawPath(context, entry, projected);
    }

    drawShapeMarkers(context, project, ordered.map((item) => item.entry));
    drawHoverPoint(context, project, bounds);
    drawOriginMarker(context, project);
    drawScaleNote(context, project, width, height);
  }

  function drawBox(context, bounds, project) {
    const { minX, maxX, minY, maxY, minZ, maxZ } = bounds;
    const corners = [
      [minX, minY, minZ], [maxX, minY, minZ], [maxX, maxY, minZ], [minX, maxY, minZ],
      [minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ]
    ];
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7]
    ];
    const projected = corners.map(([x, y, z]) => project(x, y, z));

    context.save();
    context.strokeStyle = 'rgba(134, 142, 150, 0.22)';
    context.lineWidth = 1;
    for (const [a, b] of edges) {
      context.beginPath();
      context.moveTo(projected[a].x, projected[a].y);
      context.lineTo(projected[b].x, projected[b].y);
      context.stroke();
    }
    context.restore();
  }

  function drawAxes(context, bounds, project) {
    const origin = project(0, 0, 0);
    const axes = [
      { to: project(bounds.maxX, 0, 0), label: 'X · RY', colour: '#228be6' },
      { to: project(0, bounds.maxY, 0), label: 'Y · MK', colour: '#40c057' },
      { to: project(0, 0, bounds.maxZ), label: 'Z · WS', colour: '#e8590c' }
    ];

    context.save();
    context.lineWidth = 1.4;
    for (const axis of axes) {
      context.strokeStyle = axis.colour;
      context.globalAlpha = 0.75;
      context.beginPath();
      context.moveTo(origin.x, origin.y);
      context.lineTo(axis.to.x, axis.to.y);
      context.stroke();

      context.globalAlpha = 1;
      context.fillStyle = axis.colour;
      context.font = '600 11px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(axis.label, axis.to.x, axis.to.y - 10);
    }
    context.restore();
  }

  function drawPath(context, entry, projected) {
    if (projected.length < 4) return;

    context.save();
    context.strokeStyle = entry.colour;
    context.lineWidth = 1.6;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.globalAlpha = 0.9;
    context.beginPath();

    context.moveTo(projected[0], projected[1]);
    for (let i = 2; i < projected.length; i += 2) {
      context.lineTo(projected[i], projected[i + 1]);
    }
    context.stroke();
    context.restore();
  }

  function drawShapeMarkers(context, project, entries) {
    const labels = [];
    for (const entry of entries) {
      const markers = entry.shape && entry.shape.markers;
      if (!markers) continue;
      for (const kind of ['pTER', 'pORI']) {
        const marker = markers[kind];
        if (!marker) continue;
        const point = project(marker.x, marker.y, marker.z);
        context.save();
        context.lineWidth = 2;
        context.strokeStyle = entry.colour;
        context.fillStyle = kind === 'pORI' ? entry.colour : '#ffffff';
        if (kind === 'pORI') {
          context.beginPath();
          context.arc(point.x, point.y, 5, 0, Math.PI * 2);
          context.fill();
          context.strokeStyle = '#ffffff';
          context.lineWidth = 1.5;
          context.stroke();
        } else {
          context.fillRect(point.x - 4, point.y - 4, 8, 8);
          context.strokeRect(point.x - 4, point.y - 4, 8, 8);
        }
        context.restore();
        labels.push({
          text: '#' + entry.id + ' ' + kind,
          x: point.x,
          y: point.y,
          kind,
          colour: entry.colour
        });
      }
    }

    context.save();
    context.font = '600 10px system-ui, sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    for (const label of labels) {
      let left = label.x + 8;
      let top = label.y + (label.kind === 'pORI' ? -14 : 14);
      for (const placed of labels) {
        if (placed === label || !placed.box) continue;
        if (
          left < placed.box.right &&
          left + 58 > placed.box.left &&
          top < placed.box.bottom &&
          top + 16 > placed.box.top
        ) {
          top = placed.box.bottom + 2;
        }
      }
      const width = context.measureText(label.text).width + 8;
      label.box = { left, top: top - 8, right: left + width, bottom: top + 8 };
      context.fillStyle = 'rgba(255, 255, 255, 0.94)';
      context.fillRect(left, top - 8, width, 16);
      context.strokeStyle = label.colour;
      context.lineWidth = 1;
      context.strokeRect(left + 0.5, top - 7.5, width - 1, 15);
      context.fillStyle = label.colour;
      context.fillText(label.text, left + 4, top);
    }
    context.restore();
  }

  function drawHoverPoint(context, project, bounds) {
    if (!state.hover) return;
    const point = state.hitPoints.find(
      (candidate) =>
        candidate.entry.id === state.hover.entryId &&
        candidate.index === state.hover.index
    );
    if (!point) return;
    const index = point.index * 3;
    const value = {
      x: point.entry.points[index],
      y: point.entry.points[index + 1],
      z: point.entry.points[index + 2]
    };
    const floor = project(value.x, value.y, bounds.minZ);
    const xGuide = project(bounds.minX, value.y, bounds.minZ);
    const yGuide = project(value.x, bounds.minY, bounds.minZ);

    context.save();
    context.setLineDash([4, 4]);
    context.lineWidth = 1;
    context.strokeStyle = 'rgba(51, 65, 85, 0.52)';
    context.beginPath();
    context.moveTo(point.x, point.y);
    context.lineTo(floor.x, floor.y);
    context.lineTo(xGuide.x, xGuide.y);
    context.moveTo(floor.x, floor.y);
    context.lineTo(yGuide.x, yGuide.y);
    context.stroke();
    context.setLineDash([]);

    context.beginPath();
    context.arc(floor.x, floor.y, 2.8, 0, Math.PI * 2);
    context.fillStyle = '#ffffff';
    context.fill();
    context.strokeStyle = point.entry.colour;
    context.lineWidth = 1.5;
    context.stroke();

    context.beginPath();
    context.arc(point.x, point.y, 9, 0, Math.PI * 2);
    context.fillStyle = hexToRgba(point.entry.colour, 0.16);
    context.fill();
    context.beginPath();
    context.arc(point.x, point.y, 5, 0, Math.PI * 2);
    context.fillStyle = '#ffffff';
    context.fill();
    context.lineWidth = 2.5;
    context.strokeStyle = point.entry.colour;
    context.stroke();
    context.restore();
  }

  function drawOriginMarker(context, project) {
    const origin = project(0, 0, 0);
    context.save();
    context.fillStyle = '#343a40';
    context.beginPath();
    context.arc(origin.x, origin.y, 3, 0, Math.PI * 2);
    context.fill();
    context.font = '10px system-ui, sans-serif';
    context.fillStyle = '#868e96';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText('Start', origin.x + 7, origin.y + 8);
    context.restore();
  }

  function drawScaleNote(context, project, width, height) {
    context.save();
    context.fillStyle = '#868e96';
    context.font = '10.5px system-ui, sans-serif';
    context.textAlign = 'right';
    context.textBaseline = 'bottom';
    const spans = project.spans;
    context.fillText(
      'Axis spans · X ' + compact(spans.x) + ' · Y ' + compact(spans.y) + ' · Z ' + compact(spans.z),
      width - 12,
      height - 10
    );
    context.restore();
  }

  function compact(value) {
    if (value >= 1e6) return (value / 1e6).toFixed(1) + 'M';
    if (value >= 1e3) return Math.round(value / 1e3) + 'k';
    return String(Math.round(value));
  }

  // ---------------------------------------------------------------- events

  function hideTooltip() {
    const tooltip = $('plot3d-tooltip');
    if (tooltip) tooltip.hidden = true;
    if (state.canvas) state.canvas.classList.remove('is-hovering');
    if (state.hover) {
      state.hover = null;
      schedule();
    }
  }

  function nearestPoint(clientX, clientY) {
    const canvas = state.canvas;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    let bestDistance = 12 * 12;
    for (const point of state.hitPoints) {
      const dx = point.x - x;
      const dy = point.y - y;
      const distance = dx * dx + dy * dy;
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = point;
      }
    }
    return best;
  }

  function showPointTooltip(point, event) {
    const tooltip = $('plot3d-tooltip');
    if (!tooltip) return;
    const entry = point.entry;
    const index = point.index;
    const source = entry.positions && entry.positions[index] !== undefined
      ? entry.positions[index]
      : Math.round((index / Math.max(1, entry.count - 1)) * Math.max(0, entry.length - 1));
    const x = entry.points[index * 3];
    const y = entry.points[index * 3 + 1];
    const z = entry.points[index * 3 + 2];
    const percent = entry.length ? ((source + 1) / entry.length) * 100 : 0;
    const row = (label, value) =>
      '<div class="row"><span class="key">' + label + '</span><b>' + value + '</b></div>';
    const shapeRows = entry.shape && entry.shape.hasV
      ? row('V-shape', entry.shape.type + ' · ' + entry.shape.source) +
        row('pORI', numberFormat.format(entry.shape.pORI + 1) + ' bp') +
        row('pTER', numberFormat.format(entry.shape.pTER + 1) + ' bp')
      : row('V-shape', entry.shape ? entry.shape.type : 'Unassessed');
    const orientation = entry.rotated
      ? 'Rotated to ' + (
          entry.rotationTarget === 'origin'
            ? 'pORI'
            : entry.rotationTarget === 'terminus'
              ? 'pTER'
              : 'Custom'
        )
      : 'Original';
    const smoothing = entry.smoothing
      ? 'Gaussian (σ = ' + entry.smoothing.toFixed(1) + ' samples)'
      : 'Raw';
    tooltip.innerHTML =
      '<strong class="title"><span class="swatch"></span><span class="name"></span></strong>' +
      row('position', numberFormat.format(source + 1) + ' bp') +
      row('progress', percent.toFixed(1) + '%') +
      row('X · RY', numberFormat.format(x)) +
      row('Y · MK', numberFormat.format(y)) +
      row('Z · WS', numberFormat.format(z)) +
      shapeRows +
      row('orientation', orientation) +
      row('display', smoothing);
    const swatch = tooltip.querySelector('.swatch');
    swatch.style.background = entry.colour;
    tooltip.querySelector('.name').textContent = entry.name;
    tooltip.style.borderLeftColor = entry.colour;
    tooltip.hidden = false;
    state.canvas.classList.add('is-hovering');

    const host = state.canvas.parentElement.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    const pointerX = event.clientX - host.left;
    const pointerY = event.clientY - host.top;
    const gap = 14;
    let left = pointerX + gap;
    let top = pointerY + gap;
    if (left + box.width > host.width - 8) left = pointerX - box.width - gap;
    if (top + box.height > host.height - 8) top = pointerY - box.height - gap;
    tooltip.style.left = Math.round(Math.max(8, Math.min(host.width - box.width - 8, left))) + 'px';
    tooltip.style.top = Math.round(Math.max(8, Math.min(host.height - box.height - 8, top))) + 'px';
  }

  const numberFormat = new Intl.NumberFormat('en-US');

  function resetView() {
    state.yaw = DEFAULT_VIEW.yaw;
    state.pitch = DEFAULT_VIEW.pitch;
    state.zoom = DEFAULT_VIEW.zoom;
    schedule();
  }

  function bind() {
    state.canvas = $('plot3d-canvas');
    if (!state.canvas) return;
    state.context = state.canvas.getContext('2d');

    const canvas = state.canvas;
    let hoverFrame = 0;
    let pendingHover = null;

    canvas.addEventListener('pointerdown', (event) => {
      hideTooltip();
      state.drag = { x: event.clientX, y: event.clientY, yaw: state.yaw, pitch: state.pitch };
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('dragging');
    });

    canvas.addEventListener('pointermove', (event) => {
      if (state.drag) {
        const dx = event.clientX - state.drag.x;
        const dy = event.clientY - state.drag.y;
        state.yaw = state.drag.yaw + dx * 0.008;
        // dragging down tips the top of the box away from the viewer, the way a
        // trackball turns under the hand
        state.pitch = Math.max(-1.35, Math.min(1.35, state.drag.pitch - dy * 0.008));
        schedule();
        return;
      }
      pendingHover = { clientX: event.clientX, clientY: event.clientY };
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        const pointer = pendingHover;
        pendingHover = null;
        if (!pointer) return;
        const point = nearestPoint(pointer.clientX, pointer.clientY);
        if (!point) {
          hideTooltip();
          return;
        }
        const changed =
          !state.hover ||
          state.hover.entryId !== point.entry.id ||
          state.hover.index !== point.index;
        state.hover = { entryId: point.entry.id, index: point.index };
        showPointTooltip(point, pointer);
        if (changed) schedule();
      });
    });

    const release = (event) => {
      if (!state.drag) return;
      state.drag = null;
      canvas.classList.remove('dragging');
      if (event && event.pointerId !== undefined && canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);

    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      hideTooltip();
      const factor = Math.exp(-event.deltaY * 0.0012);
      state.zoom = Math.max(0.3, Math.min(8, state.zoom * factor));
      schedule();
    }, { passive: false });

    canvas.addEventListener('dblclick', resetView);

    canvas.addEventListener('pointerleave', () => {
      if (hoverFrame) cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
      pendingHover = null;
      hideTooltip();
    });

    window.addEventListener('resize', schedule);

    $('plot3d-add').addEventListener('click', () => {
      const text = $('plot3d-sequence').value;
      if (!text.trim()) {
        setStatus('Paste a sequence first', true);
        return;
      }
      addText(text).then(() => {
        $('plot3d-sequence').value = '';
      });
    });

    $('plot3d-example').addEventListener('click', () => {
      addExample().catch((error) => setStatus(error.message, true));
    });

    $('plot3d-save').addEventListener('click', () => {
      if (window.ZCurveExports) {
        window.ZCurveExports.png(
          [canvas],
          'zcurvedb-3d.png',
          { render, restore: render }
        ).catch((error) => setStatus('Could not save figure: ' + error.message, true));
      }
    });

    $('plot3d-clear').addEventListener('click', () => {
      removeAll();
      $('plot3d-sequence').value = '';
      setStatus('cleared');
    });

    const smoothToggle = $('plot3d-smooth');
    const sigmaInput = $('plot3d-sigma');
    const updateSigmaState = () => {
      sigmaInput.disabled = !smoothToggle.checked;
    };
    smoothToggle.addEventListener('change', () => {
      updateSigmaState();
      applyAllSmoothing();
    });
    sigmaInput.addEventListener('input', applyAllSmoothing);
    updateSigmaState();

    const input = $('plot3d-file');
    input.addEventListener('change', () => {
      if (input.files && input.files.length) addFiles([...input.files]);
      input.value = '';
    });

    const drop = $('plot3d-drop');
    for (const type of ['dragenter', 'dragover']) {
      drop.addEventListener(type, (event) => {
        event.preventDefault();
        drop.classList.add('dragging');
      });
    }
    for (const type of ['dragleave', 'drop']) {
      drop.addEventListener(type, (event) => {
        event.preventDefault();
        drop.classList.remove('dragging');
      });
    }
    drop.addEventListener('drop', (event) => {
      const files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) addFiles([...files]);
    });

    renderLegend();
    schedule();
  }

  global.Plot3D = {
    // the panel is hidden until its view opens, so the canvas is only measured
    // when it actually has a size
    refresh() {
      if (!state.canvas) bind();
      schedule();
    },
    reset: resetView
  };
})(window);
