# FRAME in ChatGPT

FRAME's remote server exposes the local editing engine through OAuth and Streamable HTTP MCP. The private single-owner integration serves real local footage, the same studio used locally, undoable editing tools, personal workflow skills and MP4 exports.

```sh
node bin/frame.js remote --tunnel cloudflare
# To retain an already-running tunnel across FRAME updates:
node bin/frame.js remote --public-url https://YOUR-EXISTING-MCP-ORIGIN
```

Add the printed `/mcp` URL as a custom ChatGPT server with OAuth. The owner enters the one-time code from the Mac notification or loopback approvals page. Code approval must return to ChatGPT; the server allows only the registered callback origin in its form policy. Repeated approval submissions repeat the redirect, while token exchange remains single use. Verify that ChatGPT received an access token and actually called a tool.

## Studio and manual edits

`ui://frame/studio/v3.html` is built from the local `ui/index.html`, `style.css`, `app.js` and their modules. The shared canvas composites source media directly, avoiding a new full-video render on every trim or style adjustment. The remote adapter uses signed, expiring, project/asset-bound media URLs and the app-only `frame_editor_action` MCP tool. No public write capability is embedded in media links.

The studio has the local magnetic timeline, inspector and revision controls. Drag clip edges to shorten/extend sections; V1 ripples later sections and aligned captions. Move footage to V2/V3 for overlays; change size, placement, opacity and grade in the inspector. Captions support content, type size, position, outline, color, line wrapping and direct canvas manipulation. Effects use the same catalog and drawing code as the local editor; effects requiring a person matte need a completed cutout. Moving/cutout effects retain the local editor's approximation warning during playback; pause or export for exact frames.

Manual writes carry the current timeline revision and reject stale edits. The engine preflights manual operation batches before committing them. The normal undo/redo path applies to both chat and hand edits. App-only operations stay separate from the model's smaller, typed tool surface.

## Saved personal skills

Use `/cut_deadspace` in the studio command box, select it in the skill picker, or ask ChatGPT to run it. It assembles imported footage if V1 is empty and tightens measured waveform pauses, with timed-word protection when available. It preserves an existing cut and refuses missing audio measurements.

**Save sequence as skill** combines assembly, pause removal and a selected caption/picture/effect style. The agent can also list, save and run explicit data steps through the workflow tools. Definitions, instructions, versions and run history persist in FRAME's private data root across chats, restarts and code releases. Generated Skill packages are discoverable through the existing skills extension/read-skill tool. Only the generic editing and dead-space skills are distributed with the repository.

### Planning in chat

In the hosted studio, choose **Plan in chat**, select an installed planning skill and choose **Request draft**. FRAME sends the host assistant the current project ID and revision and the selected skill's version and instruction digest. The assistant reads the private instructions through `frame_read_skill`, checks the named project's timeline and looks at composited frames before drafting in chat. For a caption story, the review includes timing, exact caption copy, the purpose of each beat and its visual evidence. If footage is unavailable, the assistant identifies what it needs to verify. Ask the assistant to place the captions after review, using the existing editable text clips. Feedback applies to the current video unless you explicitly ask to save a reusable preference.

Install planning packages in FRAME's existing private skill directories. In a new package or version, set `metadata.version` to a positive integer and `metadata.frame-mode` to `planning` in `SKILL.md`. FRAME also recognizes the existing private `caption-story` v1 package. Keep prior versions in a private archive outside the active skill directories, increment the version for revisions and reopen the studio after replacing a package. The digest check binds a draft request to the selected `SKILL.md`. These packages can also be requested directly in a chat with the FRAME tools connected.

## Security and transport

- Single-owner OAuth with PKCE, constrained client metadata/redirects, opaque hashed tokens, rotation, and local-only owner approval. Approval requests and code attempts are rate-limited.
- Media and export links are signed and expire. Model results use IDs; the richer UI metadata excludes filesystem paths. Media signatures bind project, asset, resource kind and expiry.
- `resources/read` includes the cache lifetime and private scope required by ChatGPT's resource validator. Tools and UI declare MCP Apps metadata and CSP domains.
- Each runtime uses an isolated engine root/port. Production grants and private skills live outside immutable code releases.

## Verification and release

See [REMOTE-RELEASES.md](REMOTE-RELEASES.md) for development isolation, acceptance checks, versioned releases, background startup and rollback. CI runs the engine regression suite plus OAuth, remote studio, event and saved-workflow tests.

Known limits: the owner's Mac must be online; a free quick tunnel does not keep its hostname after the tunnel restarts; native ChatGPT file uploads are not wired to Frame Inbox; this is a private integration, not a public-directory listing. An account-approved reserved endpoint is still required for a permanent URL.
