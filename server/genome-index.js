'use strict';

// A counting index of a stored genome: how many A, C, G and T each block of
// 4096 packed bases holds.
//
// Every quantity the database figure needs is a function of those counts. The
// value of the cumulative curve at a position is the number of each base before
// it, and the detrend slope the primed curve needs is the totals divided by the
// length -- both come out of the counts without walking a base at a time. A
// window of a quarter of a gigabase therefore costs a lookup per block and per
// column instead of a step per base.
//
// The index is built once, on demand, and kept beside the genome: three
// gigabases need 13 MB, a second of reading and a couple of seconds of counting,
// and every figure afterwards is immediate.
//
// The counts are of the packed stream, which holds no gaps, so a window is
// mapped from genome coordinates to packed coordinates by the caller.

const fs = require('node:fs');
const path = require('node:path');

const BLOCK = 4096;
const MAGIC = 'ZCIDX1';
const HEADER = 16;

// the four counts of two packed bytes, eight bases
const PAIRS = new Uint8Array(65536 * 4);
for (let value = 0; value < 65536; value++) {
  for (let k = 0; k < 8; k++) {
    PAIRS[value * 4 + ((value >> (14 - 2 * k)) & 3)] += 1;
  }
}

// the four counts of one packed byte
const BYTES = new Uint8Array(256 * 4);
for (let value = 0; value < 256; value++) {
  for (let k = 0; k < 4; k++) {
    BYTES[value * 4 + ((value >> (6 - 2 * k)) & 3)] += 1;
  }
}

const cache = new Map();
const CACHE_LIMIT = 3;

function indexPathFor(sequencePath) {
  return sequencePath.replace(/\.seq$/, '.idx');
}

function packedBases(length, gaps) {
  let bases = length;
  for (const [start, end] of gaps || []) bases -= end - start + 1;
  return bases;
}

// ------------------------------------------------------------------- the build

function build(sequencePath, length, gaps) {
  const total = packedBases(length, gaps);
  const blocks = Math.ceil(total / BLOCK);
  const counts = new Uint16Array(blocks * 4);
  if (!blocks) return { blockSize: BLOCK, blocks: 0, counts };

  const fd = fs.openSync(sequencePath, 'r');
  const buffer = Buffer.allocUnsafe(4 << 20);
  const perBlock = (BLOCK / 8) * 2; // bytes in one block
  let offset = 0;
  let block = 0;
  let within = 0; // bytes already counted in this block
  let a = 0;
  let c = 0;
  let g = 0;
  let t = 0;

  // The counts of a block are kept in locals and written once, so the inner
  // loop is a table lookup and four additions per eight bases rather than four
  // writes into a typed array.
  const flush = () => {
    counts[block * 4] = a;
    counts[block * 4 + 1] = c;
    counts[block * 4 + 2] = g;
    counts[block * 4 + 3] = t;
    a = 0;
    c = 0;
    g = 0;
    t = 0;
    within = 0;
    block++;
  };

  try {
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, offset);
      if (read <= 0) break;
      offset += read;
      let i = 0;

      while (i + 1 < read) {
        const pairs = Math.min((perBlock - within) >> 1, (read - i) >> 1);
        const stop = i + pairs * 2;
        for (; i < stop; i += 2) {
          const at = ((buffer[i] << 8) | buffer[i + 1]) * 4;
          a += PAIRS[at];
          c += PAIRS[at + 1];
          g += PAIRS[at + 2];
          t += PAIRS[at + 3];
        }
        within += pairs * 2;
        if (within === perBlock) flush();
      }

      if (i < read) {
        // one byte left: four bases, and a block always holds a whole number of
        // bytes, so this cannot cross a block boundary
        const at = buffer[i] * 4;
        a += BYTES[at];
        c += BYTES[at + 1];
        g += BYTES[at + 2];
        t += BYTES[at + 3];
        within += 1;
        if (within >= perBlock) flush();
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  // a last block that the file ended inside of
  if (block < blocks) flush();

  return { blockSize: BLOCK, blocks, counts };
}

// ------------------------------------------------------------------- the file

function remember(sequencePath, value) {
  cache.set(sequencePath, value);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return value;
}

function load(sequencePath) {
  if (cache.has(sequencePath)) {
    const value = cache.get(sequencePath);
    cache.delete(sequencePath);
    return remember(sequencePath, value);
  }

  const file = indexPathFor(sequencePath);
  if (!fs.existsSync(file)) return null;

  const raw = fs.readFileSync(file);
  if (raw.length < HEADER || raw.toString('latin1', 0, 6) !== MAGIC) return null;
  const blockSize = raw.readUInt32LE(8);
  const blocks = raw.readUInt32LE(12);
  if (blockSize !== BLOCK || raw.length < HEADER + blocks * 8) return null;

  // the body is already the counts, little endian: a view over the buffer is a
  // copy of six million numbers skipped
  let counts;
  try {
    counts = new Uint16Array(raw.buffer, raw.byteOffset + HEADER, blocks * 4);
  } catch {
    counts = new Uint16Array(blocks * 4);
    for (let i = 0; i < counts.length; i++) counts[i] = raw.readUInt16LE(HEADER + i * 2);
  }
  return remember(sequencePath, { blockSize: BLOCK, blocks, counts, buffer: raw });
}

function save(sequencePath, index) {
  const file = indexPathFor(sequencePath);
  const header = Buffer.alloc(HEADER);
  header.write(MAGIC, 0, 'latin1');
  header.writeUInt32LE(index.blockSize, 8);
  header.writeUInt32LE(index.blocks, 12);
  const body = Buffer.allocUnsafe(index.counts.length * 2);
  for (let i = 0; i < index.counts.length; i++) body.writeUInt16LE(index.counts[i], i * 2);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([header, body]));
  return remember(sequencePath, index);
}

