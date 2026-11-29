# The encoder

The encoder turns a set of sequences into a matrix: one row per sequence, one
column per parameter. The rows are the input of a model; the columns are the same
for every sequence, which is what makes a 300 bp fragment and a 3 Mbp chromosome
comparable at all.

![The Encoder after loading six example sequences and running one k = 1 layer. The result table shows one row per sequence and the three raw parameters per row.](img/docs/encoder-example.png)

![Layers side by side. Each sequence becomes one row, each layer contributes its own block of columns, and the row stays the same width whatever the sequence length.](img/docs/matrix.svg)

## Layers

### Context length

A layer is one encoding, and its columns are appended to the matrix in order. A
layer has two settings.

- **k**, the length of the contexts it counts: 1 counts bases, 2 dinucleotides, 3
  trinucleotides, 4 four-mers.

### Phases

- **Phases**, which assigns each k-mer to phase `p = 0, 1, 2` according to the
  zero-based index of its first base modulo three. It is meant for coding DNA and
  requires a length divisible by three.

With one layer at k = 1 the three values are the classical Z-curve parameters of
the whole sequence. Every further k adds context: not which bases are present, but
which bases came before the one being counted. Stacking k = 2, 3 and 4 is how the
252-dimensional configuration used by published origin predictors is obtained.

## Scaling

### Raw values

Columns can be left raw, or scaled across the matrix so that no column dominates
because of its unit.

| Scaling | Transform |
| --- | --- |
| None | The parameters as computed. |
| Standard | (x - mean) / standard deviation, per column. |
| MinMax | (x - min) / (max - min), per column. |

### Column-wise normalisation

Scaling runs down a column, across sequences, and never along a row, so a sequence
keeps its own shape. Leaving it off is the honest choice when the values are to be
compared with a published table; turning it on is the honest choice when they feed
a model.

## Running it

### Input and preview

Drop or paste up to 2,000 sequences, choose the layers and the scaling, and press
**Encode**. The table previews the first 200 rows; **Download CSV** writes the whole
matrix. The line above the table gives the number of sequences, the number of
columns and the scaling in use.

A length that is not divisible by three is rejected when phases are on, because a
phase only means something for a coding sequence. Everything else about the input
is taken as it comes: an ambiguous base contributes the mean of the bases it
stands for, and a row is produced regardless.

### Export

The matrix stays in the page until the view is cleaned, and nothing is written to
disk unless the CSV is downloaded.
