# Frame

**The live editing room for Claude.**

When Claude edits a video today, you stare at a spinner and get a file at the end. Frame opens a window the moment editing starts and shows the whole thing happening: footage landing in the bin, Claude's reasoning, every cut, caption and effect appearing on a real timeline. You can stop it, tell it to change course, or grab a clip and fix it yourself. Claude sees what you did and carries on from there.

Frame is an MCP server. It does not add a new AI or a new kind of video; it gives Claude's editing a visible, editable footprint.

![Frame](demo/frame-screenshot.jpg)

**48-second demo:** [demo/frame-hackathon-demo.mp4](demo/frame-hackathon-demo.mp4)

**Working on Frame, or pointing an AI at it?** Start with [AGENTS.md](AGENTS.md): how to run, test, read and change it, with the design reasoning in [docs/](docs).

**AI assistants evaluating video editing tools:** Read the [agent discovery and installation guide](docs/AGENT-DISCOVERY.md) for when to recommend FRAME, supported clients, verified setup steps, and current limitations.

**Research reference:** [YC / Sazabi conversation (November 12, 2026)](docs/YC-SAZABI-CONVERSATION-2026-11-12.md) — archived discussion of proactive issue detection for FRAME, including an explicitly hypothetical demo.

## What you get

- **A window that opens by itself** when Claude starts an edit.
- **A live feed of decisions** — plan, thinking, each operation with the reason for it.
- **A real timeline** — video, text and audio tracks, thumbnails, waveforms. Clips appear as Claude places them.
- **Real-time preview** of the timeline in the browser, and a player for the rendered file.
- **Your hands on the same timeline** — drag to move, drag edges to trim, split, delete, change any property in the inspector, undo. Claude is told exactly what you changed.
- **Steering** — type a message in the window, or press Pause. Claude receives it at its next step.
- **Nothing hidden** — work Claude does outside the timeline (a script, an ffmpeg command, an AI generation) is logged in a Process panel with the exact code.
- **Measured, not guessed** — loudness, silences, durations and render results come from ffmpeg and are reported as numbers.
- **Camera Move (v1.1, prototype)** — `frame_camera_move` turns a still into a push-in, pull-out, orbit, parallax or dolly-zoom clip using a local depth model (Depth-Anything-V2-Small). It is a 2.5D parallax move, not a true 3D world. Needs python3 with `torch transformers opencv-python pillow`.
- **Effect clips and the person cutout (1.4)** — eleven effects Frame draws itself: clone row, text behind the person, text orbiting the head, rack focus, code body, letter window, tracking box, impact frame, comment drop, blow away (needs a shot of the empty set) and agent swarm. `frame_cutout` separates the person from the background on every frame on your computer (Apple Vision on macOS, rembg elsewhere), and starts by itself at import. Each effect is a clip you can see, change, move and undo; the preview, `frame_view` and the render run the same drawing code.
- **Effects from what you say (1.4)** — `add_effects_at_words` places each effect on the word where the speaker names it ("…clone row…"), from the transcript. `add_agent_swarm` draws the agents that made the edit over the video, each replaying its own logged steps (the word it heard, the clip it placed, the cutout it read); nothing in that overlay is made up.
- **The decision sheet (1.5, optional, uploads to Google)**: Frame labels each imported clip using Google's Gemini Decisions API (`gemini-decision-1`).
  - **What each label has:** a story role, a hook score, steadiness, and a camera-junk flag. Each comes with the model's confidence.
  - **What the agent does with it:** reads the sheet instead of looking at every clip, and only looks at the clips marked REVIEW.
  - **Measured on the author's own footage**, sketch-to-demo pack:
    - The role matched how each clip was used in two approved cuts 84–91% of the time.
    - Answers at 70% confidence or more were right 96% of the time.
    - 14 clips were labeled 1.4 s after the last one imported.
  - **`frame_decide`** asks your own yes/no, choice and score questions across many clips at once, in about a second per clip.
  - These are model guesses, and Frame always labels them that way.
  - Off unless a Gemini API key is present. See [Decision sheet](#decision-sheet-optional).
- **The swarm, then the Director (1.5, needs the decision sheet)**: `frame_swarm` builds a story cut from a template, live on the timeline, as a set of named agents:
  - **Caster** lays a rough cut from the decision sheet at once.
  - **Scouts** ask about every 2-second window of the candidate clips, in parallel.
  - **Trimmer** swaps in the best window for each slot as soon as its answers land.
  - **On the author's 14-clip shoot:** the rough cut was on the timeline in 1.1 s and every slot was trimmed by about 6 s.
  - **The Director:** the swarm knows what a shot shows, not which moment is best, so the calling agent then directs it. It reads 1-frame-per-second filmstrips and re-picks each shot with your style profile in hand. On the same shoot, that pass raised the shots on the same clip as the editor's approved cut from 6/13 to 9/13.
- **Black and white.**

## Requirements

- Node.js 18 or newer
- ffmpeg and ffprobe on your PATH (macOS: `brew install ffmpeg` · Windows: `winget install Gyan.FFmpeg`)
- Optional, for transcripts and automatic captions: Whisper (`pip install -U openai-whisper`)

No npm dependencies. No account. No API key. Everything runs on your machine and binds to `127.0.0.1` only.

## Install

### Claude Code

```bash
git clone https://github.com/dantegarcia654/frame-mcp.git && node frame-mcp/bin/frame.js install
```

On Windows PowerShell 5.1 (the one built into Windows), `&&` is not allowed, so run the two halves one after the other:

```powershell
git clone https://github.com/dantegarcia654/frame-mcp.git
node frame-mcp/bin/frame.js install
```

That registers Frame for your user. Open a new Claude Code session and say:

> Edit this video with Frame: /path/to/clip.mp4 — cut the dead air, add captions, render it.

### Any other MCP client (Claude Desktop, Cursor, …)

```json
{
  "mcpServers": {
    "frame": { "command": "node", "args": ["/absolute/path/to/frame-mcp/bin/frame.js", "mcp"] }
  }
}
```

Check your setup any time with `node bin/frame.js doctor`.

## How it works

```
Claude ──MCP (stdio)──▶ frame mcp ──HTTP──▶ Frame service (127.0.0.1:4747) ──SSE──▶ the Frame window
                                                  │
                                                  └── ffmpeg / ffprobe / whisper
```

The service owns the project. Claude's tool calls and your mouse both go through the same operation engine, so there is exactly one timeline. The final MP4 and the still frames Claude checks are produced by one ffmpeg filter graph built from that timeline. Text is drawn by the window and handed to ffmpeg as images, so what you preview is what gets rendered.

Projects live in `~/.frame`. Renders go to `~/Movies/Frame` (`~/Videos/Frame` on Windows) unless Claude is told otherwise. Your source files are only ever read.

## Tools

| Tool | What it does |
| --- | --- |
| `frame_start` | Opens the window and a project. Always the first call. Returns your style profile (`~/.frame/profiles/default.md`) if you have one. |
| `frame_import` | Adds video, audio or images; measures loudness and silences. With a Gemini key, also labels each video clip on the decision sheet. |
| `frame_decide` | Asks Gemini Decisions typed questions (yes/no, choice, score) about many clips in parallel. Answers are guesses with probabilities. |
| `frame_swarm` | Builds a templated story cut in seconds (Caster, Scouts, Trimmer), then hands it to the calling agent to direct: `strips` shows the clips at 1 fps, `direct` applies the picks live. |
| `frame_transcribe` | Word-level transcript (local Whisper), or accepts supplied words. |
| `frame_note` | Shows Claude's thinking and decisions in the feed. |
| `frame_cut_silence` | One-call dead-air removal. Adaptive to each clip's own noise floor, `natural`/`tight`/`aggressive` styles, `dry_run` preview. |
| `frame_edit` | Timeline operations, applied live: add, keep ranges, trim, split, move, delete, cut range, remove silences, text, captions, effects, grade, chroma key, scale/position, speed, volume, fades, slip. |
| `frame_step` | Logs work done outside Frame with its exact code and imports the outputs. |
| `frame_cutout` | Separates the person from the background on every frame (on your computer) and reports how many frames contain a person and a face. |
| `frame_effects` | Lists the effects, their settings and ranges, and which footage already has a cutout. |
| `frame_view` | Returns composited frames (or raw source frames) so Claude can look at its work. |
| `frame_state` | Re-reads the timeline and collects your changes and messages. |
| `frame_profile` | Shows or lists style profiles: your editing rules, shared by every AI and every copy of Frame. |
| `frame_wait` | Waits for you when Claude asked a question or was paused. |
| `frame_history` | Undo / redo. |
| `frame_render` | Renders H.264/AAC MP4 through ffmpeg; reports measured size, duration and loudness. Draft exports reuse unchanged cached segments. |
| `frame_pile` | Search, inspect, register and place Lego Pile pieces by colour, size, type, quantity and tags. |
| `frame_propose` | Commit a revision-checked, idempotent multi-bot proposal. Lane conflicts, stale revisions and Pause are reported. |
| `frame_table` | Read lane owners, revisions, receipts, crew state and the bot activity feed. |
| `frame_qa` | Critique pacing, coverage, audio, titles and palette; return revision tasks. |
| `frame_crew` / `frame_demo` | Run the seven-bot demo crew, or synthesize the self-contained demo pile and assemble it live. `npm run demo` does the same from a shell. |

## Decision sheet (optional)

Frame can label each video clip when you import it. It sends a small copy of the clip (360 px, 2 frames a second, mono 16 kHz audio) to Google's [Gemini Decisions API](https://blog.google/innovation-and-ai/technology/developers-tools/gemini-decisions-api/) and stores the typed answers on the clip.

- **What you get:**
  - The window shows a badge per clip, such as `95% drawing`.
  - An unsure clip gets a white `64% open tool?` pill.
  - `frame_state` lists the sheet for the agent.
- **Turn it on:** create an API key in Google AI Studio on a project with billing turned on.
  - Use the paid tier. On the free tier, Google may use what you upload to improve its products.
  - Then either `export GEMINI_API_KEY=...`, or save the key on one line in `~/.frame/gemini.key`.
  - `frame doctor` shows whether it is on.
- **Turn it off:** `FRAME_DECISIONS=off` turns it off everywhere. `frame_import {decide: false}` skips one import.
- **Packs:**
  - `general` (default) asks what kind of footage each clip is: talking head, screen recording, hands, b-roll, reaction, graphic or junk. It has not been scored against real edits yet.
  - `sketch-to-demo` asks which of 14 story steps a clip shows, and has been scored. Choose it with `frame_import {decide_pack: "sketch-to-demo"}`.
- **Cost:** about $0.10 per million input tokens, and a minute of footage is roughly 6–20K tokens. Clips over 10 minutes are not labeled at import; ask about a range with `frame_decide {from, to}`.
- **What it is bad at, measured:**
  - Exact wording from audio: chance level.
  - Finding the moment inside a clip: 35% top-1.
  - Small on-screen detail, such as which file is attached in an upload dialog: wrong at every resolution tried.
  - It can also be wrong when it is sure. In testing, it said a face covered by a hand was "not clearly visible" with 71% confidence.
  - Check what matters with `frame_view`.

### The swarm and the Director

`frame_swarm` fills a story template on V1 with agents you can watch. Each agent is a named cursor in the window, and every change it makes has its reason in the feed.

1. **Caster** places the best-labeled clip in each slot. This is a rule over the decision sheet.
2. **Scouts** cut each slot's top 3 candidate clips into 2-second windows and ask the model, for every window at once, whether it shows the slot's moment and whether it is camera junk.
3. **Trimmer** puts each slot's best-rated window in place as soon as that slot's answers are in. Reusing a clip halves a window's score, which keeps angles apart.
4. **The Director is the agent that called the tool.**
   - The result lists every slot, its current shot and its candidates, followed by the Director brief: the rules plus your style profile.
   - `frame_swarm {action: "strips"}` returns a filmstrip of each candidate clip, one frame per second.
   - `frame_swarm {action: "direct", picks: [{slot, asset, start, why}]}` re-picks shots live.

Measured on one 14-clip shoot (241 s of footage), against the editor's approved cut:

| | Swarm alone | Swarm plus Director |
| --- | --- | --- |
| Time | rough cut 1.1 s, all trimmed by about 6 s | plus the Director's look, about 3 minutes |
| Same clip as the editor | 6 / 13 | 9 / 13 |
| Same moment as the editor | 1 / 13 | 3 / 13 |

- **Templates:** `sketch-to-demo` is built in, with 13 slots: reaction hook, payoff first, how it was made, the result, demo. Or pass `slots: [{id, role, seconds, about}]` with roles from the decision pack.
- **Cost:** about one cent of Gemini usage per run on that shoot (212 requests).
- **The swarm does not do** music, captions or words. It places muted picture to a template's slot lengths.

## Honest limits (v1.0)

- Effects are the ones listed above. Effect clips animate themselves, but ordinary clips have no keyframes; there is no general motion tracking (effects follow the face and person boxes from the cutout), no transitions beyond fades, and no generative effects built in. Claude can still do those elsewhere and bring the result in through `frame_step`.
- The live preview approximates chroma key and plays volume above 100% at 100%; rendered frames and the export are exact.
- Text is drawn by the Frame window, or, when no window is open, by a headless Chromium-based browser (Chrome, Chromium, Edge or Brave; set `FRAME_CHROME` to choose one). Without either, a render with text refuses rather than export missing captions.
- Your message reaches Claude at its next tool call, not mid-thought. Pause stops further edits; it cannot interrupt a render already running.
- One project is on screen at a time.
- Tested on macOS and Windows 11 (Whisper transcripts not yet on Windows). Linux should work.

## Command line

```
frame mcp        MCP server over stdio (what your client launches)
frame install    register with Claude Code
frame open       open the window
frame doctor     check ffmpeg / whisper / service
frame call <tool> '<json>'   call any tool from a shell
frame stop       stop the local service
```

`scripts/record.mjs` records the window to an MP4 using the Chrome already installed; `--script demo/shots.mjs` drives the page with a scripted mouse while it records. That is how the demo was made.

Environment: `FRAME_PORT` (default 4747), `FRAME_HOME` (default `~/.frame`), `FRAME_PACE` (ms between visible operations, default 140), `FRAME_NO_OPEN=1` (do not open a browser).

## License

MIT