// The index of a genome, built and stored when it is not there yet.
function ensure(sequencePath, length, gaps) {
  return load(sequencePath) || save(sequencePath, build(sequencePath, length, gaps));
}

// ------------------------------------------------------------------- reading

// Reads the packed bytes of a block, once each, so that a partial block can be
// counted without a system call per column.
class BlockReader {
  constructor(sequencePath) {
    this.sequencePath = sequencePath;
    this.fd = fs.openSync(sequencePath, 'r');
    this.bytes = Buffer.allocUnsafe(BLOCK / 4);
    this.block = -1;
    this.filled = 0;
  }

  at(block) {
    if (block === this.block) return this.bytes;
    const offset = block * (BLOCK / 4);
    let read = 0;
    while (read < this.bytes.length) {
      const got = fs.readSync(this.fd, this.bytes, read, this.bytes.length - read, offset + read);
      if (got <= 0) break;
      read += got;
    }
    this.filled = read;
    this.block = block;
    return this.bytes;
  }

  close() {
    fs.closeSync(this.fd);
    this.fd = -1;
  }
}

// The four cumulative counts at each given packed position, ascending. Whole
// blocks come from the index; the part of a block before a position is counted
// from its bytes.
function countsAt(index, reader, positions) {
  const out = new Float64Array(positions.length * 4);
  const sums = new Float64Array(4);
  let block = 0;

  for (let i = 0; i < positions.length; i++) {
    const packed = positions[i];
    const target = Math.floor(packed / BLOCK);

    // whole blocks: the index holds their counts already
    while (block < target) {
      sums[0] += index.counts[block * 4];
      sums[1] += index.counts[block * 4 + 1];
      sums[2] += index.counts[block * 4 + 2];
      sums[3] += index.counts[block * 4 + 3];
      block++;
    }

    const rest = packed - target * BLOCK;
    const copy0 = sums[0];
    const copy1 = sums[1];
    const copy2 = sums[2];
    const copy3 = sums[3];
    if (rest > 0) {
      // whole bytes through the pair table, then the last few bases one by one
      const bytes = reader.at(target);
      const wholeBytes = Math.min(reader.filled, rest >> 2);
      let i = 0;
      for (; i + 1 < wholeBytes; i += 2) {
        const at = ((bytes[i] << 8) | bytes[i + 1]) * 4;
        sums[0] += PAIRS[at];
        sums[1] += PAIRS[at + 1];
        sums[2] += PAIRS[at + 2];
        sums[3] += PAIRS[at + 3];
      }
      if (i < wholeBytes) {
        const at = bytes[i] * 4;
        sums[0] += BYTES[at];
        sums[1] += BYTES[at + 1];
        sums[2] += BYTES[at + 2];
        sums[3] += BYTES[at + 3];
      }
      for (let j = wholeBytes * 4; j < rest; j++) {
        sums[(bytes[j >> 2] >> (6 - 2 * (j & 3))) & 3] += 1;
      }
    }

    out[i * 4] = sums[0];
    out[i * 4 + 1] = sums[1];
    out[i * 4 + 2] = sums[2];
    out[i * 4 + 3] = sums[3];

    // the next position may sit in the same block: undo the partial count and
    // keep the whole blocks
    sums[0] = copy0;
    sums[1] = copy1;
    sums[2] = copy2;
    sums[3] = copy3;
  }

  return out;
}

function totals(index) {
  const sums = new Float64Array(4);
  for (let i = 0; i < index.counts.length; i++) sums[i & 3] += index.counts[i];
  return sums;
}

module.exports = {
  BLOCK,
  build,
  load,
  save,
  ensure,
  countsAt,
  totals,
  BlockReader,
  indexPathFor,
  packedBases
};
