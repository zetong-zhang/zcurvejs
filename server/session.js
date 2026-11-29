'use strict';

// Sequences kept in memory between requests, so changing a parameter does not
// mean uploading the genome again.  A FASTA file keeps all of its records: the
// plotter uses the first one, the encoder walks through all of them.

const { randomUUID } = require('node:crypto');

const MAX_SEQUENCES = 8;
const TTL_MS = 30 * 60 * 1000;

class Store {
  constructor({ limit = MAX_SEQUENCES, ttl = TTL_MS } = {}) {
    this.limit = limit;
    this.ttl = ttl;
    this.entries = new Map(); // id -> { records, meta, used }
  }

  // `records` is [{ header, bytes }], the first one being the default.
  put(records, meta) {
    this.evict();
    const id = randomUUID();
    this.entries.set(id, { records, meta, used: Date.now() });
    return id;
  }

  get(id) {
    const entry = this.entries.get(id);
    if (!entry) {
      return null;
    }
    entry.used = Date.now();
    return entry;
  }

  // Least recently used first, so the newest genome survives a burst.
  evict() {
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      if (now - entry.used > this.ttl) {
        this.entries.delete(id);
      }
    }
    while (this.entries.size >= this.limit) {
      const oldest = [...this.entries.entries()].sort((a, b) => a[1].used - b[1].used)[0];
      this.entries.delete(oldest[0]);
    }
  }

  get size() {
    return this.entries.size;
  }
}

module.exports = { Store };
