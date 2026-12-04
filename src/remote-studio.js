import { VERSION } from './util.js';
import { timelineRevision } from './workflows.js';
// FRAME remote studio: an authenticated, single-owner remote MCP server (Streamable HTTP, JSON responses) for
// hosts such as ChatGPT. Every edit goes through the existing Frame daemon — the same engine, timeline and
// ffmpeg graph as the local editor. Started by `frame remote` (src/remote-run.js).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { SKILLS_EXTENSION } from './remote-skills.js';

const URI = 'ui://frame/studio/v3.html', UI_MIME = 'text/html;profile=mcp-app';
const MODERN = '2026-07-28', LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const INFO = { name: 'frame-studio', title: 'FRAME', version: '0.3.0' };
const MEDIA_TTL = 30 * 60, EXPORT_TTL = 60 * 60;   // seconds a signed media / download link stays valid

const str = { type: 'string' }, num = { type: 'number' }, int = (min, max) => ({ type: 'integer', minimum: min, maximum: max });
const pid = { project_id: { type: 'string', description: 'Project ID from frame_create_project or frame_list_projects.' } };
const clipId = { clip_id: { type: 'string', description: 'Clip ID from the timeline (c_…).' } };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
// readOnly: retrieves or previews without changing a project. destructive: removes something from the edit.
function tool(name, title, description, properties, required, { readOnly = false, destructive = false, ui = false, visibility, invoking, invoked } = {}) {
  const _meta = { ...(ui ? { ui: { resourceUri: URI }, 'openai/outputTemplate': URI } : {}), ...(visibility ? { ui: { ...(ui ? { resourceUri: URI } : {}), visibility } } : {}),
    ...(invoking ? { 'openai/toolInvocation/invoking': invoking } : {}), ...(invoked ? { 'openai/toolInvocation/invoked': invoked } : {}) };
  return { name, title, description, inputSchema: schema(properties, required), annotations: { title, readOnlyHint: readOnly, destructiveHint: destructive, idempotentHint: readOnly, openWorldHint: false }, ...(Object.keys(_meta).length ? { _meta } : {}) };
}

