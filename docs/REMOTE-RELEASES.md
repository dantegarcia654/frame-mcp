# Developing and releasing the ChatGPT studio

The ChatGPT app is the local editor, bundled by `src/studio-bundle.js` from `ui/index.html`, `style.css`, `app.js` and their modules. `ui/remote-bridge.js` changes the transport, not the editing behavior. Captions, overlays, effects and magnetic timing use the same `applyOp` engine as the local editor and export.

## Development

Use an isolated worktree and a dedicated root/ports. Do not edit a running release or point development at the production data folder.

```sh
node bin/frame.js remote --root ~/.frame-dev --port 4877 --engine-port 4887 --tunnel cloudflare
```

Connect that address as **FRAME Dev** when testing in ChatGPT. It has separate OAuth grants, projects, exports and personal skills. The read-only footage library can be the same. Production is **FRAME 2.2** on ports 4777/4787. The owner approves new account connections; an update to the existing endpoint should not require reconnecting.

Manual verification must include selecting and editing a caption; dragging both edges of a V1 section and checking its neighbor/caption; adding and moving an overlay; changing an effect; undo/redo; saving and rerunning a skill; preview playback and a downloaded, decoded export. Test inside actual ChatGPT after deployment. A fake host or successful tool response cannot prove the app displayed.

## Personal editing skills

`src/workflows.js` owns a small data-only workflow language and validates every step. `/cut_deadspace` assembles imported footage only when V1 is empty and cuts measured pauses, protecting timed words when available. It refuses missing audio measurements. Review creative pacing by ear; the command cannot identify intentional dramatic beats.

`/click_on_cuts` is an optional sound pass: a replaceable synthesized mouse click at contiguous V1 cuts, excluding opening/ending edges, gaps, captions and overlays. It synchronizes its own tagged audio clips on reruns, preserves manual audio/music, and is undoable. Audio is copied into a durable pack on first use; no release-directory dependency. Custom pack items and volume/track settings can be saved in a workflow. Never apply it merely because it is available.

The studio's **Save sequence as skill** can combine assembly, pacing, optional mouse clicks and the selected caption/picture/effect style. ChatGPT can save longer sequences through `frame_save_workflow`, and can discover/run them through `frame_list_workflows` / `frame_run_workflow`. These are FRAME commands, not native ChatGPT slash-menu registrations. The studio picker works without another model round trip.

Private definitions live at `<root>/workflows/<command>/workflow.json`. Each saved version is retained under `versions/`; a Skill package is generated under `<root>/workflows/skills/`. Saved definitions survive fresh chats and code releases. Updates require the previous version. Each run records the version used and applies the sequence as one undo step. Do not put private styles, footage or credentials into the public repository. Workflows run through the engine, not executable downloaded scripts.

## Release

One release captain commits an explicit reviewed file list, pushes a feature branch, opens a draft PR and checks CI. Never commit local OAuth state, keys, recordings, personal skills or browser output.

```sh
node scripts/release-remote.mjs stage
node scripts/release-remote.mjs configure --url https://YOUR-EXISTING-MCP-ORIGIN
node scripts/release-remote.mjs promote
node scripts/release-remote.mjs install
node scripts/release-remote.mjs status
```

`stage` archives the committed tree into `<root>/releases/<commit>` and runs the engine smoke suite and targeted tests there. Only a checked release can be promoted. `current` is an atomic pointer; `previous` enables rollback. The per-user macOS background service watches the pointer, stops the old runtime and starts the new one. It preserves the root holding OAuth, projects, exports and private skills. Health checks verify the exact commit, not just an open port. The first promotion prepares the pointer; `install` starts it. Later promotions restart automatically.

```sh
node scripts/release-remote.mjs rollback
```

After tool schemas or UI resource names change, refresh the app's actions in ChatGPT and open a new chat. Do not remove the connection as the first troubleshooting step. Historical tool-result widgets can retain the UI snapshot from when they were created. Reopen the studio with a new `frame_studio` call or start a fresh chat after a UI update; reloading alone may leave the old widget unchanged.

## Address and startup limits

The service starts automatically at login and recovers after a runtime crash. The public tunnel is a separate service. Updating FRAME preserves an already-running quick tunnel's address, but a quick tunnel cannot preserve its hostname after its tunnel process/Mac restarts. A named tunnel or another reserved HTTPS endpoint is required for that guarantee. Account approval is needed to configure one; selecting a domain is not required to develop or release the editor. The owner must be online for local footage to be available.

There is no automatic merge or silent production promotion. CI checks are evidence; creative acceptance happens in the editor. Preserve a previous checked release until a real ChatGPT session and export pass.
