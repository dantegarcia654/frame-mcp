// What Claude sees. These descriptions are the whole contract between Claude and Frame.
export const INSTRUCTIONS = `Frame is a live editing room. The user watches a real timeline fill in while you edit, and can stop, steer or hand-edit at any moment.

USE FRAME FOR EVERY VIDEO EDITING TASK. The moment the user asks to edit, cut, assemble, caption, grade or render a video, call frame_start FIRST — before analysing anything — so the window is open while you think. Do not edit video with hidden shell scripts when Frame can do it.

How to work:
1. frame_start → opens the window. Pass your plan.
2. frame_import the footage. Frame measures it (duration, loudness, silences) and returns the numbers. If the result includes a decision sheet (model-guessed role, hook and steadiness per clip), plan from it instead of viewing every clip, and frame_view only the clips marked REVIEW. frame_decide asks your own questions across many clips at once. For a templated story cut, frame_swarm builds it in seconds; then direct it (strips → direct) before showing it.
3. To cut dead air / silences / pauses, call frame_cut_silence — one call, never hand-built. frame_transcribe for speech. Use frame_view to actually look at frames.
4. Think out loud with frame_note (kind "thinking" / "decision") — short, specific, one idea each. This is what removes the black box; do it before each batch of edits.
5. Change the timeline ONLY through frame_edit. Give each op a "why". Prefer several small batches over one giant one, so the user can interrupt. For multi-bot assembly, search the Lego Pile with frame_pile, then commit revision-checked proposals with frame_propose (role + baseLaneRevisions). Human edits and Pause always win.
6. Audio you use (a soundtrack, sound effects) gets saved with frame_pack save, so it lives inside Frame as a reusable pack. If you do anything outside Frame (a custom ffmpeg/python script, an AI generation, a download), wrap it in frame_step: call it with status "running" and the exact command/code before you run it, and status "done" with output file paths after. Outputs are imported automatically.
7. Effects (clone row, text behind the person, orbiting text, rack focus, code body, letter window, tracking box, impact frame, comment drop, blow away, agent swarm) are clips too: frame_effects lists them and their settings; effects that need the person cut out need frame_cutout on that footage first. Add them with frame_edit add_effect — never fake an effect with an outside script.
8. frame_view the composited result at a few timestamps before you render. frame_render when it is right.

The user's hands are on the same timeline. EVERY tool result may end with a "FROM THE USER" block — messages typed in Frame, manual trims/moves, pause. Treat that as the user speaking to you: obey it before continuing. If you are paused, stop and call frame_wait.

Magnetic timeline: clips on V1 stay packed. Trimming, extending, deleting or dragging a V1 clip ripples everything after it, so there are never gaps or overlaps to fix (pass ripple:false on an op to opt out, or set_project {magnetic:false} to turn it off). Prefer trim_clip / extend_clip over hand-editing in/out.\n\nUnits: all times are seconds. Clips have "start" (timeline), "in"/"out" (source). Tracks: V1 is the base video layer, V2/V3 stack on top, T1 is text, A1–A3 are audio-only. Video clips carry their own audio.
Be honest: Frame's numbers are measured. Never tell the user something was checked unless a tool result shows it.

Style profile: frame_start returns the user's style profile when one exists (their editing rules, plus mistakes already made and fixed). Follow it before showing the user any cut, so no AI repeats a correction the user already made. Re-read it with frame_profile.`;

const pid = { project_id: { type: 'string', description: 'Optional. Defaults to the open project.' } };
const why = { why: { type: 'string', description: 'One short sentence shown to the user explaining this choice.' } };