const TOOLS = [
  tool('frame_list_footage', 'List my footage', 'List the footage in the owner\'s FRAME library (Frame Inbox uploads): footage_id, label, duration, resolution, processing status and a transcript snippet. Search by words in the name, label or what is said.', { query: { type: 'string', description: 'Words to match in name, label or transcript.' }, video: { type: 'string', description: 'Only footage labelled for this video, e.g. "moneystack".' }, limit: int(1, 50) }, [], { readOnly: true, invoking: 'Reading your footage library', invoked: 'Footage listed' }),
  tool('frame_list_projects', 'List projects', 'List FRAME edit projects in this workspace, newest first, with duration and clip count.', {}, [], { readOnly: true }),
  tool('frame_create_project', 'Create project', 'Create a new, empty editable video project. Returns its project_id. Then import footage and open frame_studio so the user can watch the edit.', { name: { type: 'string', description: 'Project name.' }, aspect: { type: 'string', enum: ['9:16', '16:9', '1:1', '4:5'], description: 'Default 9:16 (vertical short).' } }, ['name'], { invoking: 'Creating the project', invoked: 'Project created' }),
  tool('frame_import_footage', 'Import footage', 'Bring footage from the owner\'s library into a project by footage_id (from frame_list_footage). Returns the new asset IDs, durations and measured silences. Originals are never changed.', { ...pid, footage_ids: { type: 'array', items: str, minItems: 1, maxItems: 12 } }, ['project_id', 'footage_ids'], { invoking: 'Importing footage', invoked: 'Footage imported' }),
  tool('frame_import_skill_media', 'Import skill media', 'Import a music track, still or sample clip that ships with an installed editing skill (frame_read_skill lists its files). Returns the new asset ID; place music on A1 with frame_add_clip.', { ...pid, skill: { type: 'string' }, file: { type: 'string', description: 'Path inside the skill, e.g. assets/soundtrack.m4a.' } }, ['project_id', 'skill', 'file'], { invoking: 'Importing media', invoked: 'Media imported' }),
  tool('frame_add_clip', 'Add clip', 'Place an imported asset on the timeline. source_in/source_out pick the moment of the recording (seconds); start omitted = append to the end of the track. Video goes on V1 (V2 above it = overlay); music and sound on A1–A3.', { ...pid, asset_id: { type: 'string', description: 'Asset ID (a1, a2…).' }, track: { type: 'string', enum: ['V1', 'V2', 'V3', 'A1', 'A2', 'A3'] }, start: num, source_in: num, source_out: num, muted: { type: 'boolean' }, volume: { type: 'number', minimum: 0, maximum: 4 } }, ['project_id', 'asset_id'], { invoking: 'Adding the clip', invoked: 'Clip added' }),
  tool('frame_trim_clip', 'Trim clip', 'Shorten a clip by some seconds from its start or end. Later clips on the timeline close up (magnetic).', { ...pid, ...clipId, seconds: { type: 'number', exclusiveMinimum: 0 }, edge: { type: 'string', enum: ['start', 'end'], description: 'Default end.' } }, ['project_id', 'clip_id', 'seconds'], { invoking: 'Trimming', invoked: 'Trimmed' }),
  tool('frame_extend_clip', 'Extend clip', 'Lengthen a clip using more of its source footage before its start or after its end.', { ...pid, ...clipId, seconds: { type: 'number', exclusiveMinimum: 0 }, edge: { type: 'string', enum: ['start', 'end'] } }, ['project_id', 'clip_id', 'seconds'], { invoking: 'Extending', invoked: 'Extended' }),
  tool('frame_move_clip', 'Move clip', 'Move a clip to a new timeline start time and/or another track.', { ...pid, ...clipId, start: { type: 'number', minimum: 0 }, track: { type: 'string', enum: ['V1', 'V2', 'V3', 'T1', 'T2', 'T3', 'A1', 'A2', 'A3'] } }, ['project_id', 'clip_id'], { invoking: 'Moving', invoked: 'Moved' }),
  tool('frame_slip_clip', 'Slip clip', 'Show a different moment of the same recording in the same slot: the clip keeps its place and length, and its source in/out move together by the given seconds (+ later, − earlier).', { ...pid, ...clipId, seconds: num }, ['project_id', 'clip_id', 'seconds'], { invoking: 'Slipping', invoked: 'Slipped' }),
  tool('frame_split_clip', 'Split clip', 'Split a clip into two at a timeline time (seconds).', { ...pid, ...clipId, at: { type: 'number', minimum: 0 } }, ['project_id', 'clip_id', 'at'], { invoking: 'Splitting', invoked: 'Split' }),
  tool('frame_delete_clip', 'Delete clip', 'Remove a clip from the timeline. close_gap (default true) closes the gap on its track. Can be undone with frame_undo.', { ...pid, ...clipId, close_gap: { type: 'boolean' } }, ['project_id', 'clip_id'], { destructive: true, invoking: 'Removing the clip', invoked: 'Clip removed' }),
  tool('frame_set_clip', 'Adjust clip', 'Change how a clip plays: speed (0.25–4), volume (0–4), muted, fit (cover/contain), scale, x/y offset (fraction of the frame), fade in/out seconds.', { ...pid, ...clipId, speed: { type: 'number', minimum: 0.25, maximum: 4 }, volume: { type: 'number', minimum: 0, maximum: 4 }, muted: { type: 'boolean' }, fit: { type: 'string', enum: ['cover', 'contain'] }, scale: { type: 'number', minimum: 0.1, maximum: 4 }, x: { type: 'number', minimum: -1, maximum: 1 }, y: { type: 'number', minimum: -1, maximum: 1 }, fade_in: { type: 'number', minimum: 0, maximum: 5 }, fade_out: { type: 'number', minimum: 0, maximum: 5 } }, ['project_id', 'clip_id'], { invoking: 'Adjusting', invoked: 'Adjusted' }),
  tool('frame_add_text', 'Add caption', 'Add a caption / title over the video for a time range. Use \\n for a line break. position top/middle/bottom; size is a fraction of frame height (default 0.055). Default style: white text with a black outline.', { ...pid, text: { type: 'string', minLength: 1, maxLength: 200 }, start: { type: 'number', minimum: 0 }, duration: { type: 'number', exclusiveMinimum: 0, maximum: 60 }, position: { type: 'string', enum: ['top', 'middle', 'bottom'] }, y: { type: 'number', minimum: 0.03, maximum: 0.97, description: 'Exact vertical centre (0 = top, 1 = bottom); overrides position.' }, size: { type: 'number', minimum: 0.02, maximum: 0.2 }, track: { type: 'string', enum: ['T1', 'T2', 'T3'] } }, ['project_id', 'text', 'start', 'duration'], { invoking: 'Adding the caption', invoked: 'Caption added' }),
  tool('frame_update_text', 'Edit caption', 'Change a caption\'s words, position or size.', { ...pid, ...clipId, text: { type: 'string', minLength: 1, maxLength: 200 }, position: { type: 'string', enum: ['top', 'middle', 'bottom'] }, y: { type: 'number', minimum: 0.03, maximum: 0.97 }, size: { type: 'number', minimum: 0.02, maximum: 0.2 } }, ['project_id', 'clip_id'], { invoking: 'Editing the caption', invoked: 'Caption updated' }),
  tool('frame_cut_silences', 'Cut silences', 'Cut pauses and dead air out of the clips on V1, measured from each clip\'s own audio; gaps close. style natural / tight (default) / aggressive.', { ...pid, style: { type: 'string', enum: ['natural', 'tight', 'aggressive'] } }, ['project_id'], { invoking: 'Cutting silences', invoked: 'Silences cut' }),
  tool('frame_fit_to_picture', 'End with the picture', 'Trim music, sound and captions that run past the last video/image shot (which would end the export on black), so everything ends with the picture.', pid, ['project_id'], { invoking: 'Fitting to the picture', invoked: 'Fitted' }),
  tool('frame_undo', 'Undo', 'Undo the last batch of timeline changes.', pid, ['project_id'], { invoking: 'Undoing', invoked: 'Undone' }),
  tool('frame_redo', 'Redo', 'Redo the last undone batch of timeline changes.', pid, ['project_id'], { invoking: 'Redoing', invoked: 'Redone' }),
  tool('frame_studio', 'Open FRAME studio', 'Show the live FRAME studio for a project: a playable preview of the current timeline, the clips and captions, and Undo / Render controls. It updates itself as the edit changes; do not repeat its contents.', pid, ['project_id'], { readOnly: true, ui: true, invoking: 'Opening FRAME', invoked: 'FRAME studio' }),
  tool('frame_project_state', 'Read project', 'Read the timeline: assets, clips with IDs, tracks, timeline start, source in/out, and caption text.', pid, ['project_id'], { readOnly: true }),
  tool('frame_preview', 'Look at frames', 'See the actual composited frame(s) of the timeline at given times — the same pixels the export will have. Use it to check framing and captions.', { ...pid, time: { type: 'number', minimum: 0 }, times: { type: 'array', items: { type: 'number', minimum: 0 }, maxItems: 4 } }, ['project_id'], { readOnly: true, invoking: 'Drawing the frame', invoked: 'Frame ready' }),
  tool('frame_preview_video', 'Preview video', 'Open FRAME Studio for live playback of the current timeline from its source previews.', pid, ['project_id'], { readOnly: true, ui: true, invoking: 'Opening live preview', invoked: 'Live preview' }),
  tool('frame_render_start', 'Export MP4', 'Export the timeline to an MP4 (final = full resolution, draft = half). Returns a job_id at once; poll frame_render_status for the download link.', { ...pid, quality: { type: 'string', enum: ['draft', 'final'] } }, ['project_id'], { invoking: 'Starting the export', invoked: 'Export started' }),
  tool('frame_render_status', 'Export status', 'Read an export job\'s status; when completed it includes a temporary download link for the MP4.', { job_id: str }, ['job_id'], { readOnly: true }),
  tool('frame_events', 'Project events', 'Read persisted import and export events after a cursor (FRAME-specific replay; not native MCP events).', { ...pid, cursor: str, limit: int(1, 100) }, ['project_id'], { readOnly: true }),
  tool('frame_list_skills', 'List editing skills', 'List installed FRAME skills, including private planning skills and their versions. Use frame_read_skill to load instructions. Executable editing sequences are listed by frame_list_workflows.', {}, [], { readOnly: true, visibility: ['model', 'app'] }),
  tool('frame_read_skill', 'Read editing skill', 'Read an editing skill\'s instructions (SKILL.md) or a reference file. Pass expected_digest when a studio request specifies the selected version’s digest.', { name: { type: 'string', description: 'Skill name from frame_list_skills.' }, file: { type: 'string', description: 'Default SKILL.md.' }, expected_digest: str }, ['name'], { readOnly: true }),
  tool('frame_import_media', 'Import staged media', 'Import an MP4 that an API client staged through the authenticated /media endpoint (media_id). Not used by chat hosts.', { ...pid, media_id: str }, ['project_id', 'media_id'], { visibility: ['app'] }),
];

