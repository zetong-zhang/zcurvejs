# The Z-curve

A DNA sequence can be read as a walk. Each base takes one step in a
three-dimensional space, and the path joining those steps is the Z-curve. The
curve preserves the sequence completely while expressing nucleotide composition
and the order of compositional changes as geometry.

![Plotter view of the E. coli example, showing several Z-curve tracks over the same base axis with islands and origin/terminus markers.](img/docs/plotter-example.png)

![The Z-curve of the first 60 kb of the example genome projected onto the RY–MK plane. Each step follows one base, and the path returns near the origin when the local composition balances.](img/docs/zcurve-path.svg)

## Coordinates and disparities

### The three coordinates

With `A = (1, 1, 1)`, `C = (1, -1, -1)`, `G = (-1, 1, -1)` and
`T = (-1, -1, 1)`, the cumulative point after *n* bases is

```
x_n = RY_n = (A_n + G_n) - (C_n + T_n)
y_n = MK_n = (A_n + C_n) - (G_n + T_n)
z_n = WS_n = (A_n + T_n) - (G_n + C_n)
```

The coordinates are the RY, MK and WS disparities: purine against pyrimidine,
amino against keto, and weak against strong hydrogen-bonding bases. Together with
the sequence length, the three coordinates determine the base composition
exactly.

### Ambiguous bases

An IUPAC ambiguity code contributes the mean step of the bases it represents.
`N` therefore contributes nothing and leaves the curve where it was. Gaps and
characters outside the alphabet are treated the same way, so they preserve
coordinate positions without adding a compositional step.

### Additional cumulative series

Two accumulated skews are used alongside the coordinates:

```
AT disparity: A_n - T_n
GC disparity: G_n - C_n
```

These compare two bases at a time and expose local departures from Chargaff's
second parity rule. Their reversals are commonly associated with the replication
origin and terminus of bacterial and archaeal chromosomes.

## Annotation- and sequence-derived tracks

### CDS Skew

CDS Skew describes gene-orientation bias. CDSs are ordered by their average
genomic coordinate, and each contributes +1 on the forward strand or -1 on the
reverse strand:

```
C_n = c_1 + c_2 + ... + c_n
c_i = +1   forward-strand CDS
c_i = -1   reverse-strand CDS
```

A rising segment is enriched in forward-oriented CDSs, whereas a falling segment
is enriched in reverse-oriented CDSs. At least 100 annotated CDSs are required.
The signal is particularly informative in Actinobacteria, especially
*Bifidobacterium* with fluctuating GC disparity, and in Firmicutes, Tenericutes
and Thermotogae, where RY disparity and gene orientation are strongly coupled.

### CpG Profile

CpG Profile applies the cumulative-profile idea to CpG content. A position
contributes +1 when it begins a CpG dinucleotide, -1 when it begins another
unambiguous nucleotide, and 0 at an ambiguous base or gap:

```
I_n = +1   CpG start
      -1   other unambiguous nucleotide
       0   ambiguous base or gap

c_n = I_1 + I_2 + ... + I_n
```

After priming, rising segments indicate locally CpG-enriched regions, and falling
segments indicate CpG depletion.

## Prime

An unprimed cumulative curve retains the overall composition of the complete
sequence. Priming removes the straight line between its first and last values, so
a remaining slope measures departure from the sequence's own direction.

![The same WS disparity, raw and primed. The raw curve is dominated by one long trend; the primed curve is flat on average, and every rise and fall is a real departure from the average composition.](img/docs/prime.svg)

The first value stays fixed while the last returns to it. The primed curve is
therefore closed on a ring: a change in slope represents local composition rather
than the global nucleotide bias.

## GC Profile

The GC Profile is the cumulative GC disparity with its overall slope removed and
its sign reversed, so a GC-rich segment rises and an AT-rich segment falls. A
change in slope marks a boundary between regions with different average GC
content.

![The GC Profile of the example genome over 700 kb. Read upwards: the curve rises through a GC-rich stretch and falls through an AT-rich one.](img/docs/gc-profile.svg)

Long GC-rich or GC-poor stretches identified on this profile provide an
operational route to isochore discovery. The Plotter reports their coordinates,
lengths, measured GC content and fitted slopes.

## Islands

![Islands found on the primed WS disparity of the Haloferax volcanii DS2 chromosome. Each shaded region marks a stretch whose values rise or fall together.](img/docs/islands.svg)

### How an island is defined

A Z-island is a stretch where a cumulative curve rises or falls almost linearly.
Its slope indicates that the corresponding composition is consistently biased
over that interval.

The finder detrends the selected series, applies circular Gaussian smoothing and
slides a window over the result. A window becomes an island when the correlation
between its values and position reaches the selected threshold.

- **Window** sets the length examined by the finder.
- **Sigma** controls Gaussian smoothing.
- **Min r** sets the required linearity.

The search treats the sequence as a ring, so an island crossing position zero is
reported as one region rather than two fragments.

### Results

Each island is reported with its start, end, length, GC content, GC skew, AT skew
and slope. Searching a flipped track finds the falling stretches of the original
curve, allowing enrichment and depletion to be examined with the same algorithm.

GC Profile and CpG Profile use window 20,000, sigma 3 and min r 0.97 by default;
the other tracks use window 24,000, sigma 3 and min r 0.98.

## Z-curve parameters

### From a sequence to parameters

At `k = 1`, the three coordinates divided by the sequence length are the classical
Z-curve parameters. Together with length, they recover the base composition:

```
A = (L + x + y + z) / 4,   C = (L - x + y - z) / 4,
G = (L + x - y - z) / 4,   T = (L - x - y + z) / 4
```

### Context and phases

Larger `k` values describe k-mer context. The last base of each k-mer supplies
the step, while the preceding `k - 1` bases choose the bucket that receives it.
The result contains `3 * 4^(k-1)` values and records which bases precede which.

Phase-specific parameters split k-mers by the phase of their first base and
divide by `L / 3`; the sequence length must therefore be a multiple of three.
These encodings are exposed through the Encoder and its CSV export.

## References

- Zhang, C.-T., Zhang, R. and Ou, H.-Y. (2003). The Z curve database: a graphic representation of genome sequences. *Bioinformatics* 19(5), 593–599. [doi:10.1093/bioinformatics/btg041](https://doi.org/10.1093/bioinformatics/btg041)
- Zhang, R. and Zhang, C.-T. (1994). Z curves, an intuitive tool for visualizing and analyzing DNA sequences. *Journal of Biomolecular Structure and Dynamics* 11(4), 767–782. [doi:10.1080/07391102.1994.10508031](https://doi.org/10.1080/07391102.1994.10508031)
- Quan, C.-L. and Gao, F. (2019). Study of nucleotide disparity and CDS skew. *FEBS Letters* 593, 918–925. [doi:10.1002/1873-3468.13374](https://doi.org/10.1002/1873-3468.13374)
- Lai, F.-L. and Gao, F. (2022). GC-Profile 2.0: an extended web server for the prediction and visualization of CpG islands. *Bioinformatics* 38(6), 1738–1740. [doi:10.1093/bioinformatics/btab864](https://doi.org/10.1093/bioinformatics/btab864)
