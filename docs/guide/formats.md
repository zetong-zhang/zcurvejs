# Formats and limits

## What the page reads

### FASTA

**FASTA** is recognised by `>` at the start of a line: every header begins a new
record and the lines under it are its sequence.

### GenBank

**GenBank** flat files are read for both their sequence and their annotation. The
sequence counts only after the `ORIGIN` line, and the feature table is drawn in the
track under the plot.

CDS Skew requires at least 100 annotated CDSs on the selected record. Recorded
gene and coding-sequence intervals also keep their strand, allowing overlapping
features and origin-crossing features to be positioned correctly.

### Plain text

**Plain text** is taken as one sequence. Anything that is not a base is skipped, so
a sequence broken across lines and interrupted by numbering still reads correctly.

## Ambiguous bases

### IUPAC codes

`A`, `C`, `G` and `T` are the four bases, and `U` is read as `T`. The IUPAC
ambiguity codes stand for the set of bases they name and contribute the mean of
those bases' steps; `N` stands for all four, so it leaves the curve exactly where it
was. Any other character counts as `N`.

Degenerate input therefore never breaks a file. A stretch of ambiguity simply
contributes nothing to the curve, and the curve reads as if that stretch were not
there.

## Limits

### Input and interface limits

| Where | Limit |
| --- | --- |
| Plotter | 50 Mbase in one sequence |
| Plotter (3D) | 8 sequences, each sampled to 1,200 points |
| Encoder | 2,000 sequences, first 200 rows previewed |
| Feature track | 8 rows; further overlapping features are counted, not drawn |
| Database preview | one replicon at a time |

The 3D view samples each path to 1,200 points because a canvas cannot show more;
the curve itself is computed in full. The encoder's CSV download is not limited by
the 200-row preview, and the plotter keeps the whole series in memory however much
of it is on screen.

## What runs where

### Server and browser

With the server running, the curves, the island finder and the encoder run in the
C++ addon behind it. Served as plain files, the same core runs in the browser
through WebAssembly, so the tools work without a server -- only the database
needs one.

Both paths compute the same series, and a page does not need to know which one it
is using.
