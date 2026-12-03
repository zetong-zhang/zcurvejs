# The Plotter

The Plotter calculates Z-curves for a supplied sequence and aligns them with
genomic features, island results and replication landmarks.

![The Plotter after opening the bundled E. coli genome and finding islands. Track extrema are marked with points, and the current window is shown as a mathematical interval.](img/docs/plotter-example.png)

## Loading sequences

Paste a sequence, drop a file, or open a database record. FASTA, GenBank and
plain text are accepted up to 50 Mbase. GenBank records include their
annotations. **Example genome** loads the complete *E. coli* K-12 MG1655
chromosome.

## Tracks

All tracks use one base axis. Add or remove tracks without reloading the
sequence.

| Component | Summary |
| --- | --- |
| RY disparity | Purine versus pyrimidine composition |
| MK disparity | Amino versus keto composition |
| WS disparity | Weak versus strong hydrogen-bonding composition |
| AT disparity | Cumulative A-versus-T skew |
| GC disparity | Cumulative G-versus-C skew |
| CDS Skew | Cumulative gene-orientation bias; requires at least 100 annotated CDSs |
| CpG Profile | Cumulative CpG enrichment; Prime is enabled by default |

![Several disparity tracks over the same genomic interval, aligned on one base axis.](img/docs/disparities.svg)

RY, MK, WS, AT and GC curves share the left Y scale. CDS Skew and CpG Profile
use the right scale. Every track has its own **Prime**, **Flip Y**, visibility
and island controls. Prime removes the global endpoint trend; Flip Y reverses
the displayed curve and makes its island finder search the opposite direction.
Clicking a legend entry hides or shows the corresponding curve and overlays.

Each visible track marks its displayed maximum and minimum with coloured points.
**Rotate to min** and **Rotate to max** move the selected extreme to the start of
the sequence while preserving all track settings.

## Genomic features

GenBank and database features are drawn beneath the curves on the same
coordinate axis. Overlapping features use separate rows, up to eight rows.
Features crossing the origin of a circular molecule are split across the ends of
the plot. Hovering identifies a feature and reports its coordinates.

## Interaction

Move the pointer over the plot to inspect every visible track at one base. Drag
to select a range, use the wheel to zoom, and double-click to restore the full
sequence. The visible range is shown beside the plot.
It uses interval notation, such as `[0, 4.64 Mb]` or, for a rotated window that
crosses the original origin, `[101 bp, 4.64 Mb] ∪ [1 bp, 100 bp]`.

## Islands

![Islands found on a primed WS disparity curve. Shaded regions mark stretches whose values rise or fall together.](img/docs/islands.svg)

An island is a stretch where a cumulative curve rises or falls almost linearly.
The finder removes the endpoint trend, applies circular Gaussian smoothing and
tests a sliding window for correlation with position.

- **Window** sets the scale examined.
- **Sigma** controls smoothing.
- **Min r** controls the required linearity.

The default is window 24,000, sigma 3 and min r 0.98. GC Profile and CpG Profile
use window 20,000 and min r 0.97. The search treats the sequence as circular.
Each result reports its coordinates, length, GC content, GC skew, AT skew and
slope. **Clean** clears only that track's results.

## V shape and rotation

The Plotter classifies RY and MK independently and uses CDS Skew as a fallback
when needed. It reports the V type and marks one pORI and one pTER. MK normally
supplies the pair; when RY and MK are both V-shaped, their correlation resolves
the orientation. RY-only and CDS-only V curves use their corresponding extrema.

The sequence can start at pORI, pTER or a custom coordinate. Rotation updates
all curves and annotations, including features split across the new origin.

## Saving results

**Save figure** writes a high-resolution, watermarked PNG of the curve plot; the
feature track is intentionally omitted. **Download** exports curve trajectories,
island coordinates, rotated FASTA and rotated GFF3 where available. CSV
trajectories record the component, Prime and Flip state, and retain at most three
decimal places for fractional values.

## 3D Plotter

![3D Plotter view with multiple Z-curve trajectories, V types and numbered pORI/pTER markers.](img/docs/plotter3d-example.png)

The 3D Plotter draws each sequence in RY–MK–WS space. Up to eight sequences share
one coordinate box. Each path has its own V type, pORI/pTER markers, rotation
target and optional Gaussian smoothing. Hovering reports the sequence, base
position and the three coordinates.
