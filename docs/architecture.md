# Architecture

One C++ header, one C++ source, one binding file, one JavaScript module.
Everything below is the reasoning behind the parts that are not obvious from the
code.

## Shape of the package

```
include/zcurve/zcurve.hpp   components, build_profile(), find_islands(), kmer_params()
include/zcurve/version.hpp  database/core release macros
src/zcurve.cpp              lookup table, accumulation loop, both scans, k-mer sums
src/addon.cpp               Node-API binding: arguments in, typed arrays out
index.js                    the public API
index.d.ts                  TypeScript declarations
build.js                    compiles the addon, standard library only
bin/zcurvejs.js             the CLI: parse flags, start the server, open a browser
server/index.js             http.createServer: route, else static
server/api.js               the endpoints, and their argument validation
server/session.js           the sequence store: eight entries, thirty minutes
server/encode.js            the parameter matrix and the two scalers
server/database.js          the genome index: search, lookup, status
server/database-plot.js     binning a stored genome, in a worker pool
server/cpg-index.js         cumulative CpG counts for stored genomes
server/island-segments.js   GC-content segments between island boundaries
server/static.js            a fixed set of files, no traversal
web/                        the page, Plotter, 3D view, Encoder, database and guides
```

`web/plot3d.js` owns the three-dimensional plotter: it keeps the list of
sequences, asks the session for the three components of each, and projects the
triples onto a canvas by hand -- rotate, zoom, no library. `server/reload.js` is
development only: it watches `web/` and pushes an event
stream to the page. `src/addon.cpp` is the only file that includes `node_api.h`. The C++ core has no
Node in it and can be compiled and run on its own.

The binding uses Node-API rather than V8 directly: the ABI is stable across Node
releases, so a binary built for one Node runs on every later one. It also means
no dependency on node-addon-api -- the C API is enough for four functions.

`build.js` is the whole build system. It looks for `node_api.h` next to the
interpreter and in the node-gyp cache, and for `node.lib` in the same places on
Windows, then calls `g++ -shared` (or `cl /LD`) on the two sources. Everything
is standard library: `child_process`, `fs`, `os`, `path`.

The public functions are deliberately independent: `zcurve()` turns a
sequence into a series and knows nothing about islands, `findIsland()` turns a
series into islands and knows nothing about sequences. That is why island
detection works on any component for free -- and why it takes the series rather
than a `(seq, comp)` pair.

## The one idea the design rests on

Each of the five series is a linear functional of the cumulative base counts, so
a definite base moves every coordinate by a fixed amount:

| base | x | y | z | AT | GC |
| --- | --- | --- | --- | --- | --- |
| `A` | +1 | +1 | +1 | +1 | 0 |
| `C` | -1 | +1 | -1 | 0 | -1 |
| `G` | +1 | -1 | -1 | 0 | +1 |
| `T` | -1 | -1 | +1 | -1 | 0 |

That makes each series a **running sum of per-character increments**. Every
decision is therefore made once, when a 256 x 5 table is built at start-up, and
the hot loop contains no decision at all:

```cpp
const double* step = t.rows[0].data() + component;
double running = 0.0;
for (std::size_t i = 0; i < length; ++i) {
    const double value = step[bytes[i] * kCount];
    if (value != value) { bad = i + 1; break; }   // NaN: not a nucleotide
    running += value;
    out[i] = running;
}
```

One table read, one unordered compare, one add, one store per base. There is no
`switch` anywhere in the package: a lookup table replaces one everywhere it would
otherwise be needed, and the loop has no per-byte validity branch -- the NaN
comparison compiles to a conditional move.

## Degenerate bases

A character stands for a *set* of bases, and the only generalisation that keeps
the map linear in the base distributions is the expectation over that set: the
character's increment is the mean of the increments of its members. The table
stores that mean, so degenerate input costs exactly as much as unambiguous input.

Two consequences worth stating:

* `N` stands for all four bases, and the mean of the four tetrahedron vertices is
  the origin of Z-curve space. An unknown base therefore leaves the cumulative
  point exactly where it was -- not "at some arbitrary offset".
* Halves and quarters are exact in binary floating point, and `1/3` is the
  correctly rounded value, so the mapping is exact rather than approximate.

## No validation, by design

