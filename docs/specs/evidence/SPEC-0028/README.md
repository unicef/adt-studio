# SPEC-0028 — timing evidence for AC-23

Per-load results of the acceptance procedure for AC-23 (one pass at boot under 50 ms on the
page with the most elements, one page loading at a time). Each folder holds three runs per
browser, from disk and over HTTP: a `.json` with one entry per load (`total.loads`, and the
boot passes per page in `total.bootPasses`) and the probe's printed report as `.log`.

| Folder | Reader | When | Machine |
|---|---|---|---|
| `ac23-2026-12-22-8b3b784db/` | `8b3b784db` | 22 December 2026 | load average 0.10 at the start; what else ran was not controlled. The run accepted in the review of #1379. |
| `ac23-2026-12-23-4fba49fe7/` | `4fba49fe7` | night of 23 December 2026 | idle, load average 0.01 at the start |

The pages are the four with the most elements in the corpus: `qa784/pg029_sec001` (287),
`cuaderno5/pg067_sec001`, `qa784/pg067_sec001` and `cuaderno5/pg031_sec001`. The commands
are in the description of #1379; the probe is `scripts/probes/spec-0028-text-scale.mjs`.

Not here: a run at `ccbfc3657`, the last change to the pass. That commit was compared with
`4fba49fe7` side by side on a machine in use (see #1379), not timed on an idle one.
