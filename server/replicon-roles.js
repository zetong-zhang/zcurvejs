'use strict';

// Chromosome roles come from the assembly's sequence report. The local store
// knows a replicon's accession, length and topology but not whether that
// molecule is a chromosome or a plasmid. Length alone cannot answer the
// question: some plasmids are larger than secondary chromosomes.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const CACHE_VERSION = 1;
const REPORT_URL =
  'https://api.ncbi.nlm.nih.gov/datasets/v2alpha/genome/accession/';

function normalize(value) {
  return String(value || '').trim().replace(/\.\d+$/, '').toUpperCase();
}

function cachePath(root, accession) {
  const name = String(accession || '').trim();
  return path.join(root, 'replicon-types', name.slice(0, 2), name + '.json.gz');
}

function cachedReport(root, accession) {
  const file = cachePath(root, accession);
  if (!fs.existsSync(file)) return null;
  try {
    const value = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    return value.version === CACHE_VERSION && Array.isArray(value.reports) ? value.reports : null;
  } catch {
    return null;
  }
}

function storeReport(root, accession, reports) {
  const file = cachePath(root, accession);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      zlib.gzipSync(JSON.stringify({ version: CACHE_VERSION, reports }))
    );
  } catch {
    // A read-only database still works; the report stays in memory.
  }
}

async function fetchReport(accession, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch is not available');
  const response = await fetchImpl(REPORT_URL + encodeURIComponent(accession) + '/sequence_reports', {
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('NCBI sequence report answered HTTP ' + response.status);
  const body = await response.json();
  if (!body || !Array.isArray(body.reports)) {
    throw new Error('NCBI sequence report has no reports');
  }
  return body.reports;
}

const memory = new Map();

async function reportsFor(root, accession, fetchImpl) {
  const key = root + '\0' + accession;
  if (memory.has(key)) return memory.get(key);
  let reports = cachedReport(root, accession);
  if (!reports) {
    reports = await fetchReport(accession, fetchImpl);
    storeReport(root, accession, reports);
  }
  memory.set(key, reports);
  return reports;
}

function indexReports(reports) {
  const exact = new Map();
  const normalized = new Map();
  for (const report of reports || []) {
    for (const value of [
      report.refseq_accession,
      report.genbank_accession,
      report.sequence_name
    ]) {
      const literal = String(value || '').trim().toUpperCase();
      const key = normalize(value);
      if (literal && !exact.has(literal)) exact.set(literal, report);
      if (key && !normalized.has(key)) normalized.set(key, report);
    }
  }
  return { exact, normalized };
}

// Complete chromosome molecules take part in the shape reading. A draft genome
// can instead have one dominant chromosome-labelled scaffold; that fallback is
// handled below, while plasmids, organelles and fragments stay out.
function selectChromosomes(replicons, reports) {
  const index = indexReports(reports);
  const reportOrder = new Map((reports || []).map((report, position) => [report, position]));
  const selected = [];
  const excluded = [];
  const chromosomeScaffolds = [];
  let chromosomeScaffoldLength = 0;
  for (const replicon of replicons || []) {
    const literal = String(replicon.name || '').trim().toUpperCase();
    const report = index.exact.get(literal) || index.normalized.get(normalize(literal));
    const type = report && report.assigned_molecule_location_type;
    const complete = report && report.role === 'assembled-molecule';
    if (complete && String(type || '').toLowerCase() === 'chromosome') {
      selected.push({ replicon, report });
    } else {
      if (report && String(type || '').toLowerCase() === 'chromosome') {
        chromosomeScaffolds.push({ replicon, report });
        chromosomeScaffoldLength += Number(replicon.length) || 0;
      }
      excluded.push({
        name: replicon.name,
        type: type || report?.role || 'unknown',
        role: report?.role || 'unmatched',
        topology: replicon.topology || ''
      });
    }
  }

  // A draft assembly can store the chromosome as an unplaced scaffold. When
  // one chromosome-labelled scaffold dominates all such sequence, it is the
  // chromosome rather than one fragment among many; the smaller scaffolds stay
  // excluded. A fragmented chromosome has no dominant member and is not read.
  chromosomeScaffolds.sort(
    (left, right) => (Number(right.replicon.length) || 0) - (Number(left.replicon.length) || 0)
  );
  const dominant = chromosomeScaffolds[0];
  if (
    selected.length === 0 &&
    dominant &&
    chromosomeScaffoldLength > 0 &&
    dominant.replicon.length >= 100_000 &&
    dominant.replicon.length / chromosomeScaffoldLength >= 0.9
  ) {
    selected.push(dominant);
    const name = dominant.replicon.name;
    const excludedAt = excluded.findIndex((entry) => entry.name === name);
    if (excludedAt >= 0) excluded.splice(excludedAt, 1);
  }

  selected.sort((left, right) => {
    const a = Number.isFinite(left.report.sort_order)
      ? left.report.sort_order
      : reportOrder.get(left.report);
    const b = Number.isFinite(right.report.sort_order)
      ? right.report.sort_order
      : reportOrder.get(right.report);
    return a - b;
  });
  return {
    chromosomes: selected.map((entry, index) => ({
      ...entry.replicon,
      role: index === 0 ? 'primary' : 'secondary'
    })),
    excluded
  };
}

async function chromosomesFor(root, accession, replicons, options = {}) {
  if (Array.isArray(options.repliconTypes)) {
    return selectChromosomes(replicons, options.repliconTypes);
  }
  const reports = await reportsFor(root, accession, options.fetch);
  return selectChromosomes(replicons, reports);
}

module.exports = {
  cachePath,
  chromosomesFor,
  fetchReport,
  normalize,
  reportsFor,
  selectChromosomes
};
