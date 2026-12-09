# Validation and live result

AI-authored engineering verification; no human acceptance is implied.

- Applied the version/source-guarded release to an export of the actual running hosted source. No dependencies added.
- Eight targeted regression tests passed, including a real MCP-to-engine import of all six original Founder Calendar PNGs, repeat-import deduplication, unchanged scratch clips, package-index migration, malformed fallback recovery, role boundaries, signature checks and tenant isolation.
- Base repository smoke suite passed with `FRAME_CHROME=/nonexistent/frame-image-import-no-browser`. Browser-dependent text/effect rendering checks were intentionally skipped; no human window was inspected or controlled.
- First full real-package integration attempt from the Documents workspace timed out during isolated engine startup. Repeating against the identical applied source copied into the dedicated worktree passed all eight tests in about five seconds. No production retry or data recovery was involved.
- Deployed as `1.7.0-hosted.20` on the existing Fly machine and volume. Health check returned `status: ok` and the expected version. Image digest: `sha256:816569cc7fd7f44fc58f8b635df58d6551da6c4720c885ba47e2cf327a9c8af4`.
- The previously uploaded package `0792e8cc3e29a9ebf7d9c537` upgraded its derived index without re-upload: its existing `asset-manifest.json` is now recognized, all six original PNGs are editable media, and both reference images remain reference-only.
- Imported all six original PNGs into existing project `p_qhx9d1` (Founder Calendar · Moment captures). Returned assets `a9` through `a14` have native kind `image`; no files failed. The complete clip arrays before/after this import were identical (22 clips, duration 46.605 seconds). Existing video-wrapper assets and existing timeline placements were retained.

This verifies native image availability in the hosted project bin. It does not claim a new visual edit, a full playback review, or that every unrelated Frame bug is resolved. The direct library video-upload form remains video-specific; original image import is supported through production packages.

The durable source change lives in this release directory because the root checkout predates the hosted source; deploying the root local-only server would replace unrelated hosted work. Future releases should preserve or apply these tested hosted changes when rebasing onto a new source export.