TOOLS.push(
 tool('frame_editor_action','Edit in the studio','Manual studio controls. Uses the same engine as chat edits; rejects stale timeline changes.',{...pid,expected_rev:str,request:{type:'object'}},['project_id','expected_rev','request'],{visibility:['app'],destructive:true}),
 tool('frame_list_workflows','List personal editing skills','List persistent slash commands, versions and steps. /cut_deadspace assembles imported footage and removes measured pauses. Saved preferences are private to this owner.',{},[],{readOnly:true}),
 tool('frame_save_workflow','Save editing skill','Save an explicitly requested reusable sequence as a versioned private skill. Data steps: assemble, cut_deadspace (style natural/tight/aggressive, optional keep/min_silence/threshold_db), caption_style or picture_style (style, target all/selected), effect (effect,params,duration), click_on_cuts (sound mouse_click or saved {pack,item}, volume 0–2, source_track V1, track A3). Clicks are optional; never apply automatically. List first; expected_version is 0 for new skills. Never save corrections without user intent.',{workflow:{type:'object'},expected_version:{type:'integer',minimum:0}},['workflow','expected_version'],{}),
 tool('frame_run_workflow','Run editing skill','Run a saved slash command through the shared engine in one undoable batch. Read the current project and pass its rev to protect manual changes. Recognize /cut_deadspace and other saved command names in chat; no shell code or invented edits.',{...pid,name:str,expected_rev:str,selected:str},['project_id','name','expected_rev'],{})
);

const INSTRUCTIONS = `FRAME is a real video editor running on the owner's own computer. You edit their actual footage on a real timeline, and every result (preview frames, preview video, MP4) is measured, not imagined.
Workflow: frame_list_skills → frame_read_skill (follow the owner's house style) → frame_list_footage → frame_create_project → frame_import_footage → open frame_studio once so the owner watches the edit live → build the cut (frame_add_clip, frame_trim_clip, frame_add_text, …) → check with frame_preview → apply the owner's revisions on the SAME project → frame_render_start (final) and give the download link from frame_render_status.
For a slash command such as /cut_deadspace, call frame_list_workflows, read frame_project_state, and frame_run_workflow with the current rev. Saved skills persist across chats. Use frame_save_workflow when the owner asks to remember a repeatable sequence or style. Always pass the explicit project_id. Footage is referred to by footage_id and asset IDs, never file paths. Every edit can be undone (frame_undo). Do not claim a render succeeded until frame_render_status says completed.
For a planning draft, read the requested skill (with expected_digest when supplied), read the named project's state and inspect visual evidence with frame_preview. Present the draft in chat for review. A draft request authorizes inspection only. Place approved captions with the existing caption tools when the owner asks. Keep video-specific feedback scoped to that project unless the owner explicitly asks to save a reusable preference.`;

