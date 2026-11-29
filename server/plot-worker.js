'use strict';

// Binning a genome is a tight synchronous loop over every base: a 3.4 Gbp
// genome holds the thread for tens of seconds. Running it here keeps the HTTP
// server responsive while a big curve is being computed.

const { parentPort } = require('node:worker_threads');
const { columns } = require('./database-plot');

parentPort.on('message', (message) => {
  try {
    const result = columns(message.options);
    parentPort.postMessage({ id: message.id, ok: true, result });
  } catch (error) {
    parentPort.postMessage({ id: message.id, ok: false, error: error.message });
  }
});
