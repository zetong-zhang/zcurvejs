# The Plotter

The Plotter draws Z-curves for a supplied sequence and aligns them with genomic
features, islands and replication landmarks.

![The Plotter with several tracks, genomic features and track extrema.](img/docs/plotter-example.png)

## Loading sequences

Paste a sequence, drop a file, or open a database record. FASTA, GenBank and
plain text are accepted up to 50 Mbase. GenBank records include their
annotations. **Example genome** loads the primary chromosome of
*Treponema pallidum* subsp. *pallidum* str. Nichols (GCF_000410535.2).
The example opens with WS Disparity flipped and rotated to original base
250,000 bp. **Clean** clears the current sequence and all results.

## Tracks

All tracks share one base axis. Use **Add track** or the track header controls to
add, remove or change tracks without reloading the sequence.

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

RY, MK, AT and GC curves share the left Y scale. CDS Skew and CpG Profile use
the right scale. When no visible CDS Skew track is present, WS Disparity moves
to the right scale when possible and is labelled **GC profile** there while
primed; adding CDS Skew returns it to the left scale.
Each track has its own **Prime**, **Flip Y**, island finder and visibility
controls. Click any legend item to show or hide its curve or overlay.

Each visible track marks its displayed maximum and minimum with coloured points.
**Rotate to min** and **Rotate to max** move the selected extreme to the start of
the sequence while preserving all track settings.

## Genomic features

GenBank and database features are drawn beneath the curves. Hover a feature to
see its type, label, coordinates and strand. Features crossing the origin of a
circular molecule are split across both ends of the plot.

Replication origins are drawn as vertical markers. GenBank/RefSeq `rep_origin`
features appear as `ORI`; database records can also supply DoriC and
Ori-Finder-Arch origins. Each source has its own colour and legend switch. These
markers rotate with the sequence and remain separate from `pORI` and `pTER`.

## Interaction

Move over the plot to inspect every visible track at one base. Drag to select a
range, use the wheel to zoom, and double-click to restore the full sequence.
Ranges use interval notation and remain in the original coordinate frame after
rotation.

## Islands

![Islands found on a primed WS disparity curve. Shaded regions mark stretches whose values rise or fall together.](img/docs/islands.svg)

An island is a stretch where a cumulative curve rises or falls almost linearly.
The finder examines the selected curve in a sliding circular window.

- **Window** sets the scale examined.
- **Sigma** controls smoothing.
- **Min r** controls the required linearity.

The default is window 24,000, sigma 3 and min r 0.98. GC Profile and CpG Profile
use window 20,000 and min r 0.97. Results report coordinates, length, GC content,
GC skew, AT skew and slope. **Clean** clears only that track's results.

## V shape and rotation

When the sequence meets the V-shape criteria, the Plotter reports its V type and
marks one pORI and one pTER. If no V type is assigned, **Custom** rotation remains
available.

Use **Rotate** to start the sequence at pORI, pTER or a custom base. All curves,
features and origin markers are shifted together, and **Reset** restores the
original orientation.

## Saving results

**Save figure** writes a high-resolution, watermarked PNG of the curve plot.
**Download** exports curve trajectories, island coordinates, rotated FASTA and
rotated GFF3 when available.

## 3D Plotter

![3D Plotter view with multiple Z-curve trajectories, V types and numbered pORI/pTER markers.](img/docs/plotter3d-example.png)

The 3D Plotter draws each sequence in RY–MK–WS space. Each path has its own V
type, pORI/pTER markers, rotation target and optional smoothing. Hover to inspect
the sequence, base position and three coordinates.