const ok = (text, structuredContent, _meta) => ({ content: [{ type: 'text', text }], ...(structuredContent ? { structuredContent } : {}), ...(_meta ? { _meta } : {}) });
const bad = (message) => ({ content: [{ type: 'text', text: message }], isError: true });
const assert = (cond, message) => { if (!cond) throw new Error(message); };
const safeId = (v, re) => typeof v === 'string' && re.test(v);
const projectId = (v) => safeId(v, /^p_[a-z0-9]+$/);
const uuid = (v) => safeId(v, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const atomic = (file, value) => { const temp = `${file}.${randomUUID()}.tmp`; try { fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 }); fs.renameSync(temp, file); } finally { fs.rmSync(temp, { force: true }); } };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const textOf = (r) => (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const checked = (r) => { if (!r || r.isError) throw new Error((textOf(r || {}) || 'FRAME operation failed').replace(/^Error: /, '').split('\n')[0]); return r; };
const TEXT_Y = { top: 0.16, middle: 0.5, bottom: 0.72 };
const clipEnd = (c) => c.start + (c.kind === 'text' || c.kind === 'image' || c.kind === 'effect' ? (c.duration ?? (c.out - c.in)) : (c.out - c.in) / (c.speed || 1));

function validate(def, a) {
  assert(a && typeof a === 'object' && !Array.isArray(a), 'Arguments must be an object');
  const props = def.inputSchema.properties;
  for (const k of Object.keys(a)) assert(Object.hasOwn(props, k), `Unexpected argument "${k}"`);
  for (const k of def.inputSchema.required) assert(a[k] !== undefined, `Missing ${k}`);
  for (const [k, v] of Object.entries(a)) {
    const s = props[k];
    if (s.type === 'string') assert(typeof v === 'string' && v.length <= (s.maxLength ?? 400) && v.length >= (s.minLength ?? 0), `Invalid ${k}`);
    else if (s.type === 'integer') assert(Number.isSafeInteger(v), `Invalid ${k}`);
    else if (s.type === 'number') assert(typeof v === 'number' && Number.isFinite(v), `Invalid ${k}`);
    else if (s.type === 'boolean') assert(typeof v === 'boolean', `Invalid ${k}`);
    else if (s.type === 'array') { assert(Array.isArray(v) && v.length >= (s.minItems ?? 0) && v.length <= (s.maxItems ?? 100), `Invalid ${k}`); for (const x of v) assert(s.items.type === 'string' ? typeof x === 'string' && x.length <= 100 : typeof x === 'number' && Number.isFinite(x) && x >= (s.items.minimum ?? -Infinity), `Invalid ${k}`); }
    if (s.enum) assert(s.enum.includes(v), `Invalid ${k}: use one of ${s.enum.join(', ')}`);
    if (s.minimum !== undefined) assert(v >= s.minimum, `${k} must be at least ${s.minimum}`);
    if (s.maximum !== undefined) assert(v <= s.maximum, `${k} must be at most ${s.maximum}`);
    if (s.exclusiveMinimum !== undefined) assert(v > s.exclusiveMinimum, `${k} must be more than ${s.exclusiveMinimum}`);
  }
}

export function createRemoteStudio({ root, publicUrl, auth, token, callEngine, readProject, projectsDir, appHtml, resizeImage, inbox, skills, origins = [], log = () => {} }) {
  assert(path.isAbsolute(root), 'An absolute isolated workspace path is required');
  assert(/^https?:\/\/[^/]+$/.test(publicUrl || ''), 'publicUrl must be an origin such as https://frame.example.com');
  assert(auth || (typeof token === 'string' && token.length >= 32), 'OAuth or a random token of at least 32 characters is required');
  const dirs = Object.fromEntries(['media', 'jobs', 'exports', 'previews'].map((x) => [x, path.join(root, x)]));
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const keyFile = path.join(root, 'media.key');
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const mediaKey = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
  const jobFile = (id) => path.join(dirs.jobs, id + '.json');

  // Signed, expiring links let the sandboxed widget's <video> and the user's browser fetch media without a bearer header.
  const mac = (p, exp) => createHmac('sha256', mediaKey).update(`${p}\n${exp}`).digest('base64url');
  const signed = (p, ttl = MEDIA_TTL) => { const exp = Math.floor(Date.now() / 1000) + ttl; return `${publicUrl}${p}?exp=${exp}&sig=${mac(p, exp)}`; };
  const signatureOk = (url) => { const exp = Number(url.searchParams.get('exp')), sig = url.searchParams.get('sig') || ''; if (!Number.isSafeInteger(exp) || exp < Date.now() / 1000) return false; const want = Buffer.from(mac(url.pathname, exp)), got = Buffer.from(sig); return want.length === got.length && timingSafeEqual(want, got); };

  const getProject = (id) => { assert(projectId(id), 'Invalid project_id'); let p; try { p = readProject(id); } catch { p = null; } assert(p && p.id === id, 'Project not found'); return p; };
  const duration = (p) => Math.max(0, ...p.clips.map(clipEnd));
  // The engine's p.version also counts feed updates; previews follow the timeline's actual content instead.
  const rev = timelineRevision;
  const assetCache = (p) => path.join(projectsDir, p.id, 'cache');
  const proxyFile = (p, a) => path.join(assetCache(p), `${a.id}.proxy.mp4`);
  const hasProxy = (p, a) => !!a.proxy && fs.existsSync(proxyFile(p, a));
  const snapshot = (p) => ({
    project_id: p.id, name: p.name, width: p.width, height: p.height, fps: p.fps, version: p.version, rev: rev(p), duration: Math.round(duration(p) * 1000) / 1000,
    assets: Object.values(p.assets || {}).map((a) => ({ id: a.id, name: a.name, kind: a.kind, duration: a.duration })),
    clips: (p.clips || []).map((c) => ({ id: c.id, kind: c.kind, track: c.track, start: c.start, end: Math.round(clipEnd(c) * 1000) / 1000, asset: c.asset, in: c.in, out: c.out, speed: c.speed || 1, muted: !!c.muted, volume: c.volume ?? 1, text: c.text?.content, label: c.label })),
  });
  // Picture = video/image clips on V tracks. Audio or captions running past it end the export on black.
  const pictureEnd = (p) => Math.max(0, ...p.clips.filter((c) => /^V/.test(c.track) && ['video', 'image'].includes(c.kind)).map(clipEnd));
  const overhang = (p) => { const e = pictureEnd(p); return e ? p.clips.filter((c) => !(/^V/.test(c.track) && ['video', 'image'].includes(c.kind)) && clipEnd(c) > e + 0.04) : []; };
  function studioMeta(p) {
    const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>o[k]!==undefined).map(k=>[k,o[k]]));
    const redact=t=>String(t||'').replace(/(?:\/Users\/|\/home\/|\/tmp\/|\/var\/)[^\s"']+/g,'[local file]');
    const editor={...pick(p,['id','name','width','height','fps','version','tracks','trackLabels','magnetic','magneticTracks','clips','markers','paused','status','revisions','workflowRuns']),duration:duration(p),
      assets:Object.fromEntries(Object.values(p.assets||{}).map(a=>[a.id,pick(a,['id','name','kind','duration','width','height','fps','hasAudio','thumbs','hasEnv','cutout','busy','cutting','transcribing'])])),
      feed:(p.feed||[]).slice(-100).map(f=>({...pick(f,['id','ts','actor','agent','kind','op','revisionId','clipIds','t','renderId','done']),text:redact(f.text),why:redact(f.why)})),
      steps:[],promptJobs:[],renders:(p.renders||[]).map(r=>pick(r,['id','status','quality','duration','width','height','bytes','progress','loudness'])),pending:0};
    const files={};for(const a of Object.values(p.assets||{}))for(const kind of ['media','thumbs','env','matte','track']){
      const rendition = kind === 'media' ? (hasProxy(p, a) ? 'proxy' : 'original') : kind;
      files[`/${kind}/${p.id}/${a.id}`]=signed(`/media/file/${p.id}/${rendition}/${a.id}`);
    }
    const jobs={};for(const name of fs.readdirSync(dirs.jobs)){try{const j=read(path.join(dirs.jobs,name));if(j.project_id===p.id&&j.status==='completed'){const r=p.renders.find(r=>r.file&&path.basename(r.file)===j.filename);if(r){jobs[r.id]=j.id;files[`/render/${p.id}/${r.id}`]=signed(`/exports/${j.id}`);}}}catch{}}
    return {studio:snapshot(p),editor,projects:listProjects().map(x=>({id:x.project_id,name:x.name})),media:{state:signed(`/media/state/${p.id}`),preview:duration(p)?signed(`/media/preview/${p.id}/${rev(p)}.mp4`):null,files},exportJobs:jobs,publicUrl};
  }
  function projectResult(p, said) {
    const s = snapshot(p);
    const summary = { project_id: p.id, name: p.name, version: p.version, rev: s.rev, duration: s.duration, size: `${p.width}x${p.height}`,
      assets: s.assets.slice(0, 60).map(({ id, name, kind, duration: d }) => ({ id, name, kind, duration: d })),
      clips: s.clips.slice(0, 120).map(({ id, kind, track, start, end, asset, in: source_in, out: source_out, text }) => ({ id, kind, track, start, end, ...(asset ? { asset, source_in, source_out } : {}), ...(text ? { text } : {}) })),
      truncated: s.assets.length > 60 || s.clips.length > 120 };
    const over = overhang(p), pe = pictureEnd(p);
    if (over.length) summary.warnings = [`${over.length} clip(s) (${over.map((c) => `${c.track} ${c.kind}`).join(', ')}) run ${Math.round((s.duration - pe) * 100) / 100}s past the last picture at ${Math.round(pe * 100) / 100}s: the export would end on black. Fix with frame_fit_to_picture or trim them.`];
    return ok(`${said ? said + '\n' : ''}FRAME project ${p.id} "${p.name}" v${p.version}: ${s.duration}s, ${s.clips.length} clips.${over.length ? `\n⚠ ${summary.warnings[0]}` : ''} ${JSON.stringify(summary)}`, summary, studioMeta(p));
  }
  async function edit(p, ops, say) {
    const r = checked(await callEngine('frame_edit', { project_id: p.id, ops, fast: true, agent: 'ChatGPT' }));
    const failed = textOf(r).split('\n').find((l) => /^\s*\d+\. ✗/.test(l));
    assert(!failed, failed?.replace(/^\s*\d+\. ✗\s*/, '').trim());
    return projectResult(getProject(p.id), say);
  }
  const clip = (p, id, kinds) => { const c = p.clips.find((x) => x.id === id); assert(c, `No clip ${id} in this project`); if (kinds) assert(kinds.includes(c.kind), `Clip ${id} is ${c.kind}; this needs ${kinds.join(' or ')}`); return c; };

  // ── preview video cache: one file per project version, rendered on demand, deduplicated
  const renderingPreview = new Map();
  async function previewFile(p, wanted) {
    const file = path.join(dirs.previews, p.id, `${wanted}.mp4`);
    if (fs.existsSync(file)) return file;
    assert(wanted === rev(p), 'That preview is out of date; ask for a new one');
    assert(duration(p) > 0, 'The timeline is empty');
    const key = `${p.id}:${wanted}`;
    if (!renderingPreview.has(key)) renderingPreview.set(key, (async () => {
      try { checked(await callEngine('frame_preview_video', { project_id: p.id, file, max_height: 640 })); }
      finally { renderingPreview.delete(key); }
      // keep only the newest few previews per project
      const d = path.dirname(file), all = fs.readdirSync(d).filter((f) => /^[0-9a-f]{16}\.mp4$/.test(f)).map((f) => [f, fs.statSync(path.join(d, f)).mtimeMs]).sort((a, b) => b[1] - a[1]);
      for (const [f] of all.slice(4)) fs.rmSync(path.join(d, f), { force: true });
    })());
    await renderingPreview.get(key);
    assert(fs.existsSync(file), 'Preview render produced no file');
    return file;
  }

  // Restart recovery is explicit; never silently replay a possibly completed render.
  for (const name of fs.readdirSync(dirs.jobs)) { if (!/^[0-9a-f-]+\.json$/.test(name)) continue; const file = path.join(dirs.jobs, name), j = read(file); if (['queued', 'working'].includes(j.status)) atomic(file, { ...j, status: 'interrupted' }); }
  let renderQueue = Promise.resolve();
  const getJob = (id) => { assert(uuid(id), 'Invalid job_id'); assert(fs.existsSync(jobFile(id)), 'Job not found'); return read(jobFile(id)); };
  const listProjects = () => {
    if (!projectsDir || !fs.existsSync(projectsDir)) return [];
    return fs.readdirSync(projectsDir).filter((d) => projectId(d)).map((d) => { try { return readProject(d); } catch { return null; } }).filter(Boolean)
      .map((p) => ({ project_id: p.id, name: p.name, version: p.version, duration: Math.round(duration(p) * 100) / 100, clips: p.clips.length, updated: p.updatedAt ? new Date(p.updatedAt).toISOString() : undefined }))
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  };

  async function toolCall(name, a) {
    try {
      const def = TOOLS.find((t) => t.name === name);
      assert(def, `Unknown tool ${name}`);
      validate(def, a);
      const p = a.project_id !== undefined ? getProject(a.project_id) : null;
      switch (name) {
        case 'frame_editor_action': {
          const r=checked(await callEngine('frame_editor',{project_id:p.id,expected_rev:a.expected_rev,request:a.request}));
          if(a.request.action==='workflow_save')skills?.reload();
          const data=JSON.parse(r.content.find(c=>c.type==='text').text);return {...projectResult(getProject(p.id),'Studio updated.'),structuredContent:data};
        }
        case 'frame_list_workflows':case 'frame_save_workflow':case 'frame_run_workflow': {
          const action={frame_list_workflows:'list',frame_save_workflow:'save',frame_run_workflow:'run'}[name];
          const r=checked(await callEngine('frame_workflow',{...a,action}));const data=JSON.parse(r.content.find(c=>c.type==='text').text);if(action==='save')skills?.reload();
          return p?{...projectResult(getProject(p.id),'Editing skill applied.'),structuredContent:data}:ok(JSON.stringify(data),data);
        }
        case 'frame_list_footage': {
          assert(inbox?.available(), 'The footage library (Frame Inbox) is not installed on this computer');
          const r = inbox.list(a);
          return ok(`${r.matched} of ${r.total} footage items match. ${JSON.stringify(r.footage)}`, r);
        }
        case 'frame_list_projects': { const list = listProjects(); return ok(list.length ? JSON.stringify(list) : 'No projects yet.', { projects: list }); }
        case 'frame_create_project': {
          assert(a.name.trim() && a.name.length <= 100, 'Invalid name');
          const r = checked(await callEngine('frame_start', { name: a.name, aspect: a.aspect || '9:16' }));
          const id = textOf(r).match(/\((p_[a-z0-9]+)\)/)?.[1]; assert(id, 'Engine returned no project ID');
          return projectResult(getProject(id), 'Created. Open frame_studio so the owner can watch.');
        }
        case 'frame_import_footage': {
          assert(inbox?.available(), 'The footage library (Frame Inbox) is not installed on this computer');
          const picked = [...new Set(a.footage_ids)].map((id) => inbox.resolve(id));
          const before = new Set(Object.keys(p.assets || {}));
          const r = checked(await callEngine('frame_import', { project_id: p.id, paths: picked.map((f) => f._file), prepare: false, decide: false }));
          const fresh = getProject(p.id), assets = Object.values(fresh.assets || {});
          const mapped = picked.map((f) => { const asset = assets.find((x) => x.path === f._file); return { footage_id: f.footage_id, name: f.name, label: f.label, asset_id: asset?.id ?? null, new: asset ? !before.has(asset.id) : false, duration: asset?.duration ?? null }; });
          const failed = mapped.filter((m) => !m.asset_id);
          assert(!failed.length, `Import failed for ${failed.map((m) => m.name).join(', ')}: ${textOf(r).split('\n').find((l) => l.includes('✗')) || 'no asset registered'}`);
          const silences = textOf(r).split('\n').filter((l) => /silence/i.test(l)).slice(0, 12).join('\n');
          return { ...projectResult(fresh, `Imported ${mapped.length}: ${mapped.map((m) => `${m.asset_id} = ${m.name}${m.label ? ` (${m.label})` : ''}, ${m.duration}s`).join('; ')}${silences ? `\n${silences}` : ''}`), structuredContent: { ...projectResult(fresh).structuredContent, imported: mapped } };
        }
        case 'frame_import_skill_media': {
          assert(skills, 'No editing skills are installed');
          const file = skills.mediaFile(a.skill, a.file);
          const r = checked(await callEngine('frame_import', { project_id: p.id, paths: [file], prepare: false, decide: false }));
          const fresh = getProject(p.id), asset = Object.values(fresh.assets || {}).find((x) => x.path === file);
          assert(asset, `Import failed: ${textOf(r).split('\n').find((l) => l.includes('✗')) || 'no asset registered'}`);
          return { ...projectResult(fresh, `Imported ${a.file} from skill ${a.skill} as ${asset.id} (${asset.kind}, ${asset.duration}s).`), structuredContent: { ...projectResult(fresh).structuredContent, imported: [{ asset_id: asset.id, kind: asset.kind, duration: asset.duration }] } };
        }
        case 'frame_import_media': {
          assert(uuid(a.media_id), 'Invalid media handle');
          const file = path.join(dirs.media, a.media_id + '.mp4'); assert(fs.existsSync(file), 'Media not staged');
          checked(await callEngine('frame_import', { project_id: p.id, paths: [file], prepare: false, decide: false }));
          const fresh = getProject(p.id); assert(Object.values(fresh.assets || {}).some((x) => x.path === file), 'Import did not register the staged media');
          return projectResult(fresh);
        }
        case 'frame_add_clip': {
          const asset = p.assets?.[a.asset_id]; assert(safeId(a.asset_id, /^a[0-9]+$/) && asset, `Unknown asset ${a.asset_id}`);
          const track = a.track || (asset.kind === 'audio' ? 'A1' : 'V1');
          assert(asset.kind === 'audio' ? /^A/.test(track) : /^V/.test(track), `${asset.kind} goes on ${asset.kind === 'audio' ? 'A1–A3' : 'V1–V3'}`);
          if (a.source_in !== undefined || a.source_out !== undefined) assert((a.source_in ?? 0) < (a.source_out ?? asset.duration), 'source_in must be before source_out');
          return edit(p, [{ op: 'add_clip', asset: a.asset_id, track, ...(a.start !== undefined ? { start: a.start } : {}), ...(a.source_in !== undefined ? { in: a.source_in } : {}), ...(a.source_out !== undefined ? { out: a.source_out } : {}), ...(a.muted !== undefined ? { muted: a.muted } : {}), ...(a.volume !== undefined ? { volume: a.volume } : {}) }], `Added ${a.asset_id} on ${track}.`);
        }
        case 'frame_trim_clip': { const c = clip(p, a.clip_id); return edit(p, [{ op: 'trim_clip', id: c.id, edge: a.edge || 'end', by: a.seconds }], `Trimmed ${a.seconds}s from the ${a.edge || 'end'} of ${c.id}.`); }
        case 'frame_extend_clip': { const c = clip(p, a.clip_id, ['video', 'audio']); return edit(p, [{ op: 'extend_clip', id: c.id, edge: a.edge || 'end', by: a.seconds }], `Extended ${c.id}.`); }
        case 'frame_move_clip': { const c = clip(p, a.clip_id); assert(a.start !== undefined || a.track, 'Give start and/or track'); return edit(p, [{ op: 'update_clip', id: c.id, ...(a.start !== undefined ? { start: a.start } : {}), ...(a.track ? { track: a.track } : {}) }], `Moved ${c.id}.`); }
        case 'frame_slip_clip': { const c = clip(p, a.clip_id, ['video', 'audio']); return edit(p, [{ op: 'slip_clip', id: c.id, by: a.seconds }], `Slipped ${c.id}.`); }
        case 'frame_split_clip': { const c = clip(p, a.clip_id); assert(a.at > c.start && a.at < clipEnd(c), `at must be inside the clip (${c.start}–${Math.round(clipEnd(c) * 100) / 100}s)`); return edit(p, [{ op: 'split_clip', id: c.id, at: a.at }], `Split ${c.id} at ${a.at}s.`); }
        case 'frame_delete_clip': { const c = clip(p, a.clip_id); return edit(p, [{ op: 'delete_clip', id: c.id, ...(a.close_gap === false ? {} : { ripple: 'track' }) }], `Removed ${c.id}.`); }
        case 'frame_set_clip': {
          const c = clip(p, a.clip_id, ['video', 'audio', 'image']);
          const map = { speed: 'speed', volume: 'volume', muted: 'muted', fit: 'fit', scale: 'scale', x: 'x', y: 'y', fade_in: 'fadeIn', fade_out: 'fadeOut' };
          const props = Object.fromEntries(Object.entries(map).filter(([k]) => a[k] !== undefined).map(([k, v]) => [v, a[k]]));
          assert(Object.keys(props).length, 'Nothing to change');
          return edit(p, [{ op: 'update_clip', id: c.id, ...props }], `Adjusted ${c.id}.`);
        }
        case 'frame_add_text': {
          const style = { ...(a.position ? { y: TEXT_Y[a.position] } : {}), ...(a.y !== undefined ? { y: a.y } : {}), ...(a.size ? { size: a.size } : {}) };
          return edit(p, [{ op: 'add_text', text: a.text, start: a.start, duration: a.duration, ...(a.track ? { track: a.track } : {}), ...(Object.keys(style).length ? { style } : {}) }], 'Caption added.');
        }
        case 'frame_update_text': {
          const c = clip(p, a.clip_id, ['text']);
          const style = { ...(a.position ? { y: TEXT_Y[a.position] } : {}), ...(a.y !== undefined ? { y: a.y } : {}), ...(a.size ? { size: a.size } : {}) };
          assert(a.text !== undefined || Object.keys(style).length, 'Nothing to change');
          return edit(p, [{ op: 'update_clip', id: c.id, ...(a.text !== undefined ? { text: a.text } : {}), ...(Object.keys(style).length ? { style } : {}) }], 'Caption updated.');
        }
        case 'frame_cut_silences': { assert(p.clips.some((c) => c.track === 'V1' && c.kind === 'video'), 'Put footage on V1 first'); const r = checked(await callEngine('frame_cut_silence', { project_id: p.id, style: a.style || 'tight' })); return projectResult(getProject(p.id), textOf(r).split('\n').slice(0, 3).join('\n')); }
        case 'frame_fit_to_picture': {
          const e = pictureEnd(p), over = overhang(p);
          assert(e > 0, 'There is no picture on V1–V3 yet');
          if (!over.length) return projectResult(p, 'Everything already ends with the picture.');
          return edit(p, over.map((c) => (c.start >= e - 0.03 ? { op: 'delete_clip', id: c.id } : { op: 'update_clip', id: c.id, ...(c.kind === 'text' ? { duration: Math.round((e - c.start) * 1000) / 1000 } : { out: Math.round((c.in + (e - c.start) * (c.speed || 1)) * 1000) / 1000 }) })), `Trimmed ${over.length} clip(s) to end with the picture at ${Math.round(e * 100) / 100}s.`);
        }
        case 'frame_undo': case 'frame_redo': { const r = checked(await callEngine('frame_history', { project_id: p.id, action: name === 'frame_undo' ? 'undo' : 'redo' })); return projectResult(getProject(p.id), textOf(r).split('\n')[0]); }
        case 'frame_studio': return projectResult(p, 'The FRAME studio is shown to the owner.');
        case 'frame_project_state': return projectResult(p);
        case 'frame_preview': {
          const D = duration(p); assert(D > 0, 'The timeline is empty');
          const times = (a.times?.length ? a.times : [a.time ?? 0]).map((t) => Math.min(t, Math.max(0, D - 0.05)));
          const r = checked(await callEngine('frame_view', { project_id: p.id, ...(times.length === 1 ? { t: times[0] } : { times }) }));
          const images = r.content.filter((c) => c.type === 'image');
          assert(images.length, 'No real preview image returned');
          const thumbs = []; for (const im of images) thumbs.push({ type: 'image', mimeType: 'image/jpeg', data: await resizeImage(im.data, 512) });
          return { content: [{ type: 'text', text: `Composited frame${times.length > 1 ? 's' : ''} at ${times.join(', ')}s of v${p.version}.` }, ...thumbs], _meta: { preview: images.map((im) => ({ mimeType: im.mimeType, data: im.data })) } };
        }
        case 'frame_preview_video': {
          assert(duration(p) > 0, 'The timeline is empty — nothing to preview.');
          for (const id of new Set(p.clips.map((c) => c.asset).filter(Boolean))) {
            const a = p.assets[id];
            assert(a && ((a.path && fs.existsSync(a.path)) || hasProxy(p, a)), `Preview source ${id} is unavailable`);
          }
          return projectResult(p, 'Use Play in FRAME Studio to preview the current edit.');
        }
        case 'frame_render_start': {
          assert(p.clips.length, 'The timeline is empty');
          const id = randomUUID(), job = { id, project_id: p.id, version: p.version, rev: rev(p), status: 'queued', quality: a.quality || 'final', created_at: Date.now() };
          const dir = path.join(dirs.exports, id); fs.mkdirSync(dir, { mode: 0o700 }); atomic(jobFile(id), job);
          const run = async () => {
            try {
              atomic(jobFile(id), { ...job, status: 'working', started_at: Date.now() });
              const r = checked(await callEngine('frame_render', { project_id: p.id, quality: job.quality, output_dir: dir }));
              const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mp4'));
              assert(files.length === 1 && fs.statSync(path.join(dir, files[0])).size > 0 && /Rendered:/.test(textOf(r)), 'No verified render file');
              const measured = textOf(r).match(/Measured: ([^\n]+)/)?.[1];
              atomic(jobFile(id), { ...job, status: 'completed', filename: files[0], bytes: fs.statSync(path.join(dir, files[0])).size, measured, completed_at: Date.now() });
            } catch (e) { atomic(jobFile(id), { ...job, status: 'failed', error: String(e.message || 'Render failed').slice(0, 300) }); }
          };
          renderQueue = renderQueue.then(run, run);
          const warn = overhang(p).length ? ' ⚠ Audio or captions run past the last picture, so the MP4 will end on black; frame_fit_to_picture fixes that.' : '';
          return ok(`Export queued (${job.quality}). Poll frame_render_status with job_id ${id}.${warn}`, { job_id: id, status: 'queued', quality: job.quality, ...(warn ? { warning: warn.trim() } : {}) });
        }
        case 'frame_render_status': {
          const j = getJob(a.job_id);
          const s = { job_id: j.id, project_id: j.project_id, status: j.status, quality: j.quality, version: j.version, ...(j.measured ? { measured: j.measured } : {}), ...(j.bytes ? { bytes: j.bytes } : {}), ...(j.error ? { error: j.error } : {}),
            ...(j.status === 'completed' ? { download_url: signed(`/exports/${j.id}`, EXPORT_TTL), expires_in_s: EXPORT_TTL } : {}) };
          return ok(`Export ${j.status}${j.measured ? ` — ${j.measured}` : ''}${s.download_url ? `\nDownload (temporary link, 1 h): ${s.download_url}` : ''}${j.error ? `\n${j.error}` : ''}`, s);
        }
        case 'frame_events': { const r = checked(await callEngine('frame_events', { project_id: p.id, ...(a.cursor === undefined ? {} : { cursor: a.cursor }), ...(a.limit === undefined ? {} : { limit: a.limit }) })); const data = JSON.parse(textOf(r)); return ok(`Project event page: ${data.events.length} events.`, data); }
        case 'frame_list_skills': { const list = skills ? skills.summary() : []; return ok(list.length ? JSON.stringify(list) : 'No editing skills are installed.', { skills: list }); }
        case 'frame_read_skill': {
          assert(skills, 'No editing skills are installed');
          const { text, ...info } = skills.readByName(a.name, a.file || 'SKILL.md', a.expected_digest);
          return ok(text, info);
        }
      }
      throw new Error(`Unhandled tool ${name}`);
    } catch (e) { return bad(e.message); }
  }

  const caps = { tools: {}, resources: {}, prompts: {}, extensions: { 'io.modelcontextprotocol/ui': {}, ...(skills ? { [SKILLS_EXTENSION]: {} } : {}) } };
  const widgetMeta = { ui: { csp: { connectDomains: [publicUrl], resourceDomains: [publicUrl] }, domain: publicUrl, prefersBorder: true },
    'openai/widgetCSP': { connect_domains: [publicUrl], resource_domains: [publicUrl] }, 'openai/widgetDomain': publicUrl, 'openai/widgetPrefersBorder': true,
    'openai/widgetDescription': 'The live FRAME studio: a playable preview of the current edit, the timeline and export controls.' };
  const resources = () => [{ uri: URI, name: 'FRAME studio', mimeType: UI_MIME, _meta: widgetMeta }, ...(skills ? skills.resources() : [])];
  async function rpc(m) {
    const a = m.params || {};
    switch (m.method) {
      case 'initialize': return { protocolVersion: LEGACY.includes(a.protocolVersion) ? a.protocolVersion : LEGACY[0], capabilities: caps, serverInfo: INFO, instructions: INSTRUCTIONS };
      case 'server/discover': return { supportedVersions: [MODERN, ...LEGACY], capabilities: caps, _meta: { 'io.modelcontextprotocol/serverInfo': INFO }, instructions: INSTRUCTIONS, ttlMs: 0, cacheScope: 'private' };
      case 'ping': return {};
      case 'tools/list': return { tools: TOOLS, ttlMs: 0, cacheScope: 'private' };
      case 'tools/call': return toolCall(a.name, a.arguments || {});
      case 'resources/list': return { resources: resources(), ttlMs: 0, cacheScope: 'private' };
      case 'resources/templates/list': return { resourceTemplates: [] };
      case 'resources/read': {
        if (a.uri === URI) return { contents: [{ uri: URI, mimeType: UI_MIME, text: appHtml, _meta: widgetMeta }], ttlMs: 0, cacheScope: 'private' };
        const s = skills?.read(a.uri); if (s) return { contents: [s], ttlMs: 0, cacheScope: 'private' };
        break;
      }
      case 'skills/list': if (skills) return skills.list(); break;
      case 'skills/get': if (skills) return skills.get(a.uri); break;
      case 'prompts/list': return { prompts: [{ name: 'frame_edit_my_footage', title: 'Edit my footage with FRAME', description: 'Plan and build a short-form edit from your FRAME footage library, following your installed editing skill.' }] };
      case 'prompts/get': if (a.name === 'frame_edit_my_footage') return { messages: [{ role: 'user', content: { type: 'text', text: INSTRUCTIONS } }] }; break;
    }
    throw Object.assign(new Error('Method or resource not found'), { rpcCode: -32601 });
  }

  const staticToken = (req) => { if (!token) return false; const supplied = Buffer.from(req.headers.authorization || ''), wanted = Buffer.from('Bearer ' + token); return supplied.length === wanted.length && timingSafeEqual(supplied, wanted); };
  const authenticated = (req) => staticToken(req) || !!auth?.verify(req);
  const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(body)); };
  const body = async (req, max) => { const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('Request too large'), { httpCode: 413 }); chunks.push(c); } return Buffer.concat(chunks); };
  const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition' };
  function sendFile(req, res, file, type, extra = {}) {
    const size = fs.statSync(file).size, range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=300', ...CORS, ...extra };
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])), end = range[1] && range[2] ? Number(range[2]) : size - 1;
      end = Math.min(end, size - 1);
      if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}`, ...CORS }); return res.end(); }
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
    }
    res.writeHead(200, { ...head, 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    let url; try { url = new URL(req.url, publicUrl); } catch { return json(res, 400, { error: 'Bad URL' }); }
    // Request log (method and path only, never query strings or tokens), skipping the widget's frequent media polling.
    if (!url.pathname.startsWith('/media/')) log(`${req.method} ${url.pathname}${req.headers.authorization ? ' (with token)' : ''}`);
    try {
      if (auth && await auth.handle(req, res, url)) return;
      // Media and downloads: a valid signature or a bearer token. Open to any origin (no cookies are used).
      if (url.pathname.startsWith('/media/') || url.pathname.startsWith('/exports/')) {
        if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
        if (req.method === 'POST' && url.pathname === '/media/') return json(res, 404, { error: 'Not found' });
        if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'GET only' }, CORS);
        if (!signatureOk(url) && !authenticated(req)) return json(res, 403, { error: 'This link expired or is invalid. Ask FRAME for a new one.' }, CORS);
        let m;
        if ((m = /^\/media\/file\/(p_[a-z0-9]+)\/(media|original|proxy|thumbs|env|matte|track)\/(a[0-9]+)$/.exec(url.pathname))) {
          const p=getProject(m[1]),a=p.assets[m[3]];assert(a,'Unknown asset');const cache=assetCache(p);
          let file,type;const kind=m[2];
          if(kind==='proxy'||(kind==='media'&&hasProxy(p,a))){file=proxyFile(p,a);type='video/mp4';}
          else if(kind==='media'||kind==='original'){file=a.path;type=a.kind==='image'?({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[path.extname(file).toLowerCase()]||'application/octet-stream'):a.kind==='audio'?'audio/mp4':'video/mp4';}
          else{const suffix={thumbs:'.thumbs.jpg',env:'.env.json',matte:'.matte.mp4',track:'.track.json'}[kind];file=path.join(cache,a.id+suffix);type=kind==='thumbs'?'image/jpeg':kind==='matte'?'video/mp4':'application/json';}
          assert(file&&fs.existsSync(file),'Asset is not prepared yet');return sendFile(req,res,file,type);
        }
        if ((m = /^\/media\/state\/(p_[a-z0-9]+)$/.exec(url.pathname))) {
          return json(res, 200, studioMeta(getProject(m[1])), CORS); // includes a fresh signed state link
        }
        if ((m = /^\/media\/preview\/(p_[a-z0-9]+)\/([0-9a-f]{16})\.mp4$/.exec(url.pathname))) {
          const p = getProject(m[1]); const file = await previewFile(p, m[2]);
          return sendFile(req, res, file, 'video/mp4');
        }
        if ((m = /^\/exports\/([0-9a-f-]{36})$/.exec(url.pathname))) {
          const j = getJob(m[1]); assert(j.status === 'completed', 'Export not complete');
          const safe = (getProject(j.project_id).name || 'frame').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'frame';
          return sendFile(req, res, path.join(dirs.exports, j.id, path.basename(j.filename)), 'video/mp4', { 'Content-Disposition': `attachment; filename="${safe}.mp4"` });
        }
        return json(res, 404, { error: 'Not found' }, CORS);
      }
      if (req.headers.origin && !origins.includes(req.headers.origin)) return json(res, 403, { error: 'Origin not allowed' });
      if(req.method==='GET'&&url.pathname==='/health')return json(res,200,{status:'ok',version:VERSION,release:process.env.FRAME_RELEASE_ID||'development',studio:INFO.version});
      if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('FRAME remote MCP server. Connect an MCP client to /mcp.\n'); }
      if (req.method === 'POST' && url.pathname === '/media') {
        if (!staticToken(req)) return json(res, 401, { error: 'Authentication required' });
        if (req.headers['content-type'] !== 'video/mp4') return json(res, 415, { error: 'MP4 required' });
        const bytes = await body(req, 64 * 1024 * 1024); assert(bytes.length >= 12 && bytes.subarray(4, 8).toString() === 'ftyp', 'Invalid MP4 header');
        const id = randomUUID(); fs.writeFileSync(path.join(dirs.media, id + '.mp4'), bytes, { flag: 'wx', mode: 0o600 }); return json(res, 201, { media_id: id });
      }
      if (url.pathname !== '/mcp') return json(res, 404, { error: 'Not found' });
      if (!authenticated(req)) { if (req.headers.authorization) log('MCP request refused: missing, expired or unknown access token'); return auth ? auth.challenge(res, req.headers.authorization ? 'invalid_token' : '') : json(res, 401, { error: 'Authentication required' }); }
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
      let m; try { m = JSON.parse(await body(req, 256 * 1024)); } catch (e) { return json(res, e.httpCode || 400, { error: 'Invalid or oversized JSON' }); }
      if (!m || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return json(res, 400, { error: 'Invalid JSON-RPC' });
      const err = (status, code, message, data) => json(res, status, { jsonrpc: '2.0', id: m.id ?? null, error: { code, message, ...(data ? { data } : {}) } });
      const header = req.headers['mcp-protocol-version'], meta = m.params?._meta?.['io.modelcontextprotocol/protocolVersion'];
      const modern = meta !== undefined || header === MODERN || m.method === 'server/discover';
      if (modern) {
        if (!meta || header !== meta || req.headers['mcp-method'] !== m.method) return err(400, -32020, 'Header mismatch');
        if (meta !== MODERN) return err(400, -32022, 'Unsupported protocol version', { supported: [MODERN, ...LEGACY], requested: meta });
        const name = m.method === 'resources/read' || m.method === 'skills/get' ? m.params?.uri : m.params?.name;
        if (['tools/call', 'resources/read', 'prompts/get'].includes(m.method) && req.headers['mcp-name'] !== name) return err(400, -32020, 'Header mismatch');
      } else if (header && !LEGACY.includes(header)) return err(400, -32022, 'Unsupported protocol version', { supported: [MODERN, ...LEGACY], requested: header });
      if (m.id === undefined) { if (m.method.startsWith('notifications/')) { res.writeHead(202); return res.end(); } return err(400, -32600, 'Invalid request'); }
      if (m.method === 'tools/call') log(`tool ${m.params?.name}`);
      try {
        const value = await rpc(m);
        return json(res, 200, { jsonrpc: '2.0', id: m.id, result: modern ? { ...value, resultType: 'complete', _meta: { ...value._meta, 'io.modelcontextprotocol/serverInfo': INFO } } : value });
      } catch (e) { return err(modern ? 404 : 200, e.rpcCode || -32603, e.message); }
    } catch (e) { if (!res.headersSent) json(res, e.httpCode || 400, { error: e.message }, url.pathname.startsWith('/media/') || url.pathname.startsWith('/exports/') ? CORS : {}); else res.destroy(); }
  });
  server.requestTimeout = 0; server.headersTimeout = 60000;
  return server;
}

export { TOOLS, INSTRUCTIONS };
