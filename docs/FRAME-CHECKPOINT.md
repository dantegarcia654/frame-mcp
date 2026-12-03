# FRAME checkpoint — 2026-12-03

Start here when resuming the ChatGPT studio and personal-skills work. Prepared by Codex; creative acceptance remains with the owner.

## Source of truth

- Repository: https://github.com/dantegarcia654/frame-mcp
- Branch: `feat/chatgpt-studio-workflows`; draft PR https://github.com/dantegarcia654/frame-mcp/pull/26, stacked on `feat/remote-mcp-studio` / PR 25 (which includes PR 24).
- Last deployed code: `1d0a58185d1f03b7fdf0258643a4e4fc184a68ee`, engine 1.6.1.
- Read `AGENTS.md`, `docs/REMOTE-STUDIO.md`, and `docs/REMOTE-RELEASES.md` before editing or promoting. No merge or stable tag has been made.

## Cloud continuation

The browser-created Cloud task recovered the private packet outside Git, verified all 34 SHA-256 entries and its complete Git bundle, and resumed draft PR 26 from `46dc328913461c94b090f01fcc2760e3f791b20a`. The prior local submission failure is recorded below for historical context.

The studio's **Plan in chat** picker discovers installed planning skills through `frame_list_skills`. A draft request tells the host assistant which project and versioned instructions to read, asks for visual evidence and returns the beat sheet in chat for review. The assistant uses the existing caption tools after the owner requests placement. Video-specific notes stay with the edit. The private packages remain outside Git. The change increments the development version to 1.6.2.

The opt-in Chromium test drives the bundled studio inside two offset frames with synthetic footage and a simulated MCP Apps host. It clicks the planning controls, captures the prompt, reads the pinned instructions and three real FRAME preview frames, and verifies the timeline revision stays the same during planning. It then drags each V1 edge using main-page coordinates from Playwright's frame-aware handle bounds, and checks persisted source trim, neighboring clip placement and caption alignment. Both trims passed with the existing editor. The browser check can be run with the Playwright module and Chromium installed in a scratch directory:

```sh
FRAME_PLAYWRIGHT=/absolute/path/to/playwright-core/index.mjs \
FRAME_CHROME=/absolute/path/to/chromium \
node --test --test-name-pattern='OAuth: registration|nested studio' test/remote-studio.test.js
```

The isolated host exercise establishes the studio message handoff and browser/engine drag behavior. Actual ChatGPT rendering, the assistant's creative draft and creative acceptance still need an isolated connected ChatGPT session with selected footage. Production remains on the Mac-backed release above.

Cloud verification passed 24 targeted tests including the opt-in browser test, plus 63 smoke checks. The optional person-cutout checks were skipped because the isolated environment has no cutout engine. For the Cloud run, a scratch Chromium launcher used disposable profiles and Playwright to load the generated caption-raster test HTML because the managed browser blocks direct file navigation.

## Finished — preserve rather than rebuild

- OAuth connection works with repeated approval, ChatGPT callback CSP, client metadata and signed-key client authentication.
- ChatGPT embeds the local editor bundle, with live canvas playback and revision-checked manual edits through the shared editing engine. Captions, magnetic duration changes, overlay scale and effect opacity were exercised in actual ChatGPT; a downloaded 1080×1920 MP4 containing the changes was decoded.
- Private versioned editing sequences persist outside code releases. `/cut_deadspace` assembles only an empty V1 and removes measured pauses with timed-word protection. Silent screen recordings are retained. Studio controls save and run sequences.
- `/click_on_cuts` adds ordinary editable audio clips at contiguous main-footage cuts. It ignores opening/ending edges, gaps, caption boundaries and overlays; reruns synchronize its own tagged clips and preserve manual audio/music. Custom saved-pack sounds, gain and tracks are supported. An original synthesized generic click ships with the code; it is not an approved personal sample. No click pass was applied to the owner's current edit.
- Immutable checked releases, exact-commit health, rollback and a per-user macOS service are implemented. CI runs the same targeted and smoke checks.
- At code commit 1d0a581, all 21 targeted tests and the full smoke suite passed locally; both GitHub CI runs passed. The sound integration test decoded an exported MP4 and measured sound at the cut, plus stale-call rejection, idempotence and one-step undo. Technical checks do not establish listening or creative approval.

## Saved caption-story package

`caption-story` v1 is a private instruction-based FRAME skill. The prior live connector read it through `frame_read_skill`. The Cloud studio now offers it for host-assisted planning. Executable editing sequences still use `frame_run_workflow`.

Purpose: for silent, caption-driven videos, develop a compelling narrative from actual footage and use timed captions to guide attention. Start with a clear viewer promise/question, enough context, meaningful progression and a supported payoff; choose a different structure when it suits the material. Draft captions together as a continuous story, map each to visual evidence, allow readable timing across cuts, and use editable text clips when authorized. Do not invent drama or claims, force a tutorial onto every video, duplicate existing captions, or automatically add sound effects. Refine from real owner feedback. A concept request is not a request to caption the current project.

The exact personal instructions, versions, project snapshots and verification exports are preserved in the private checkpoint package linked from the originating chat. Do not publish that package or private project state into this public repository.

## Remaining work / next actions

1. In an isolated connected ChatGPT development studio, confirm the host receives the planning request, inspects the intended project and returns the reviewable draft. Exercise caption-story on a user-selected real edit when asked and use the owner's feedback to refine the copy and pacing.
2. Repeat the pointer-driven trims in actual nested ChatGPT frames with isolated data. Resolve each handle through the live frame hierarchy and use bounds in main-page coordinates for the mouse. Check both neighboring footage and caption timing after release.
3. Permanent address, account sign-in, always-on hosting and listing work are owned by “Prepare FRAME for MCP listing”, on `feat/hosted-mcp-accounts`. The existing Mac-backed connection still requires the Mac online. Its free tunnel address may change across tunnel or Mac restarts.

## Historical local Cloud handoff

The desktop environment inventory lists a runnable `frame-mcp` configuration. However the installed CLI's `codex cloud list` and `codex cloud exec` both returned `Error: no cloud environments are available for this workspace`. The desktop handoff tool explicitly does not support cloud handoff or moving its own calling chat. No cloud task was created by those attempts. Do not claim cloud execution is running until a submitted task has an ID and its status is verified.

The private packet's START-HERE document records local recovery locations. Keep personal skills, local credentials, OAuth state and source recordings in their private stores.
