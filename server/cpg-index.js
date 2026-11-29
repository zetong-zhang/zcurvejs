'use strict';

// A block index of CpG dinucleotides for the stored 2-bit sequences.
//
// The body holds a cumulative count at every 4,096-base packed boundary. A
// position inside a block is completed from that block's bytes. CpG starts that
// cross a block boundary belong to the block containing their C; starts that
// cross an assembly gap are removed when the index is built.

const fs = require('node:fs');
const { BlockReader, BLOCK } = require('./genome-index');

const MAGIC = 'ZCPG1';
const HEADER = 16;
const CACHE_LIMIT = 3;
const cache = new Map();

const PAIR_CG = new Uint8Array(65536);
const FIRST_CODE = new Uint8Array(65536);
const LAST_CODE = new Uint8Array(65536);
for (let value = 0; value < 65536; value++) {
  for (let k = 0; k < 8; k++) {
    const code = (value >> (14 - 2 * k)) & 3;
    if (k === 0) FIRST_CODE[value] = code;
    if (k === 7) LAST_CODE[value] = code;
    if (k < 7 && code === 1 && ((value >> (12 - 2 * k)) & 3) === 2) {
      PAIR_CG[value]++;
    }
  }
}

function indexPathFor(sequencePath) {
  return sequencePath.replace(/\.seq$/, '.cpg');
}

function packedBefore(position, gaps) {
  let packed = position;
  for (const [start, end] of gaps || []) {
    if (start >= position) break;
    packed -= Math.min(end, position - 1) - start + 1;
  }
  return packed;
}

function packedBases(length, gaps) {
  let bases = length;
  for (const [start, end] of gaps || []) bases -= end - start + 1;
  return bases;
}

function packedCode(fd, packed) {
  const byte = Buffer.allocUnsafe(1);
  const read = fs.readSync(fd, byte, 0, 1, Math.floor(packed / 4));
  if (read !== 1) return -1;
  return (byte[0] >> (6 - 2 * (packed & 3))) & 3;
}

