# The encoder

The Encoder converts one or more sequences into a matrix with one row per
sequence and one column per Z-curve parameter.

![The Encoder with an encoded sequence table.](img/docs/encoder-example.png)

![Layers are appended side by side in the output matrix.](img/docs/matrix.svg)

## Layers

### Context length and phases

A layer defines one encoding. Use **+ Add layer** to append another block of
columns.

- **Context length** selects the k-mer size: 1 for bases, 2 for dinucleotides, 3
  for trinucleotides and 4 for four-mers.
- **Phases** splits k-mers by codon phase. It is available for coding DNA and
  requires a sequence length divisible by three.

At k = 1, each sequence contributes the three classical Z-curve parameters.
Larger context lengths retain information about the bases preceding each step.

## Scaling

### Raw values

Choose how parameter columns are compared across the loaded sequences.

| Scaling | Transform |
| --- | --- |
| None | The parameters as computed. |
| Standard | (x - mean) / standard deviation, per column. |
| MinMax | (x - min) / (max - min), per column. |

Scaling is applied within each column across sequences. It does not alter the
order of bases within a sequence.

## Running it

### Input and preview

Drop or paste up to 2,000 sequences and select **Load sequences**. Choose the
layers and scaling, then select **Encode**. The table previews the first 200 rows.

A sequence whose length is not divisible by three is rejected when **Phases** is
enabled. Ambiguous bases are handled as described in **Formats and limits**.

### Export

**Download CSV** writes the complete matrix. The result remains on the page until
**Clean** is selected.
