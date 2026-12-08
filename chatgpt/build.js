import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';

const file = (name) => new URL(name, import.meta.url);
const read = (name) => readFile(file(name), 'utf8');
const [shell, css, panelCss, demo, compiled] = await Promise.all([
  read('../ui/index.html'), read('../ui/style.css'), read('./panel.css'), read('./demo.html'),
  build({ entryPoints: [file('./panel.js').pathname], bundle: true, format: 'esm', write: false,
    minify: true, legalComments: 'inline' })
]);
const controls = `
<div id="frameControls">
  <label>Playhead <input id="frameSeek" type="range" min="0" max="0" step="0.01" value="0" disabled></label>
  <button id="frameSplit" disabled>Split at playhead</button>
  <label>Trim end by <input id="frameTrimBy" type="number" min="0.01" step="0.01" value="0.50"> s</label>
  <button id="frameTrim" disabled>Trim</button>
</div>`;

const html = shell.replace('<body>', '<body class="frame-panel">')
  .replace(/<link [^\n]+>\n/g, '')
  .replace('</head>', () => `<style>${css}\n${panelCss}</style></head>`)
  .replace('<select id="projects"', '<strong id="frameProject">FRAME editor</strong><select id="projects"')
  .replace('</header>', '<button id="frameExpand" hidden>Fullscreen</button></header>')
  .replace('<span class="dim" id="viewMode">', '<output id="frameFeedback" aria-live="polite"></output><span class="dim" id="viewMode">')
  .replace('<footer id="timeline">', '<footer id="timeline">' + controls)
  .replace('<p>Ask Claude to edit a video.<br>Everything it does will appear here as it happens.</p>', '<p>Select a clip to trim or split it.</p>')
  .replace('<script type="module" src="/app.js"></script>', () =>
    `<script type="module">${compiled.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script>`);

await mkdir(file('./dist'), { recursive: true });
await Promise.all([
  writeFile(file('./dist/editor.html'), html),
  writeFile(file('./dist/demo.html'), demo),
  build({ entryPoints: [file('./demo-host.js').pathname], bundle: true, format: 'esm',
    outfile: file('./dist/demo-host.js').pathname, minify: true })
]);
