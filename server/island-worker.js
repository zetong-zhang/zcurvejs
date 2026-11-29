'use strict';

// One island calculation per worker thread: the work is CPU bound, and the batch
// runs several at a time.

const { parentPort } = require('node:worker_threads');

const calibrate = require('./island-calibrate');

parentPort.on('message', (job) => {
  try {
    const result = job.mode === 'plotter-defaults'
      ? calibrate.plotterDefaults(job.options)
      : calibrate.calibrate(job.options);
    // the islands of the chosen scale are kept; the rest of the table without
    // them, so the table stays small
    const table = result.table.map((row) => ({
      window: row.window,
      sigma: row.sigma,
      minR: row.minR,
      count: row.count,
      atRich: row.atRich,
      gcRich: row.gcRich,
      medianLength: row.medianLength,
      longest: row.longest,
      covered: row.covered
    }));
    parentPort.postMessage({
      ok: true,
      result: {
        accessor: job.accessor,
        replicon: job.repliconName,
        alpha: result.alpha,
        policy: result.policy,
        chosen: result.chosen,
        reason: result.reason,
        skipped: result.skipped,
        table,
        islands: result.islands || [],
        segments: result.segments || []
      }
    });
  } catch (error) {
    parentPort.postMessage({ ok: false, error: error.message });
  }
});