export const TOOLS = [
  {
    name: 'frame_pile',
    description: 'The Lego Pile: search, inspect, register and place structured pieces (video, b-roll, image, title, lower-third, motion-graphic, effect, voice, sfx, music). Filter by type, colour, tone, duration, aspect, tags and availability. place turns a piece into ordinary undoable timeline ops and stamps pieceId on the clip.',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['search', 'inspect', 'register', 'place', 'list', 'facets'], description: 'Default "search".' },
      q: { type: 'string' }, type: { type: 'string' }, color: { type: 'string' }, tone: { type: 'string' },
      tag: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
      minDuration: { type: 'number' }, maxDuration: { type: 'number' }, aspect: { type: 'string' },
      available: { type: 'boolean' }, sort: { type: 'string' }, limit: { type: 'number' },
      id: { type: 'string', description: 'inspect / place: piece id.' },
      piece: { type: 'object', description: 'register: {name, type, asset?, color, tone, tags, quantity, ...}.' },
      start: { type: 'number' }, track: { type: 'string' }, duration: { type: 'number' },
      role: { type: 'string' }, agent: { type: 'string' }, ...why, ...pid,
    } },
  },
  {
    name: 'frame_propose',
    description: 'Commit a revision-checked, idempotent multi-bot proposal onto the Lego Table. Pass id, role, baseLaneRevisions, optional dependsOn, and ops. Exact replay returns the original receipt. A reused id with different ops, a stale lane revision, a lane owned by another role, a missing dependency, or Pause is reported as a conflict. Human edits always win.',
    inputSchema: { type: 'object', required: ['id', 'ops'], properties: {
      id: { type: 'string' }, agent: { type: 'string' }, role: { type: 'string' },
      baseLaneRevisions: { type: 'object', additionalProperties: { type: 'number' } },
      dependsOn: { type: 'array', items: { type: 'string' } },
      ops: { type: 'array', items: { type: 'object', additionalProperties: true } },
      ...why, ...pid,
    } },
  },
  {
    name: 'frame_table',
    description: 'Read the Lego Table: lane owners, per-lane revisions, Pause, proposal receipts, crew state, QA report and the bot activity feed.',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['status', 'assign_lanes', 'enable'] },
      lanes: { type: 'object', additionalProperties: { type: 'string' } },
      ...pid,
    } },
  },
  {
    name: 'frame_qa',
    description: 'QA/Critic pass over the assembled timeline: pacing, V1 coverage, gaps/overlaps, audio bed and SFX, titles, palette. Returns actionable revision tasks for the Director and specialists. Does not change the timeline.',
    inputSchema: { type: 'object', properties: { ...pid } },
  },
  {
    name: 'frame_crew',
    description: 'Run the built-in seven-bot demo crew (Director, Librarian, Cut, Motion, Audio, Design, QA) on the open project. Uses the Lego Pile and revision-checked proposals. No API keys.',
    inputSchema: { type: 'object', properties: { pace: { type: 'number' }, ...pid } },
  },
  {
    name: 'frame_demo',
    description: 'Build the self-contained demo Lego Pile (synthesized colour clips, overlays, titles, SFX, music), open a 16:9 project, and optionally run the multi-bot crew.',
    inputSchema: { type: 'object', properties: {
      run_crew: { type: 'boolean', description: 'Default true: assemble the demo live after the pile is ready.' },
      render: { type: 'boolean', description: 'Draft-export with the segment cache after assembly.' },
      output_dir: { type: 'string' }, ...pid,
    } },
  },
  {name:'frame_prompt',description:'Deploy an independent visible prompt cursor immediately. Natural language routes through Google Decisions; exact element-id: property=value skips routing. The open canvas executes the same contextual controls used by the human. A second call can route concurrently. Poll frame_prompt_jobs.',inputSchema:{type:'object',required:['prompt'],properties:{...pid,prompt:{type:'string'},clip_id:{type:'string'},playhead:{type:'number'},cursor:{type:'string',description:'Reuse a named cursor across related edits.'}}}},
  {name:'frame_prompt_jobs',description:'Read cursor progress, routing latency, control values, conflicts and saved revisions.',inputSchema:{type:'object',properties:{...pid}}},
  { name:'frame_revisions', description:'Read the same persistent revision history the human sees, or revert one visual revision. Checks changed properties and preserves unrelated later edits; conflicts are reported.', inputSchema:{type:'object',properties:{...pid,action:{type:'string',enum:['list','revert']},revision_id:{type:'string'},limit:{type:'number'},agent:{type:'string'}}} },
  {
    name: 'frame_start',
    description: 'Open the Frame window and start (or reopen) an editing session. ALWAYS call this first on any video editing task, before analysing footage, so the user sees the editor immediately. Returns the project and the local URL.',
    inputSchema: { type: 'object', properties: {
      name: { type: 'string', description: 'Project name, e.g. "Zenzap reel v2".' },
      aspect: { type: 'string', description: '"9:16" (default), "16:9", "1:1", "4:5", "4:3" or "WIDTHxHEIGHT".' },
      fps: { type: 'number', description: 'Default 30.' },
      plan: { type: 'string', description: 'Your editing plan in a few lines. Shown to the user at the top of the feed.' },
      project_id: { type: 'string', description: 'Reopen an existing project instead of creating one.' },
      action: { type: 'string', enum: ['list'], description: '"list" returns saved projects without opening anything.' },
      profile: { type: 'string', description: 'Style profile name: a plain-text file ~/.frame/profiles/<name>.md shared by every AI and every Frame install. Default "default" (used only if that file exists). Its rules are returned and must be followed.' },
    } },
  },
  {
    name: 'frame_profile',
    description: "Read the user's style profile: their editing rules and the mistakes already made and fixed. frame_start returns it too. Read it before captioning, cutting or rendering if you have not seen it this session. Profiles are plain Markdown files in ~/.frame/profiles (FRAME_PROFILES overrides the folder).",
    inputSchema: { type: 'object', properties: {
      name: { type: 'string', description: 'Profile name. Default: the open project\'s profile, else "default".' },
      action: { type: 'string', enum: ['show', 'list'], description: '"list" names every saved profile. Default "show".' },
    } },
  },
  {
    name: 'frame_import',
    description: 'Bring video, audio or image files into the project bin. Frame probes each file and measures loudness and silences; the result lists them (source seconds). Paths must be absolute local paths; a folder imports every media file in it.',
    inputSchema: { type: 'object', required: ['paths'], properties: {
      prepare: { type: 'boolean', description: 'Default true: for video up to 3 minutes, start the person cutout and the transcript in the background right away, so effects and captions are ready when you place them. false = do neither.' },
      paths: { type: 'array', items: { type: 'string' } },
      scenes: { type: 'boolean', description: 'Also detect scene changes in video (slower). Useful for B-roll or pre-edited footage.' },
      decide: { type: 'boolean', description: 'Label each video clip with the decision sheet (default on when a Gemini API key is set; false to skip). Uploads a small 360 px copy of each clip to Google.' },
      decide_pack: { type: 'string', enum: ['general', 'sketch-to-demo'], description: 'Question pack for the sheet. "general" (default): what kind of footage each clip is. "sketch-to-demo": the 14 story steps of a drawing-becomes-an-app reel. Remembered for the project.' },
      decide_wait_s: { type: 'number', description: 'How long the import waits for labels before returning (default 12). Unfinished labels show up in frame_state.' },
      ...why, ...pid,
    } },
  },
  {
    name: 'frame_transcribe',
    description: 'Word-level transcript of an asset, made on this machine, returned as timed lines in source seconds. It usually starts by itself at import, so call this to read it. Engine: Apple on-device speech on macOS 26+ (measured: 8.7 min in about 5 s), else Whisper split into parallel ranges across the CPU cores. Names it mishears are fixed from spellings.json in the Frame data folder. If no engine is installed, or you already have timings, pass words to store them instead. Captions and cut decisions use this.',
    inputSchema: { type: 'object', required: ['asset'], properties: {
      asset: { type: 'string' }, model: { type: 'string', description: 'Forces Whisper with this model ("base.en", "small", "medium"; a non-.en model for other languages). Leave it out to use the fastest engine.' },
      engine: { type: 'string', enum: ['auto', 'apple', 'whisper'], description: 'Default "auto": Apple on-device speech when available, else Whisper.' },
      language: { type: 'string' }, force: { type: 'boolean', description: 'Re-run even if a transcript exists.' },
      words: { type: 'array', description: 'Supply or correct the transcript yourself: [{text,start,end}] in source seconds.', items: { type: 'object', properties: { text: { type: 'string' }, start: { type: 'number' }, end: { type: 'number' } } } },
      ...why, ...pid,
    } },
  },
  {
    name: 'frame_note',
    description: 'Show the user what you are thinking or deciding, live, in the Frame feed. Use it often and keep each note short and concrete ("Take 2 of the hook is cleaner — no stumble on \'calendar\'"). kind: thinking (reasoning in progress), decision (a choice made), plan, question (you need the user), note.',
    inputSchema: { type: 'object', required: ['text'], properties: {
      text: { type: 'string' }, kind: { type: 'string', enum: ['thinking', 'decision', 'plan', 'question', 'note'] },
      agent: { type: 'string', description: 'Optional role label if you are acting as a sub-agent, e.g. "Captions".' }, ...pid,
    } },
  },
  {
    name: 'frame_edit',
    description: `Apply timeline operations, in order, live in front of the user. Each op is {op, ...args, why}. Returns what changed plus the full timeline.

Ops:
• add_clip {asset, track?, start?, in?, out?, + clip props} — start omitted = append to the end of the track. Images take duration.
• keep_ranges {asset, ranges:[{in,out,label?}], track?} — assemble selected source ranges back-to-back (the fastest way to build an A-roll cut).
• trim_clip {id, edge?:"start"|"end", by} — shorten a clip by "by" seconds from that edge. Magnetic: everything after it closes up.
• extend_clip {id, edge?:"start"|"end", by | all:true} — lengthen a clip using the REST OF THE SOURCE FOOTAGE beyond its current in/out (all:true = every second left). Magnetic: later clips slide out of the way. Each clip in the timeline listing shows how much footage is left before/after it. If none is left, nothing changes and it says so.
• update_clip {id, + clip props} — trim (in/out), move (start/track), or change any property. Keys it does not change are rejected, not ignored.
• replace_source {id, asset, in?} — put different footage in a clip's slot (e.g. cut to another camera angle): start, length, track and effects stay the same.
• slip_clip {id, by | in} — show a different moment of the recording in the same slot: start and length stay, in/out move together (by = source seconds, + = later; stops at the ends of the footage). Video and audio clips only.
• split_clip {id, at} — at = timeline seconds.
• delete_clip {id | ids, ripple?} — ripple true closes the gap on all tracks, "track" only on its own track.
• cut_range {from, to, tracks?, ripple?} — remove a span of the timeline (default: every track, gap closed).
• remove_silences {track?, style?, min_silence?, keep?, threshold_db?, dry_run?} — same as the frame_cut_silence tool (prefer that tool). Adaptive: measures each clip's own noise floor, no threshold guessing.
• add_text {text, start, duration, track?, style?}
• add_effects_at_words {stop?, params?, only?, max?, min?, track?, source_track?} — the effects-reel recipe in one op: the person says each effect's name (its cue words, listed by frame_effects) and that effect starts on the word, running until the next cue or a stop word (e.g. stop:["comment"] for a call to action), at most max seconds (default 3). params:{blow_away:{plate:"a2"}} sets per-effect settings. Reports what it placed, what it heard, and which effects were never said.
• add_agent_swarm {track?, source_track?, params?} — draws the agents that made the edit over the video (an agent_swarm effect on V3): each agent's cursor and coloured tag flies to the effect it placed, boxes it and holds it while it plays. Built from the edit history, so give each effect op an agent label. Rebuild it after changing effects.
• name_track {track,name} — label a timeline layer.
• patch_graphic {id,node_id,patch} — change a named live graphic layer (text, color, position, geometry, animation cues). Validated, undoable, immediately previewed; never encodes a video.
• add_effect {effect, start, duration?, params?, track?, source?} — an effect clip (default 1.5 s on V2, reading V1). frame_effects lists the effects and their settings; change settings later with update_clip {id, params:{…}}. Effects marked [needs a cutout] need frame_cutout on the footage under them first.
• add_captions {source_track?, max_words?, max_chars?, style?, track?, replace?} — builds captions from the transcript, following every cut. Or pass phrases:[{text,start,end}] in timeline seconds.
• style_text {track?, style, all?} — restyle every caption on a track in one go (all: true includes non-caption text).
• close_gaps {track} · clear_track {track} · add_marker {t,label} · delete_marker {id} · set_project {name?, aspect?, fps?, magnetic?}

Clip props: start, in, out, track, speed (0.25–4), volume (0–4), muted, fit ("cover"|"contain"), scale, x, y (offset as a fraction of the frame; 0 = centred), opacity, fadeIn, fadeOut (seconds; fades picture and sound), label,
grade {brightness, contrast, saturation} (1 = unchanged; saturation 0 = black & white), key {color:"#00ff00", similarity, blend} (chroma key / green screen; set null to remove).
Effect clips also take params {…} and source ("V1"…), plus start, duration, opacity, fadeIn, fadeOut.
Text style: size (fraction of frame height, default 0.055), color, stroke, strokeWidth, bg (box colour or null), weight, x, y (centre position 0–1), maxWidth, uppercase, font.`,
    inputSchema: { type: 'object', required: ['ops'], properties: {
      ops: { type: 'array', items: { type: 'object', required: ['op'], properties: { op: { type: 'string' }, why: { type: 'string' } }, additionalProperties: true } },
      fast: { type: 'boolean', description: 'Apply the edit batch without per-operation writes, broadcasts, pacing or caption-raster waits; publish one cursor update per role. Preview pixels update live.' },
      summary: { type: 'string', description: 'One line describing this batch, shown as a decision before the ops play out.' },
      preview_at: { type: 'number', description: 'Optional timeline time to show the changed elements and role cursors in the canvas.' },
      agent: { type: 'string', description: 'Optional role label shown on the cursor, e.g. "Cutter", "Captions", "Sound".' }, ...pid,
    } },
  },
  {
    name: 'frame_cut_silence',
    description: 'Cut dead air / silences / long pauses out of the footage on the timeline. ONE call does the whole job — Frame measures each clip\'s own noise floor and speech level, finds the pauses, cuts them with a natural beat of air left around the words, and closes the gaps. Do NOT hand-compute silence ranges or write your own ffmpeg silencedetect script; this is more accurate. Import the clip and add it to the timeline first (frame_edit add_clip). Use style: "natural" (leaves breathing room, pauses ≥0.6 s), "tight" (default, short-form pacing, pauses ≥0.4 s) or "aggressive" (jump-cut, pauses ≥0.25 s). Use dry_run: true to preview what would be cut without changing anything. If words get clipped, rerun with a gentler style or larger keep; if pauses survive, use a tighter style or lower min_silence. Add captions AFTER cutting so they follow the cuts.',
    inputSchema: { type: 'object', properties: {
      style: { type: 'string', enum: ['natural', 'tight', 'aggressive'], description: 'Default "tight".' },
      track: { type: 'string', description: 'Track whose clips are analysed. Default V1.' },
      min_silence: { type: 'number', description: 'Override: shortest pause (seconds) worth cutting.' },
      keep: { type: 'number', description: 'Override: seconds of air left at each cut (split before/after the cut).' },
      threshold_db: { type: 'number', description: 'Override the automatic silence threshold (dBFS, e.g. -40). Leave unset unless the automatic result is wrong.' },
      dry_run: { type: 'boolean', description: 'Report the pauses without cutting.' },
      ...why, ...pid,
    } },
  },
  {
    name: 'frame_pack',
    description: 'Audio packs: soundtracks and sound effects saved inside Frame so they can be reused in any project. action "save" copies files into a named pack ({name, description?, items:[{path, name, kind:"music"|"sfx", desc, source}]}) — do this for every sound or track you use in an edit, so it is kept. "list"/"show" lists packs and their items. "use" imports a pack (or items: [ids]) into the open project as audio assets, ready to place on A1–A3 with frame_edit add_clip. The user sees packs in Frame\'s Audio packs panel and can add items by hand.',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['list', 'show', 'save', 'use'], description: 'Default "list".' },
      name: { type: 'string', description: 'save: pack name, e.g. "8-bit arcade".' }, description: { type: 'string' },
      pack: { type: 'string', description: 'show / use: pack id.' }, items: { type: 'array', description: 'save: [{path, name?, kind?, desc?, source?}]. use: item ids (default all).', items: {} },
      ...why, ...pid,
    } },
  },
  {
    name: 'frame_step',
    description: 'Make work you do OUTSIDE Frame visible. Before running a custom script, ffmpeg command, AI generation or download, call with status "running", a title and the exact code/command. When it finishes call again with the same id and status "done" (plus outputs: file paths, which get imported) or "failed". The user can open the step and read exactly what ran.',
    inputSchema: { type: 'object', required: ['title'], properties: {
      id: { type: 'string', description: 'Returned by the first call; pass it to update the step.' },
      title: { type: 'string' }, tool: { type: 'string', description: 'e.g. "ffmpeg", "python", "Higgsfield", "ElevenLabs".' },
      code: { type: 'string', description: 'The exact command, script or prompt.' },
      status: { type: 'string', enum: ['running', 'done', 'failed'] }, outputs: { type: 'array', items: { type: 'string' } },
      note: { type: 'string', description: 'What this step is for / what happened.' }, ...pid,
    } },
  },
  {
    name: 'frame_camera_move',
    description: 'Turn a STILL image (thumbnail, product shot, screenshot, painting) into a camera-move clip and place it on the timeline. Estimates depth locally (Depth-Anything-V2) and renders a depth-parallax move. Be honest with the user: this is a 2.5D parallax move, not a true 3D world; edges revealed behind foreground objects are stretched, not invented, so keep strength moderate (≤1.3) and prefer subjects with clear foreground/background separation. Moves: push_in (default, slow dolly to the subject), pull_out, orbit (sideways arc with a slight push), parallax (lateral slide), dolly_zoom (vertigo effect). First run downloads the depth model. Import the image with frame_import first.',
    inputSchema: { type: 'object', required: ['asset'], properties: {
      asset: { type: 'string', description: 'Image asset id.' },
      move: { type: 'string', enum: ['push_in', 'pull_out', 'orbit', 'parallax', 'dolly_zoom'] },
      seconds: { type: 'number', description: '1–12, default 4.' }, strength: { type: 'number', description: '0.2–2, default 1.' },
      place: { type: 'boolean', description: 'Add the result to the timeline (default true). false = import to the bin only.' },
      track: { type: 'string' }, start: { type: ['number', 'string'], description: 'Timeline seconds, or omit to append.' }, ...why, ...pid,
    } },
  },
  {
    name: 'frame_cutout',
    description: 'Cut the person out of a video asset, on this machine: a matte for every frame (white = person) plus the face and person box on every frame. Effects that put things behind the person, copy them, blur around them or track them need this. macOS uses Apple Vision person segmentation; other systems use rembg if installed. It runs every frame in parallel chunks (measured: a 30 s 1080×1920 take in about 12 s on "balanced", the default; "accurate" is about 2.5× slower and sharper at the hair), starts by itself at import (frame_import prepare), and is waited for automatically by anything that needs it; shows as a process step with the exact command, and returns measured results: how many frames contain a person and a face. Default range: the part of the footage the timeline uses (±0.5 s), or the whole clip if it is not placed yet.',
    inputSchema: { type: 'object', required: ['asset'], properties: {
      asset: { type: 'string', description: 'Video asset id.' },
      from: { type: 'number', description: 'Source seconds. Default: start of what the timeline uses.' }, to: { type: 'number', description: 'Source seconds. Default: end of what the timeline uses.' },
      quality: { type: 'string', enum: ['accurate', 'balanced', 'fast'], description: 'Default "balanced".' },
      force: { type: 'boolean', description: 'Make it again even if a cutout already covers the range.' }, ...why, ...pid,
    } },
  },
  {
    name: 'frame_effects',
    description: 'List the effects Frame can draw, what each one does, its settings with their ranges, and whether it needs a cutout — plus which assets in the open project already have one, and any effect on the timeline that cannot be drawn yet and why. Read this before adding effects.',
    inputSchema: { type: 'object', properties: { ...pid } },
  },
  {
    name: 'frame_check_speech',
    description: 'Check that no cut lands while someone is still talking. Measures every V1 edit point against the source\'s loudness envelope: speech still sounding across an out point clips the end of a word, speech already sounding before an in point clips its start. Returns each cut-off with its timecode, the word, and how much to extend. fix: true extends every fixable one (≤ 0.6 s) with a ripple, so all tracks stay in sync, then re-checks. Run it after cutting and before every render; frame_render also warns about any that remain.',
    inputSchema: { type: 'object', properties: { fix: { type: 'boolean', description: 'Extend the clipped edges (default false: report only).' }, ...pid } },
  },
  {
    name: 'frame_view',
    description: 'Look with your own eyes. With t/times: returns the composited timeline frame(s), rendered by the same ffmpeg graph as the export — use it to verify framing, keying, grade and captions. With asset + times: returns raw source frames, for choosing takes. Up to 6 frames.',
    inputSchema: { type: 'object', properties: {
      t: { type: 'number' }, times: { type: 'array', items: { type: 'number' } }, asset: { type: 'string', description: 'Look at this source asset instead of the timeline.' }, ...why, ...pid,
    } },
  },
  {
    name: 'frame_state',
    description: 'Re-read the timeline (clips, ids, times, effects) and collect anything the user changed or said in the Frame window. Call it after any pause, before a render, or whenever you are unsure the timeline is what you think it is.',
    inputSchema: { type: 'object', properties: {
      include_transcript: { type: 'boolean' }, include_timeline_words: { type: 'boolean', description: 'List the spoken words as they now fall on the timeline after cuts.' }, track: { type: 'string' }, ...pid,
    } },
  },
  {
    name: 'frame_decide',
    description: `Ask Google's Gemini Decisions model (gemini-decision-1) typed questions about video clips, all clips in parallel, in about a second each. Use it instead of frame_view when you need the same judgment across many clips ("which takes have the speaker looking at the lens?", "which clip shows the result?"). Answers are probabilities: the model's guesses, not measurements. Where it is unsure, look with frame_view. Needs a Gemini API key; uploads a 360 px, 2 fps copy of each clip (or of the from/to range) to Google.
questions: {key: question}. A plain string is a yes/no question. Or {type:"choice", instructions, criteria:{option: description, …}} (2–255 options) or {type:"score", instructions, criteria:["worst level", …, "best level"]}. Keys are lower_snake_case.
It is good at what a clip shows (roles, junk, steadiness). It is weak at exact wording from audio, at finding the moment inside a clip, and at small on-screen detail such as which file is attached: check those yourself.
pack (without questions): re-label clips with a decision-sheet pack, e.g. for footage imported before labels were on.`,
    inputSchema: { type: 'object', properties: {
      assets: { type: 'array', items: { type: 'string' }, description: 'Video asset ids. Default: every video clip in the project.' },
      questions: { type: 'object', description: 'Up to ~50 questions, asked together in one request per clip.', additionalProperties: true },
      from: { type: 'number', description: 'Source seconds: ask about this range only (applies to every clip asked).' }, to: { type: 'number' },
      pack: { type: 'string', enum: ['general', 'sketch-to-demo'], description: 'Re-label with this pack instead of asking questions.' },
      ...why, ...pid,
    } },
  },
  {
    name: 'frame_swarm',
    description: `Build a story cut in seconds with a swarm of agents, then direct it for taste. Needs the decision sheet (a Gemini API key).
action "run" (default): fills a story template on V1, live. Caster lays a rough cut from the decision sheet at once; Scouts ask gemini-decision-1 about every 2 s window of each slot's candidate clips in parallel; Trimmer swaps in the best-rated window as each slot's answers land (a variety rule keeps angles apart). Caster and Trimmer are rules over model answers. The result lists every slot with its candidates and hands you the Director brief.
action "strips": 1-frame-per-second filmstrips of the candidate clips (or of assets), as images. This is how you judge moments.
action "direct": apply your picks as the Director: picks [{slot, asset, start, why}], one replace_source per slot, live, with your reason in the feed.
The swarm knows what a shot shows, not which moment is best: always do the Director pass before showing the cut. Templates: "sketch-to-demo" (13 slots: reaction hook, payoff first, how it was made, result, demo). Or pass slots [{id, role, seconds, about?}] with roles from the decision pack.`,
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['run', 'strips', 'direct'] },
      template: { type: 'string', description: 'run: built-in template name (default "sketch-to-demo").' },
      slots: { type: 'array', description: 'run: a custom template instead: [{id, role, seconds, about?}]; role from the pack ("general" roles: talking_head, screen_recording, hands_demo, b_roll, reaction, graphic).', items: { type: 'object', additionalProperties: true } },
      pack: { type: 'string', enum: ['general', 'sketch-to-demo'], description: 'run with custom slots: which decision pack the roles come from.' },
      replace: { type: 'boolean', description: 'run: clear V1 first if it already has clips.' },
      muted: { type: 'boolean', description: 'run: mute the placed clips (default true; music-driven cuts).' },
      assets: { type: 'array', items: { type: 'string' }, description: 'strips: which clips to show (default: the swarm\'s candidates).' },
      picks: { type: 'array', description: 'direct: [{slot, asset, start (source seconds), why}].', items: { type: 'object', additionalProperties: true } },
      summary: { type: 'string', description: 'direct: one line shown before the picks play out.' },
      ...why, ...pid,
    } },
  },
  {
    name: 'frame_wait',
    description: 'Wait (up to ~45 s per call) for the user to type a message, make a manual edit, or press resume in the Frame window. Use it when you asked a question in the feed or were paused.',
    inputSchema: { type: 'object', properties: { timeout_s: { type: 'number' }, ...pid } },
  },
  {
    name: 'frame_history',
    description: 'Undo or redo the last batch of timeline changes (yours or the user\'s).',
    inputSchema: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['undo', 'redo'] }, ...why, ...pid } },
  },
  {
    name: 'frame_render',
    description: 'Render the timeline to an MP4 with ffmpeg (H.264 + AAC). The user sees progress and can play the result in Frame. Returns the file path and measured duration, size and loudness. quality "draft" is half-resolution and fast; "final" is full resolution. Audio is normalised to −14 LUFS unless loudnorm is false.',
    inputSchema: { type: 'object', properties: {
      quality: { type: 'string', enum: ['draft', 'final'] }, loudnorm: { type: 'boolean' },
      allow_missing_text: { type: 'boolean', description: 'Render even if some captions cannot be drawn from their current text and style. By default the render refuses rather than ship missing or stale text.' },
      allow_missing_effects: { type: 'boolean', description: 'Render even if some effect clips cannot be drawn (e.g. no cutout yet). By default the render refuses and says why.' },
      cache: { type: 'boolean', description: 'Segment-level render cache. Default true for draft: unchanged timeline windows reuse the last encode. Pass false to force a full render.' },
      output_dir: { type: 'string', description: 'Folder for the MP4. Default ~/Movies/Frame (~/Videos/Frame on Windows).' }, ...why, ...pid,
    } },
  },
];
