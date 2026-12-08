import { App } from '@modelcontextprotocol/ext-apps';
import { OpenAIExtensions } from '@openai/mcp-extensions/app';

const app = new App({ name: 'FRAME', version: '1.0.0' }, {
  availableDisplayModes: ['inline', 'fullscreen']
}, { autoResize: false });
const extensions = new OpenAIExtensions(app);
const $ = (id) => document.getElementById(id);
const feedback = (message) => { $('frameFeedback').textContent = message; };

let project;
let selected;
let mediaOrigin;
let onState;
let pending = false;
let lastRefreshError;
let timer;
let closed = false;
let contextUpdate = Promise.resolve();

function updateControls() {
  const clip = project?.clips.find(c => c.id === selected);
  for (const id of ['frameSplit', 'frameTrim']) $(id).disabled = !clip || pending;
  $('frameSeek').max = project?.duration || 0;
  $('frameSeek').disabled = !project?.duration;
}

function update(result) {
  if (result.isError) throw new Error(result.content?.[0]?.text || 'FRAME could not complete this request.');
  const next = result._meta?.project;
  if (!next || (project && next.version <= project.version)) return;
  project = next;
  mediaOrigin = result._meta.mediaOrigin;
  $('frameProject').textContent = next.name;
  onState({ project: next });
  updateControls();
  const context = {
    content: [{ type: 'text', text: `FRAME project ${next.name} (${next.id}), revision ${next.version}. Call frame_inspect for the current timeline before editing.` }],
    structuredContent: result.structuredContent
  };
  contextUpdate = contextUpdate.then(async () => {
    if (closed || project.version !== next.version) return;
    if (extensions.modelContext) await extensions.modelContext.update(context);
    else if (app.getHostCapabilities()?.updateModelContext) await app.updateModelContext(context);
  }).catch(error => console.warn('FRAME model context:', error.message));
}

async function refresh() {
  if (closed) return;
  try {
    update(await app.callServerTool({ name: 'frame_editor_state',
      arguments: project ? { known_version: project.version } : {} }));
    if ($('frameFeedback').textContent === lastRefreshError) feedback('');
    lastRefreshError = undefined;
  } catch (error) {
    lastRefreshError = error.message;
    feedback(lastRefreshError);
  } finally {
    if (!closed) timer = setTimeout(refresh, 1500);
  }
}

function displayMode() {
  const host = app.getHostContext();
  const expand = $('frameExpand');
  if (host?.displayMode === 'inline') {
    const height = Math.min(540, host.maxHeight || 540);
    document.documentElement.style.setProperty('--frame-panel-height', height + 'px');
    void app.sendSizeChanged({ height }).catch(error => console.warn('FRAME panel sizing:', error.message));
  } else {
    document.documentElement.style.removeProperty('--frame-panel-height');
  }
  expand.hidden = !host?.availableDisplayModes?.includes('fullscreen');
  expand.textContent = host?.displayMode === 'fullscreen' ? 'Exit fullscreen' : 'Fullscreen';
}

async function connect(receive) {
  onState = receive;
  app.ontoolresult = (result) => {
    try { update(result); } catch (error) { feedback(error.message); }
  };
  app.onteardown = async () => {
    closed = true;
    clearTimeout(timer);
    if ($('play').textContent === '❚❚') window.__frame.togglePlay();
    return {};
  };
  app.addEventListener('hostcontextchanged', displayMode);
  try {
    await app.connect();
    displayMode();
    timer = setTimeout(refresh, 1000);
  } catch (error) {
    feedback(error.message);
  }
}

async function edit(operation) {
  if (!project || !selected || pending) return;
  pending = true;
  updateControls();
  try {
    update(await app.callServerTool({ name: 'frame_editor_edit', arguments: {
      expected_version: project.version, operation: { ...operation, id: selected }
    } }));
    feedback('Edit saved.');
  } catch (error) {
    feedback(error.message);
  } finally {
    pending = false;
    updateControls();
  }
}

window.frameEditorHost = {
  connect,
  onSelection(id) { selected = id; updateControls(); },
  mediaUrl(path) { return new URL(path, mediaOrigin).href; }
};
$('frameExpand').onclick = async () => {
  try {
    const mode = app.getHostContext()?.displayMode === 'fullscreen' ? 'inline' : 'fullscreen';
    await app.requestDisplayMode({ mode });
  } catch (error) {
    feedback(error.message);
  }
};
$('frameSeek').oninput = (e) => window.__frame.seek(Number(e.target.value));
$('frameSplit').onclick = () => edit({ op: 'split_clip', at: window.__frame.T });
$('frameTrim').onclick = () => {
  const by = $('frameTrimBy').valueAsNumber;
  if (!(by > 0)) return feedback('Enter a positive trim duration.');
  void edit({ op: 'trim_clip', edge: 'end', by });
};

await import('../ui/app.js');
