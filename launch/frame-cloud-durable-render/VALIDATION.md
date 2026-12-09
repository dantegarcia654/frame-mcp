# Validation

Implementation and validation prepared by Codex. Human review has not occurred.

## Local checks

- 13 export tests pass: immutable snapshots; duplicate reuse; queue limits; credential isolation; cancellation; graceful and hard gateway restart; safe orphan ownership; deployment startup gate and abandoned-lock recovery; verified-window recovery/corruption repair; cross-export window reuse/invalidation; watchdog behavior; actual FRAME rendering during an edit; MCP preview/export separation; and idempotent live render history/events.
- The repository smoke entry point passes with an isolated scratch engine and the reconstructed hosted runtime. Chrome-dependent drawing checks are skipped when Chrome is disabled. This is not evidence of fresh caption/effect drawing through a browser.
- Reconstructing the runtime from the pinned baseline and applying this package produces the target source checksums. The build verifies every baseline/output checksum before writing and passes JavaScript syntax checks.
- A private 10-second reference section was encoded twice per main preset: medium 46.46–48.19 seconds; veryfast 6.04–6.06 seconds. Frame rate, resolution, CRF 18 and the editorial timeline were unchanged. SSIM against the prior encode was 0.991567 overall and 0.997266 over the overlay region; the region was visually inspected for readable text.
- Full 46.605-second local worker exports completed in 36.2 and 128.4 seconds under different local load. The resulting MP4 checksums were identical. Sources were checksum-verified and the worker fully decoded the output. These samples do not establish a production p95 guarantee.

## Production gate

- Deployed `1.7.0-hosted.22` on December 8, 2026 (Pacific), from source commit `574e496be70d59a636ef4ec54697dc33bef7d322`.
- Serving image: `sha256:9bc21acc0647bde21406b61b679add14ca6e70c1b5fdd47e6eaad60327335c7f`. All 14 changed/added runtime file checksums match `target-sha256.json` on the live host.
- The existing allocation remains two shared CPUs and 4096 MiB; the same persistent volume remains mounted. No paid resource change was made.
- A synthetic 16.2-second live-host canary ran under the actual service UID (1000). It preserved a verified window through a worker stop, read a root-operator deployment drain after restart, waited under that drain, resumed the same job and reused its completed window. The final output passed full decoding/checksum validation. Duplicate submission reused the completed job; cancelling a changed export left the previous output intact.
- The first deployment encountered a root/service-account permission mismatch in the shared drain metadata. Release `.22` fixes the metadata mode and the production canary above verifies the actual cross-user boundary. Private job/source files retain restricted permissions.
- A full approved private 46.605-second / 22-clip / six-overlay timeline completed through the actual account-bound Cloud MCP path in **287.117 seconds**. All ten windows were cold (zero reused windows). The result is 1080×1920 at 30 fps, 67,429,451 bytes, measured at -14.5 LUFS integrated / -1.1 dBFS true peak; the worker fully decoded it and recorded its SHA-256 before completion. A separately downloaded copy matched that SHA-256 and passed full local decoding/probing; an exported overlay frame was visually inspected.
- Duplicate submission during that render returned the same job. A concurrent timeline-state read returned in 750 ms. The 22 clips and all six overlay transforms remained unchanged (scale .55, x 0, y .28); recording the completed export advanced the project version from 1728 to 1729. The live export history contains exactly one completed entry for the new job, with no pending history write.
- The host again showed 83–92% CPU steal during portions of the run. The proposed <=180-second reference target was **not met** on the unchanged shared allocation. This release fixes restart loss, duplicate work, editor blocking and visibility, and improves encoder cost; it does not establish predictable CPU capacity or p95 performance. A dedicated-capacity comparison/paid capacity decision remains separate.

Private footage, job snapshots, account identifiers and signed media links are excluded from this public package.
