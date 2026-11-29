'use strict';

// CDS skew and its V-shape classification.
//
// The curve advances by +1 for a forward CDS and -1 for a reverse CDS, ordered
// by the average coordinate of the CDS. Its shape is read with the same
// endpoint-closure, smoothing, monotone-run and straightness process used for
// the RY and MK disparities.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ZCurveCdsSkew = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MIN_CDS = 100;

  function circularCenter(segments, length) {
    let sin = 0;
    let cos = 0;
    let total = 0;
    for (const [rawStart, rawEnd] of segments) {
      const start = Number(rawStart);
      const end = Number(rawEnd);
      const size = end - start;
      if (!(size > 0) || !Number.isFinite(start) || !Number.isFinite(end)) continue;
      const angle = (2 * Math.PI * ((start + end) / 2)) / length;
      sin += size * Math.sin(angle);
      cos += size * Math.cos(angle);
      total += size;
    }
    if (!(total > 0)) return null;
    const angle = Math.atan2(sin, cos);
    return ((angle / (2 * Math.PI)) * length + length) % length;
  }

  function cdsGenes(features, length, options = {}) {
    if (!Array.isArray(features) || !(length > 0)) return [];
    const genes = [];
    for (const feature of features) {
      const server = options.format === 'server';
      const isCds = server
        ? feature.key === 'c'
        : feature.type === 'CDS' || feature.key === 'c' || feature.coding === true;
      if (!isCds) continue;
      if (server && options.replicon !== undefined && feature.replicon !== options.replicon) continue;
      const segments =
        server ? feature.intervals : feature.segments || [[feature.start, feature.end]];
      const position = circularCenter(segments || [], length);
      if (position === null) continue;
      genes.push({
        position,
        step: Number(feature.strand) < 0 ? -1 : 1
      });
    }
    genes.sort((left, right) => left.position - right.position);
    return genes;
  }

  function curve(features, length, options = {}) {
    const genes = cdsGenes(features, length, options);
    if (genes.length < MIN_CDS) return null;
    return curveFromGenes(genes, length);
  }

  function curveFromGenes(genes, length) {
    const values = new Float64Array(length);
    let value = 0;
    let gene = 0;
    for (let position = 0; position < length; position++) {
      while (gene < genes.length && Math.round(genes[gene].position) <= position) {
        value += genes[gene].step;
        gene++;
      }
      values[position] = value;
    }
    return values;
  }

  function detrend(values) {
    const result = Float64Array.from(values);
    if (result.length < 2) return result;
    const slope = (result[result.length - 1] - result[0]) / (result.length - 1);
    for (let i = 0; i < result.length; i++) result[i] -= slope * i;
    return result;
  }

  function shapeClassifier() {
    if (
      typeof globalThis !== 'undefined' &&
      globalThis.ZCurveVShape &&
      typeof globalThis.ZCurveVShape.classify === 'function'
    ) {
      return globalThis.ZCurveVShape;
    }
    if (typeof module !== 'undefined' && module.exports) {
      return require('../server/genome-shape');
    }
    return null;
  }

  function classify(features, length, options = {}) {
    const genes = cdsGenes(features, length, options);
    if (genes.length < MIN_CDS) {
      return {
        shape: 'other',
        reason: genes.length ? 'too few CDS records' : 'no CDS records',
        runs: 0,
        turns: [],
        amplitude: 0,
        quality: 0,
        peak: null,
        trough: null,
        samples: genes.length,
        cdsCount: genes.length
      };
    }

    const classifier = shapeClassifier();
    if (!classifier) {
      return {
        shape: 'other',
        reason: 'the shared curve classifier is unavailable',
        runs: 0,
        turns: [],
        amplitude: 0,
        quality: 0,
        peak: null,
        trough: null,
        samples: genes.length,
        cdsCount: genes.length
      };
    }
    const result = classifier.classify(curveFromGenes(genes, length));
    return {
      ...result,
      reason: result.shape === 'V'
        ? ''
        : result.runs === 2
          ? 'two runs do not pass the straightness threshold'
          : 'the curve does not form a V',
      cdsCount: genes.length
    };
  }

  return {
    MIN_CDS,
    classify,
    curve,
    cdsGenes,
    circularCenter,
    detrend
  };
});
