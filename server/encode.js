'use strict';

// Turning a set of sequences into a matrix of Z-curve parameters, and the two
// scalers that make those columns comparable.

// `zParam` comes from the native addon on the server and from the WebAssembly
// core in the browser; `bindZParam` is how the latter plugs in.
let boundZParam = null;

function bindZParam(fn) {
  boundZParam = fn;
}

function zParamImpl() {
  if (boundZParam) return boundZParam;
  boundZParam = require('..').zParam;
  return boundZParam;
}

const MAX_RECORDS = 2000;
const MAX_LAYERS = 8;
const MAX_LAYER_COLUMNS = 1000;

// One layer is one encoding: a k-mer length and whether the three phases are
// also encoded. `layers` is the general form; `k`/`phase` remain accepted as a
// shorthand for a single layer.
function normalizeLayers(options = {}) {
  let layers = options.layers;
  if (!layers || !layers.length) {
    layers = [{ k: options.k === undefined ? 1 : options.k, phase: Boolean(options.phase) }];
  }
  if (!Array.isArray(layers)) {
    const error = new Error('layers must be an array');
    error.status = 400;
    throw error;
  }
  if (layers.length > MAX_LAYERS) {
    const error = new Error('at most ' + MAX_LAYERS + ' layers can be encoded at once');
    error.status = 400;
    throw error;
  }

  const cleaned = layers.map((layer, index) => {
    const k = Number(layer && layer.k);
    if (!Number.isInteger(k) || k < 1 || k > 4) {
      const error = new Error('layer ' + (index + 1) + ': k must be an integer in [1, 4]');
      error.status = 400;
      throw error;
    }
    return { k, phase: Boolean(layer && layer.phase) };
  });

  let columns = 0;
  for (const layer of cleaned) {
    const width = columnNames(layer.k, layer.phase).length;
    if (width > MAX_LAYER_COLUMNS) {
      const error = new Error(
        'layer k=' + layer.k + (layer.phase ? ' with phases' : '') + ' needs ' + width +
        ' columns, over the limit of ' + MAX_LAYER_COLUMNS
      );
      error.status = 400;
      throw error;
    }
    columns += width;
  }
  if (columns > MAX_LAYER_COLUMNS) {
    const error = new Error(
      'the layers together need ' + columns + ' columns, over the limit of ' + MAX_LAYER_COLUMNS
    );
    error.status = 400;
    throw error;
  }

  return cleaned;
}

// Column names in output order: phase (optional), k-mer context, component.
function columnNames(k, phase) {
  const contexts = 4 ** (k - 1);
  let width = 0;
  for (let size = contexts; size > 1; size /= 4) {
    width++;
  }
  const bases = 'ACGT';
  const names = [];
  for (let p = 0; p < (phase ? 3 : 1); p++) {
    for (let context = 0; context < contexts; context++) {
      let label = '';
      if (contexts > 1) {
        const digits = context.toString(4).padStart(width, '0');
        label = digits.split('').map((digit) => bases[Number(digit)]).join('') + '.';
      }
      if (phase) {
        label = 'p' + p + '.' + label;
      }
      for (const component of ['x', 'y', 'z']) {
        names.push(label + component);
      }
    }
  }
  return names;
}

// Scaling is per column, across the sequences -- the usual feature-matrix
// convention: a column that never varies becomes zero rather than NaN.
function scaleColumns(rows, kind) {
  const rowCount = rows.length;
  const columnCount = rowCount ? rows[0].length : 0;
  if (kind === 'none' || rowCount === 0) {
    return { values: rows, columns: [] };
  }

  const columns = [];
  for (let j = 0; j < columnCount; j++) {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (let i = 0; i < rowCount; i++) {
      const value = rows[i][j];
      if (value < min) min = value;
      if (value > max) max = value;
      sum += value;
    }
    const mean = sum / rowCount;
    if (kind === 'standard') {
      let squares = 0;
      for (let i = 0; i < rowCount; i++) {
        const delta = rows[i][j] - mean;
        squares += delta * delta;
      }
      columns.push({ mean, std: Math.sqrt(squares / rowCount) });
    } else {
      columns.push({ min, max });
    }
  }

  const values = rows.map((row) =>
    row.map((value, j) => {
      const column = columns[j];
      if (kind === 'standard') {
        return column.std > 0 ? (value - column.mean) / column.std : 0;
      }
      const range = column.max - column.min;
      return range > 0 ? (value - column.min) / range : 0;
    })
  );
  return { values, columns };
}

function encodeRecords(records, options = {}) {
  if (records.length > MAX_RECORDS) {
    const error = new Error('at most ' + MAX_RECORDS + ' sequences can be encoded at once');
    error.status = 413;
    throw error;
  }

  const scale = options.scale === undefined ? 'none' : options.scale;
  const layers = normalizeLayers(options);
  const zParam = zParamImpl();

  // each layer contributes its own block of columns, labelled by k and phase
  const names = [];
  const blocks = [];
  for (const layer of layers) {
    const label =
      'k' + layer.k + (layer.phase ? '[ph]' : '');
    const layerNames = columnNames(layer.k, layer.phase);
    const from = names.length;
    for (const name of layerNames) names.push(label + '.' + name);
    blocks.push({
      k: layer.k,
      phase: layer.phase,
      label,
      from,
      to: names.length,
      columns: layerNames.length
    });
  }

  const rows = records.map((record) => {
    const row = [];
    for (const layer of layers) {
      const values = zParam(record.bytes, { k: layer.k, phase: layer.phase });
      for (let i = 0; i < values.length; i++) row.push(values[i]);
    }
    return row;
  });
  const scaled = scaleColumns(rows, scale);

  return {
    names,
    values: scaled.values,
    layers: blocks,
    scaling: { kind: scale, columns: scaled.columns },
    rows: rows.length,
    columns: names.length,
    sequences: records.map((record) => ({ header: record.header, length: record.bytes.length }))
  };
}

const zcurveEncodeExports = {
  MAX_LAYERS,
  MAX_RECORDS,
  bindZParam,
  columnNames,
  encodeRecords,
  normalizeLayers,
  scaleColumns
};

// The same file runs in Node and in the page.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = zcurveEncodeExports;
} else if (typeof window !== 'undefined') {
  window.ZCurveEncode = zcurveEncodeExports;
}
