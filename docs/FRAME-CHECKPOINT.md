# FRAME checkpoint — 2026-12-03

Start here when resuming the ChatGPT studio and personal-skills work. Prepared by Codex; creative acceptance remains with the owner.

## Source of truth

- Repository: https://github.com/dantegarcia654/frame-mcp
- Branch: `feat/chatgpt-studio-workflows`; draft PR https://github.com/dantegarcia654/frame-mcp/pull/26, stacked on `feat/remote-mcp-studio` / PR 25 (which includes PR 24).
- Last checked and deployed code: `1d0a58185d1f03b7fdf0258643a4e4fc184a68ee`, engine 1.6.1. Later documentation checkpoints do not imply a new deployed release.
- Read `AGENTS.md`, `docs/REMOTE-STUDIO.md`, and `docs/REMOTE-RELEASES.md` before editing or promoting. No merge or stable tag has been made.

## Finished — preserve rather than rebuild

- OAuth connection works with repeated approval, ChatGPT callback CSP, client metadata and signed-key client authentication.
- ChatGPT embeds the local editor bundle, with live canvas playback and revision-checked manual edits through the shared editing engine. Captions, magnetic duration changes, overlay scale and effect opacity were exercised in actual ChatGPT; a downloaded 1080×1920 MP4 containing the changes was decoded.
- Private versioned editing sequences persist outside code releases. `/cut_deadspace` assembles only an empty V1 and removes measured pauses with timed-word protection. Silent screen recordings are retained. Studio controls save and run sequences.
- `/click_on_cuts` adds ordinary editable audio clips at contiguous main-footage cuts. It ignores opening/ending edges, gaps, caption boundaries and overlays; reruns synchronize its own tagged clips and preserve manual audio/music. Custom saved-pack sounds, gain and tracks are supported. An original synthesized generic click ships with the code; it is not an approved personal sample. No click pass was applied to the owner's current edit.
- Immutable checked releases, exact-commit health, rollback and a per-user macOS service are implemented. CI runs the same targeted and smoke checks.
- At code commit 1d0a581, all 21 targeted tests and the full smoke suite passed locally; both GitHub CI runs passed. The sound integration test decoded an exported MP4 and measured sound at the cut, plus stale-call rejection, idempotence and one-step undo. Technical checks do not establish listening or creative approval.

## Saved skill draft — not yet exercised on footage

`caption-story` v1 is a private, instruction-based FRAME skill, discoverable through `frame_list_skills` and `frame_read_skill`. The live connector successfully read it. It is not a deterministic `frame_run_workflow` recipe or a one-click studio action.

Purpose: for silent, caption-driven videos, develop a compelling narrative from actual footage and use timed captions to guide attention. Start with a clear viewer promise/question, enough context, meaningful progression and a supported payoff; choose a different structure when it suits the material. Draft captions together as a continuous story, map each to visual evidence, allow readable timing across cuts, and use editable text clips when authorized. Do not invent drama or claims, force a tutorial onto every video, duplicate existing captions, or automatically add sound effects. Refine from real owner feedback. A concept request is not a request to caption the current project.

The exact personal instructions, versions, project snapshots and verification exports are preserved in the private checkpoint package linked from the originating chat. Do not publish that package or private project state into this public repository.

## Remaining work / next actions

1. Resume this branch, verify the checked commit and existing tests, and avoid restarting finished implementation.
2. Exercise caption-story on a user-selected real edit when asked; refine voice, story order, reading pace and payoff. Decide how the studio should distinguish creative planning skills from deterministic editing recipes; do not misrepresent generated narrative as an engine operation.
3. Continue real-host interaction validation, especially pointer-driven edge trimming in nested ChatGPT frames. Numeric magnetic duration edits are proven; coordinate-driven drag automation had unreliable frame offsets. Preserve the shared UI/engine architecture.
4. Permanent address, account sign-in, always-on hosting and listing work are owned by a separate active chat, “Prepare FRAME for MCP listing”, on `feat/hosted-mcp-accounts`. Inspect/coordinate that work before changing hosting or auth. Do not overwrite its checkout, deploy over its service or duplicate its work. The owner has not selected a domain.
5. The existing Mac-backed connection still requires the Mac online. Its free tunnel address is not reserved across tunnel/Mac restarts. Moving development to Codex Cloud does not itself migrate the production video service, footage or OAuth grants.

## Cloud handoff status at checkpoint

The desktop environment inventory lists a runnable `frame-mcp` configuration. However the installed CLI's `codex cloud list` and `codex cloud exec` both returned `Error: no cloud environments are available for this workspace`. The desktop handoff tool explicitly does not support cloud handoff or moving its own calling chat. No cloud task was created by those attempts. Do not claim cloud execution is running until a submitted task has an ID and its status is verified.

Use the saved branch and this document for the next cloud task once environment access is available. Transfer personal skills through an authorized private channel, not through this repository. Leave local credentials, OAuth state and source recordings in their owning stores. The private checkpoint's START-HERE document records exact local recovery locations.
