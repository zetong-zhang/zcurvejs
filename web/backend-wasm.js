'use strict';

// The session the page uses when the sequence must not leave the browser: it
// parses the file here, computes the curves here, and finds islands here. The
// only thing it ever does on the network is load the module itself.
//
// It exposes exactly the same shape as the HTTP session in backend.js.

(function (global) {
  let corePromise = null;
  const CDS_COMPONENT = 5;
  const CPG_COMPONENT = 6;

  function loadCore() {
    if (!corePromise) {
      corePromise = global
        .createZCurveModule()
        .then((module) => global.ZCurveCore.create(module))
        .then((core) => {
          // the encoder asks for zParam; in the browser it is the wasm core
          global.ZCurveEncode.bindZParam((bytes, options) => {
            const sequence =
              typeof bytes === 'string' ? bytes : new TextDecoder('latin1').decode(bytes);
            const { k = 1, phase = false } = options || {};
            if (phase && sequence.length % 3 !== 0) {
              throw new Error('the sequence length must be a multiple of 3 for the phase parameters');
            }
            const divisor = phase ? sequence.length / 3 : sequence.length;
            return core.params(sequence, k, phase ? 3 : 1, divisor);
          });
          return core;
        });
    }
    return corePromise;
  }

  function statsOf(values) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value < min) min = value;
      if (value > max) max = value;
    }
    return { length: values.length, min: values.length ? min : 0, max: values.length ? max : 0, end: values[values.length - 1] || 0 };
  }

  function negated(values) {
    const out = new Float64Array(values.length);
    for (let i = 0; i < values.length; i++) out[i] = -values[i];
    return out;
  }

  function wasmSession(core, parsed) {
    const record = parsed.records[0];
    const sequence = record.sequence;
    const sequenceBytes = new TextEncoder().encode(sequence);
    const cache = new Map();

    const meta = {
      ...global.ZCurveParse.composition(sequenceBytes),
      header: record.header || '',
      records: parsed.records.length,
      fasta: parsed.fasta,
      format: parsed.format,
      accession: record.accession || '',
      description: record.description || '',
      organism: record.organism || '',
      topology: record.topology || '',
      molecule: record.molecule || '',
      features: record.features || [],
      list: parsed.records.map((entry, index) => ({
        index,
        header: entry.header,
        length: entry.sequence.length,
        features: (entry.features || []).length
      }))
    };

    // The module in the repository was compiled before the detrend convention
    // settled on `z - k*i`; asking it for the raw curve and detrending here keeps
    // the page and the addon on one definition either way. Rebuilding it with
    // `node build-wasm.js` changes nothing about this path.
    function detrended(values) {
      const out = Float64Array.from(values);
      if (out.length < 2) return out;
      const steps = out.length - 1;
      const k = (out[steps] - out[0]) / steps;
      for (let i = 0; i < out.length; i++) out[i] -= k * i;
      return out;
    }

    function series(component, prime) {
      if (component === CDS_COMPONENT) {
        const rawKey = 'CDS:0';
        let raw = cache.get(rawKey);
        if (!raw) {
          raw = global.ZCurveCdsSkew.curve(record.features || [], sequence.length, {
            format: 'plotter'
          });
          if (!raw) {
            throw new Error(
              'CDS Skew is unavailable: at least ' +
                global.ZCurveCdsSkew.MIN_CDS + ' CDS records are required'
            );
          }
          cache.set(rawKey, raw);
        }
        if (!prime) return raw;
        const key = 'CDS:1';
        let values = cache.get(key);
        if (!values) {
          values = detrended(raw);
          cache.set(key, values);
        }
        return values;
      }
      if (component === CPG_COMPONENT) {
        const rawKey = 'CPG:0';
        let raw = cache.get(rawKey);
        if (!raw) {
          raw = global.ZCurveCpgProfile.curve(sequence, false);
          cache.set(rawKey, raw);
        }
        if (!prime) return raw;
        const key = 'CPG:1';
        let values = cache.get(key);
        if (!values) {
          values = global.ZCurveCpgProfile.detrend(raw);
          cache.set(key, values);
        }
        return values;
      }
      const rawKey = component + ':0';
      let raw = cache.get(rawKey);
      if (!raw) {
        raw = core.profile(sequence, component, false);
        cache.set(rawKey, raw);
      }
      if (!prime) return raw;
      const key = component + ':1';
      let values = cache.get(key);
      if (!values) {
        values = detrended(raw);
        cache.set(key, values);
      }
      return values;
    }

    function ringRanges(start, end, length) {
      if (end <= length) return [[start, end]];
      return [[start, length], [0, end - length]];
    }

    function islandWithComposition(island) {
      const stats = global.ZCurveParse.compositionOfRanges(
        sequenceBytes,
        ringRanges(island.start, island.end, sequence.length)
      );
      return {
        ...island,
        gc: stats.gc,
        gcSkew: stats.gcSkew,
        atSkew: stats.atSkew
      };
    }

    return {
      kind: 'wasm',
      meta,

      async curve(component, prime) {
        const values = series(component, prime);
        return { values, stats: statsOf(values) };
      },

      async island(options) {
        const values = series(options.component, !!options.prime);
        const islands = core.islands(
          options.flip ? negated(values) : values,
          options.window,
          options.sigma,
          options.minR
        );
        return {
          ...options,
          flip: !!options.flip,
          islands: islands.map(islandWithComposition)
        };
      },

      // the parameters of one stretch, computed on the local core
      async parameters(options) {
        const index = Number(options && options.index) || 0;
        const entry = parsed.records[Math.max(0, Math.min(parsed.records.length - 1, index))];
        const total = entry.sequence.length;
        const start = Math.max(0, Math.min(total - 1, Number((options && options.start) ?? 0) || 0));
        const end = Math.max(start + 1, Math.min(total, Number((options && options.end) ?? total) || total));
        const piece = entry.sequence.slice(start, end);
        return {
          start,
          end,
          total,
          ...global.ZCurveParse.composition(new TextEncoder().encode(piece))
        };
      },

      async encode(options) {
        const records = parsed.records.slice(0, options.limit || parsed.records.length).map((entry) => ({
          header: entry.header,
          bytes: new TextEncoder().encode(entry.sequence)
        }));
        return global.ZCurveEncode.encodeRecords(records, {
          layers: options.layers,
          k: options.k,
          phase: options.phase,
          scale: options.scale
        });
      }
    };
  }

  const wasm = {
    kind: 'wasm',

    async open(text) {
      const core = await loadCore();
      const parsed = global.ZCurveParse.parseAll(text);
      if (!parsed.records.length || !parsed.records[0].sequence) {
        throw new Error('that file holds no sequence');
      }
      return wasmSession(core, parsed);
    },

    // a genome that came from the database: the sequence is already decoded and
    // the feature table already folded, so it skips the text parser
    async openRecord(record) {
      const core = await loadCore();
      const parsed = {
        fasta: false,
        format: 'database',
        records: [
          {
            header: record.name || record.accession || '',
            accession: record.accession || '',
            description: record.organism || '',
            organism: record.organism || '',
            topology: record.topology || '',
            molecule: record.molecule || 'DNA',
            sequence: record.sequence,
            features: record.features || []
          }
        ]
      };
      return wasmSession(core, parsed);
    },

    // the page still asks the server about itself
    health() {
      return fetch('api/health').then((response) => response.json());
    },

    database() {
      return fetch('api/database').then((response) => response.json());
    }
  };

  global.ZCurveBackend.wasm = wasm;

  // Uploads are computed in the page by default; ?backend=http forces the server.
  const requested = new URLSearchParams(global.location.search).get('backend');
  if (requested === 'http') {
    global.ZCurveBackend.current = global.ZCurveBackend.http;
  } else {
    global.ZCurveBackend.current = wasm;
  }
})(window);