There is exactly one alphabet rule: `A C G T`, `U` (read as `T`), the twelve IUPAC
ambiguity codes, `N` and the gaps are bases; **every other character counts as
`N`** and therefore contributes nothing. There is no error to raise, no sentinel
to detect and no validation pass: a byte outside the alphabet simply has a row of
zeros in the table, so the accumulation loop stays one lookup and one add.

This also means non-ASCII input is accepted. `index.js` turns a string into bytes
with `Buffer.from(text, 'latin1')`, one byte per UTF-16 code unit, so the position
of every base is preserved; anything outside ASCII then lands outside the alphabet
and counts as `N`.

The trade-off is deliberate: a mis-typed or mis-decoded file becomes a sequence
of unknowns instead of an error. The series stays well formed and the island
finder still runs, which is what the API contract asks for.

## Buffer boundary and prime

The addon allocates the result with `napi_create_arraybuffer` and fills its data
pointer directly: one allocation, one pass, no JavaScript array, no copy. The
buffer is wrapped in a `Float64Array` without touching the bytes. Input arrives
as a `Buffer`, a `Uint8Array` or an `ArrayBuffer`, all of which the addon reads
in place.

`prime` is a second sweep over the array that is already in cache. The slope is
the one through the first and the last value, `k = (s_L - s_1) / (L - 1)`, and
every point loses `k * n` with `n = 1 .. L` -- no ramp array and no
temporary buffer. The result is not forced back through zero at the end: `n` indexes
the points, not a line fitted to the two endpoints.

## Z-curve parameters

`kmer_params()` is the only entry point that returns *numbers about a sequence*
rather than a series about it. With `k = 1` it produces the classical triple
`(x, y, z) / L`, which together with `L` is a lossless description of the base
composition:

```
A = (L + x + y + z) / 4,   C = (L - x + y - z) / 4,
G = (L + x - y - z) / 4,   T = (L - x - y + z) / 4
```

With a larger `k` the last base of each k-mer still supplies the increments, but
the preceding `k - 1` bases select which bucket receives them, so the output
grows to `3 * 4^(k-1)` values and describes which bases precede which. The
context is a base-4 number, `A=0, C=1, G=2, T=3`, which is the bit order of the
existing tables, so no decoding is needed.

Ordinary sequence takes a fast path: every context base is definite, the k-mer
lands in exactly one bucket, and the index is a running base-4 number built in
the same loop. Only a degenerate context expands, over the uniform distribution
over the bases the character stands for -- `R` splits a k-mer in two, `N` in
four, an out-of-alphabet character likewise. The expansion is a small recursion
whose depth is `k - 1`, so the worst case is bounded by `4^(k-1)` and the common
case never enters it.

`phases = 3` splits the k-mers by the phase of their first base and divides each
sum by `L / 3`; this requires `L % 3 == 0`, because a phase only means something
for a gene. The phase parameters are the `mono`/`di`/`tri` transforms of the
ZCURVE lineage -- 9, 36 and 144 values at `k = 1, 2, 3` -- except that the
context buckets are ordered `ACGT` rather than `AGCT`, which is a permutation of
the output.

Unlike `zcurve()`, which computes one component per call, these functions
accumulate all three components in a single pass. That is the point of having
them: three separate calls would scan the sequence three times.

## Island detection

`find_islands()` is a port of the *Zisland* finder (the `Finder.find` of that
project), and it is kept operation-for-operation identical so the two can be
compared exactly:

1. **Detrend through the endpoints.** The line through `(0, s_0)` and
   `(L-1, s_{L-1})` is removed, so what remains measures the deviation from the
   series' own overall direction. This is *not* the same as `prime`, which also
   takes the trend from the last point but scales it by `L`; the finder has its
   own convention and island detection must not silently adopt a different one.
   The chord also closes the loop: the first and the last detrended value are
   equal, so the ring has no step at the origin.
2. **Circular Gaussian smoothing** with `6*ceil(sigma)+1` taps. The sequence is
   treated as a ring, so the ends are not special. The kernel is built once and
   applied as `taps` shifted passes over the buffer, which needs no modulo in the
   inner loop.
3. **A sliding-window correlation.** The window is `window` points wide and the
   statistic is the Pearson correlation between the smoothed values and the
   position inside the window, rescaled by `2*sqrt(3)` so that a perfect ramp
   lands just above 1. The three running sums are updated in O(1) per step, so
   the whole scan is linear.