function build(sequencePath, length, gaps) {
  const total = packedBases(length, gaps);
  const blocks = Math.ceil(total / BLOCK);
  const counts = new Uint32Array(blocks);
  const fd = fs.openSync(sequencePath, 'r');
  const buffer = Buffer.allocUnsafe(4 << 20);
  let offset = 0;
  let pairStart = 0;
  let pendingLast = -1;

  const add = (base, amount = 1) => {
    const block = Math.floor(base / BLOCK);
    if (block >= 0 && block < counts.length) counts[block] += amount;
  };

  try {
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length - (buffer.length & 1), offset);
      if (read <= 0) break;
      offset += read;
      let i = 0;
      for (; i + 1 < read; i += 2) {
        const value = (buffer[i] << 8) | buffer[i + 1];
        const internal = PAIR_CG[value];
        if (internal) {
          // A pair is eight bases and a block is a multiple of eight, so its
          // internal starts always belong to one block.
          counts[Math.floor(pairStart / BLOCK)] += internal;
        }
        if (pendingLast === 1 && FIRST_CODE[value] === 2) add(pairStart - 1);
        pendingLast = LAST_CODE[value];
        pairStart += 8;
      }
      if (i < read) {
        const byte = buffer[i];
        for (let k = 0; k < 4; k++) {
          const code = (byte >> (6 - 2 * k)) & 3;
          if (k === 0 && pendingLast === 1 && code === 2) add(pairStart - 1);
          if (k < 3 && code === 1 && ((byte >> (4 - 2 * k)) & 3) === 2) {
            add(pairStart + k);
          }
          pendingLast = code;
        }
        pairStart += 4;
      }
    }

    // The packed stream joins the bases on either side of a gap. Remove a CpG
    // that would otherwise be invented across that junction.
    for (const [start] of gaps || []) {
      const boundary = packedBefore(start, gaps);
      const before = boundary - 1;
      if (before < 0 || boundary >= total) continue;
      if (packedCode(fd, before) === 1 && packedCode(fd, boundary) === 2) {
        add(before, -1);
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  const prefix = new Uint32Array(blocks + 1);
  for (let block = 0; block < blocks; block++) {
    prefix[block + 1] = prefix[block] + counts[block];
  }
  return { blockSize: BLOCK, blocks, prefix };
}

function remember(sequencePath, value) {
  cache.set(sequencePath, value);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return value;
}

function save(sequencePath, index) {
  const file = indexPathFor(sequencePath);
  const header = Buffer.alloc(HEADER);
  header.write(MAGIC, 0, 'latin1');
  header.writeUInt32LE(index.blockSize, 8);
  header.writeUInt32LE(index.blocks, 12);
  const body = Buffer.allocUnsafe(index.prefix.length * 4);
  for (let i = 0; i < index.prefix.length; i++) body.writeUInt32LE(index.prefix[i], i * 4);
  fs.mkdirSync(require('node:path').dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([header, body]));
  return remember(sequencePath, index);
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
  if (blockSize !== BLOCK || raw.length < HEADER + (blocks + 1) * 4) return null;
  let prefix;
  try {
    prefix = new Uint32Array(raw.buffer, raw.byteOffset + HEADER, blocks + 1);
  } catch {
    prefix = new Uint32Array(blocks + 1);
    for (let i = 0; i < prefix.length; i++) prefix[i] = raw.readUInt32LE(HEADER + i * 4);
  }
  return remember(sequencePath, { blockSize, blocks, prefix, buffer: raw });
}

function ensure(sequencePath, length, gaps) {
  return load(sequencePath) || save(sequencePath, build(sequencePath, length, gaps));
}

function reader(options) {
  const { seqPath, length, gaps } = options;
  const index = ensure(seqPath, length, gaps);
  const blockReader = new BlockReader(seqPath);
  const zero = Math.max(0, Math.min(length, Math.round(options.zero || 0)));
  const from = Math.max(0, Math.min(length, Math.round(options.from || 0)));
  const to = Math.max(from + 2, Math.min(length, Math.round(options.to || length)));
  const prime = Boolean(options.prime);
  const totalPacked = packedBases(length, gaps);
  const invalidBefore = new Set(
    (gaps || []).map(([start]) => packedBefore(start, gaps) - 1)
  );
  const rangePacked =
    packedBefore(to, gaps) - packedBefore(from, gaps);
  const rangeCpG =
    cpgBeforePacked(packedBefore(to, gaps)) -
    cpgBeforePacked(packedBefore(from, gaps));
  const slope = prime
    ? (2 * rangeCpG - rangePacked) / Math.max(1, to - from - 1)
    : 0;

  function codeAt(bytes, position, blockStart) {
    const local = position - blockStart;
    return (bytes[local >> 2] >> (6 - 2 * (local & 3))) & 3;
  }

  function cpgBeforePacked(packed) {
    const target = Math.floor(packed / BLOCK);
    let total = index.prefix[target];
    const rest = packed - target * BLOCK;
    if (rest <= 0) return total;
    const bytes = blockReader.at(target);
    const blockStart = target * BLOCK;
    for (let position = blockStart; position < packed; position++) {
      if (position + 1 >= totalPacked) break;
      if (invalidBefore.has(position)) continue;
      if (codeAt(bytes, position, blockStart) === 1 &&
          codeAt(bytes, position + 1, blockStart) === 2) {
        total++;
      }
    }
    return total;
  }

  function rawAt(position) {
    const base = Math.max(0, Math.min(length, Math.round(position)));
    const packed = packedBefore(base, gaps);
    return 2 * cpgBeforePacked(packed) - packed;
  }

  if (Number.isInteger(options.rotation)) {
    const ringStart = Math.max(0, Math.min(length - 1, Math.round(options.ringStart || 0)));
    const ringLength = Math.max(
      1,
      Math.min(length - ringStart, Math.round(options.ringLength || length))
    );
    const ringEnd = ringStart + ringLength;
    const rotation = ((options.rotation % ringLength) + ringLength) % ringLength;
    const offset = ringStart + rotation;
    const startRaw = rawAt(ringStart);
    const offsetRaw = rawAt(offset);
    const firstRaw = rawAt(offset + 1);
    const endRaw = rawAt(ringEnd);
    const ringTotal = endRaw - startRaw;
    const rotatedSlope = prime
      ? (ringTotal - (firstRaw - offsetRaw)) / Math.max(1, ringLength - 1)
      : 0;
    const split = ringLength - rotation;
    return {
      at(position) {
        const local = Math.max(0, Math.min(ringLength, Math.round(position)));
        const value =
          local <= split
            ? rawAt(offset + local) - offsetRaw
            : endRaw -
              offsetRaw +
              rawAt(ringStart + local - split) -
              startRaw;
        return totalPacked === 0 ? value : value - rotatedSlope * (local - 1);
      },
      close() {
        blockReader.close();
      }
    };
  }

  const zeroRaw = rawAt(zero);
  return {
    at(position) {
      const base = Math.max(0, Math.min(length, Math.round(position)));
      let value = rawAt(base) - zeroRaw;
      if (prime) value -= slope * (base - from - 1);
      return value;
    },
    close() {
      blockReader.close();
    }
  };
}

module.exports = {
  BLOCK,
  build,
  ensure,
  load,
  packedBefore,
  reader,
  save
};