4. **One lap around the ring.** The scan starts at a window whose correlation is
   below the threshold -- which is why the result does not depend on where the
   sequence was cut -- and walks all `L` window starts, wrapping the window
   contents. An island that crosses position 0 therefore comes out whole, with
   `end > L`; the results are sorted by `start` because the walk starts at an
   arbitrary quiet point.
5. **Region narrowing.** Each region is cut down to the stretch between its
   lowest and highest smoothed point, and stretches shorter than 10 points are
   dropped. A region whose lowest point comes after its highest one is not an
   island at all and is dropped too.

Because the input is the series, the function is component-agnostic by
construction: `findIsland(zcurve(seq, comp))` works for every `comp` with no
special case, whereas the original finder had to be told a `type` up front.

### Two deliberate differences from the reference

The port reproduces the *algorithm*, not every accident of the original
implementation:

* **The original's per-character table is broken in its current source.** It
  holds 121 rows where the ASCII layout needs 123. `A`..`P` are correct, but from
  `Q` onwards the rows are shifted by one (`Q` reads `R`'s row, `U` reads `V`'s,
  and `Y` ends up with `A`'s row), and the lowercase block starts at `` ` ``
  instead of `a`, so every lowercase letter reads the previous letter's row while
  `y` and `z` fall off the end of the array. The shipped binary predates part of
  this damage -- its lowercase and its `U` are fine -- but it too gives `Y` the
  value of `A`. We copy none of it: our increments are the mean over the bases
  each IUPAC code stands for, so `Y` (C or T) contributes
  `(-1, 0, 0, -0.5, -0.5)`. Unambiguous bases, which is what published analyses
  use, agree with the original exactly; that is also the only case in which the
  two were checked bit for bit.
* The original indexes its table with the raw byte of the input, so any
  character outside the alphabet reads out of bounds. Our table covers all 256
  byte values, so no input can index past it.
* The original builds its result list with `PyList_New(n)` and only fills the
  surviving entries, leaving NULL slots that crash the interpreter when a region
  is filtered out. We build the list with the right size.

## Additional Plotter components

Two browser-facing components are layered on top of the five core series. CDS
Skew orders annotated CDSs by their average coordinate and accumulates +1 for a
forward-strand CDS and -1 for a reverse-strand CDS. At least 100 CDS records are
required, and the curve can participate in the same island finder and V-shape
workflow as the nucleotide disparities. CpG Profile converts the sequence into a
binary CpG/non-CpG signal: +1 at a CpG start, -1 at another unambiguous
nucleotide, and 0 at ambiguity or gaps. A block-indexed server path provides the
same cumulative values for stored genomes without decoding the full sequence.

These components are counted independently of the RY, MK, WS, AT and GC scales.
In the Plotter, composition curves share the left Y axis while CDS Skew and CpG
Profile use the right axis.

## Where the time actually goes

Measured with 1 M, 10 M and 50 Mbase sequences, full call:

| bases | `zcurve()` | of which: writing the result |
| --- | --- | --- |
| 1 M | 1.2 ms | 1.6 ms (fp64 memset) |
| 10 M | 12.4 ms | 15.5 ms |
| 50 M | 70.3 ms | 78.6 ms |

The output is 8 bytes per base, so the write is the floor, and `zcurve()` reaches
it: at 10 Mbase and above the call is within a few percent of
`np.empty(n).fill(0)`, which does no computation at all. At 1 Mbase it is
*faster* than the memset, because the memset is measured on a fresh allocation
whose pages... are counted the same way. In other words: the function is no
longer limited by its own code.

The C++ loop alone, on a warm buffer with no page faults, runs at ~1.8 Gbase/s;
the gap to the full-call numbers is first-touch page faults on the output array,
which any implementation that returns a new array has to pay.

**The output is `float64`, and that is a settled decision.** Every achievable
value is either an exact integer (unambiguous bases) or an exact multiple of 1/2,
1/3 or 1/4 (degenerate ones), so 8 bytes per base represents the series exactly,
and the write is what bounds the call. A narrower dtype was considered and
rejected: `float32` silently loses the exact integers once a sequence passes
2**24, and an `int32` mode would trade exactness for speed in a way that is easy
to get wrong (intermediate detrended values, mixed degenerate input) for a
benefit that only materialises on whole-genome inputs.

## The local server

`bin/zcurvejs.js` starts `server/index.js` on port 3000 by default and prints the
URL. The server is `node:http` and three files: a router with the endpoints, a small
session store, and a static file handler. Nothing else -- a page, a stylesheet
and one script, all hand written.

The interesting decision is how the series crosses the wire. A 5 Mbase genome is
40 MB of `float64`; as JSON it would be roughly twice that, and the browser would
have to parse five million numbers one at a time. Instead `POST /api/zcurve`
answers with `application/octet-stream` and the statistics in `x-series-*`
headers, so the page can hand the bytes straight to a `Float64Array` and draw
from it. Every other endpoint is small JSON, so those stay readable.

`POST /api/open` reads the sequence once and keeps it in a `Store`: at most eight
sequences, forgotten after half an hour,
least-recently-used first when a ninth arrives. Every later request names one by
id, which is what lets a slider move without re-uploading the genome. The store
holds the bytes as `latin1`, the same one-byte-per-character view the addon reads,
so a request costs no conversion.

A GenBank file is read a little further than a FASTA one: `server/fasta.js` takes
the header fields and walks the `FEATURES` table, turning `complement(join(a..b,
c..d))` into a 0-based half-open range with a strand. A `CDS` whose locus tag,
gene name or span matches a `gene` feature is dropped there, so the track draws
one arrow per gene rather than a gene and its CDS stacked on top of each other. A join whose last segment
ends before its first one starts has wrapped round a circular genome: it stays one
range, with `end` past the length, and is drawn at both ends of the track. The page draws those
features on a second canvas placed directly under the plot with the same left and
right margins, so a feature sits exactly above the bases it covers. The track
shares the zoom state with the curves, labels itself when there is room, and packs
overlapping features onto separate rows: the packing is a first fit over the pixel
spans of the visible slice, so the canvas height follows the zoom -- three rows for
a whole genome, one row once you are inside a single gene. The track never grows
past eight rows; features that would need a ninth are dropped and counted in the
header rather than drawn on top of each other. A genome browser was the alternative, but keeping the track on the
same canvas arithmetic is what makes the alignment exact.

The page itself is deliberately plain: no framework and no chart library. It uses
hash-switched `<section class="panel">` views and a tiny router for Home, the
Plotter, the 3D Plotter, the Encoder, the Database, Documentation and About.

* **Z-curve Plotter** -- input, then one plot with every selected track. The
  available tracks are RY, MK, WS, AT and GC disparities, CDS Skew and CpG
  Profile. The plot uses a `<canvas>` that decimates each curve to one vertical
  span per pixel column. The RY, MK, WS, AT and GC curves share the left Y scale;
  CDS Skew and CpG Profile use an independent scale on the right. Tracks share
  the base axis, and islands are drawn in each track's own colour. Each pixel
  column takes the min and max of at most 32 bases. A track can flip its own Y
  axis: the curve is drawn negated and the finder receives the negated series, so
  a flipped track finds the original falling stretches. GenBank features are
  drawn under the same axis, with up to eight rows for overlapping features and
  two segments for features crossing a circular origin.
* **Z-curve Encoder** -- a set of sequences in, a parameter matrix out. This is
  the only view that produces parameters, and the only one that needs more than
  one sequence. The matrix is a stack of *layers*, one per encoding (a k-mer
  length, optionally with the three phases); each column is named after its layer
  and the page lists the layers with their column ranges. The point of the matrix
  is to be fed to a model: Ori-FinderH predicts human replication origins from
  Z-parameter vectors of exactly this kind (stacking k = 2, 3 and 4 gives the
  252-dimensional space it uses), and Ori-Finder 3 predicts replication origins
  across the budding yeast genome.
* **Z-curve Database** -- a searchable browser over the stored genomes, plasmids,
  organelles and viruses. Record pages draw composition curves and annotated CDS
  Skew together, provide separate GC Profile and CpG Profile figures, include
  V-type and pORI/pTER classification, link DoriC origins and support sequence
  rotation and downloads. A standalone server proxies database requests to
  `https://tubic.tju.edu.cn/zcurve` by default; `--database-url local` reads
  `ZCURVE_DB` directly.
* **Documentation** -- the task-oriented guide rendered from `docs/guide/`.
* **About** -- version, component definitions and server information.

The encoder is a separate concern from the plotter on purpose. The plotter asks
about *one* curve and usually wants a picture; the encoder asks about *many*
sequences at once and wants numbers. Mixing them would force the page to decide
what a parameter tab means when five hundred sequences are loaded.

`POST /api/encode` walks the records, calls `zParam()` on each, and scales the
resulting matrix per column -- `(x - mean) / std` or `(x - min) / (max - min)`,
with a column that never varies mapped to zero rather than NaN. Column names are
generated from the phase, the k-mer context in ACGT order, and the component, so
`k=2` with `phase` gives names like `p0.AG.x` and the CSV header is readable
without a decoder.

The look follows ZcurveHub -- dark sidebar, white card, dashed dividers, gradient
buttons, cyan accent, and the same logo -- but the panels are built around this
package's four functions rather than the old pages.

The addon runs in the same process as the server, so a request that plots a
genome is a single C++ call between reading the body and writing the reply.

## Build

`build.js` is the whole build system and uses only the standard library:

* It finds the Node headers rather than assuming one layout: next to the
  interpreter first, then in the node-gyp cache for the running version, on all
  three platforms. On Windows it does the same for `node.lib`, which the addon
  has to link against.
* It prefers `g++`, because node-gyp's Windows probe demands MSVC and MinGW is
  what is actually installed here. MSVC is still supported as a fallback.
* MinGW builds link `libstdc++` and `libgcc` statically, so the packaged binary
  needs no MinGW DLLs on the target machine. POSIX builds leave the Node symbols
  for the loading interpreter to resolve.
* `npm install` runs it through the `install` script, so a checkout and a packed
  tarball take the same path.

The addon targets the stable Node-API ABI, so it does not need rebuilding for
each Node release the way a V8 addon would.

## Testing

`test/oracle.js` holds the references that import nothing from the package:

* `series()` is the component oracle, written from the definitions above: it
  expands each character into the bases it stands for, averages the per-base
  increments and accumulates.
* `findIsland()` is a literal transcription of the Zisland finder, operation for
  operation, so a porting mistake shows up as a difference rather than as a
  plausible-looking island.
* `kmerParams()` enumerates every k-mer and every base its context could be.

Most comparisons are exact, because every value involved is exact in `float64`.
The one exception is the smoothed series of `findIsland()`: the oracle builds its
Gaussian kernel with `Math.exp` while the core uses `std::exp`, and the two can
differ in the last bit, so that series is compared to 1e-9 while the islands
themselves stay exact.

Cases cover every IUPAC code, both cases, `U`, gaps, empty and single-base
sequences, random sequences of several lengths, all five components, several
`(window, sigma, minR)` combinations, k-mer lengths 1 to 4 with and without the
phase split, and the degenerate inputs (constant series, series exactly as long
as the window).

`test/server.test.js` starts the server on a free port and walks every
endpoint, including the error paths (unknown id, bad JSON, out-of-range
parameters, a path that tries to escape the web directory) and the static page.
`test/package.test.js` covers the layout, the separation between the npm release
version and the database/core version reported by `version.hpp` and the compiled
addon, that the manifest declares no dependencies, and that the Python package it
was ported from is gone.

## Copy

All the text in the page follows four rules, and they pull against each other,
so each sentence is a compromise between them:

1. **Complete sentences.** No fragments, no arrows as verbs, no "Trained on
   such vectors:" left dangling. A label on a formula row is a label; anything
   that reads as prose is a sentence.
2. **Everything that matters.** The reader should not have to open the docs to
   know what a control does, what a number means, or why the tool exists.
3. **No padding.** Every clause earns its place. "In order to" becomes "to",
   a sentence that restates the heading is deleted, and an example is kept only
   when it makes the rule concrete.
4. **It has to read.** Short sentences next to long ones, the subject first,
   the jargon defined where it appears.

The encoder introduction is the worked example: four short paragraphs and a
block of formulas, where an earlier draft used long prose and the draft after
that collapsed into phrases. Formulas carry the precision; the sentences carry
the meaning.

## Open questions

1. Which analyses come next (GC skew, moments of the Z-curve, phase analysis,
   gene finding) and which belong in C++.
2. Whether plotting ships at all, and if so as SVG rendered here or left to
   the caller.
3. Whether `findIsland` should also accept a sequence and a component, as a
   shorthand for `findIsland(zcurve(seq, comp))`.
