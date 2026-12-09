const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(process.argv[2] || '/app');
const release = '1.7.0-hosted.20';
const baseline = require('./baseline-sha256.json');
const staged = new Map();
for (const [file, digest] of Object.entries(baseline)) {
  const bytes = fs.readFileSync(path.join(root, file));
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error(`Hosted source changed at ${file}; export it again before applying. No source files were changed.`);
}
staged.set('src/production-packages.js', fs.readFileSync(path.join(__dirname, 'payload/production-packages.js')));
let remote = fs.readFileSync(path.join(root, 'src/remote-studio.js'), 'utf8');
const replacements = [
  ['Import editable production footage', 'Import editable production media'],
  ['Add editable footage from a production package to a FRAME project by asset ID. The original files remain intact.', 'Add editable video or original image files from a production package to a FRAME project media bin by asset ID. Does not place clips or modify the timeline. Reference-only and context assets are excluded; original files remain intact.'],
  ['Editable footage added to the project.', 'Editable media added to the project bin.'],
];
for (const [before, after] of replacements) {
  if (remote.split(before).length !== 2) throw new Error('Unexpected remote tool source; no source files were changed.');
  remote = remote.replace(before, after);
}
staged.set('src/remote-studio.js', remote);
const util = fs.readFileSync(path.join(root, 'src/util.js'), 'utf8');
if (!util.includes("export const VERSION = '1.7.0-hosted.19';")) throw new Error('Unsupported hosted version; no source files were changed.');
staged.set('src/util.js', util.replace("export const VERSION = '1.7.0-hosted.19';", `export const VERSION = '${release}';`));
for (const file of ['package.json', 'package-lock.json']) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const expected = file === 'package-lock.json' ? '1.7.0-hosted.15' : '1.7.0-hosted.18';
  if (pkg.version !== expected) throw new Error('Unexpected package version; no source files were changed.');
  pkg.version = release;
  if (pkg.packages?.['']) pkg.packages[''].version = release;
  staged.set(file, JSON.stringify(pkg, null, 2) + '\n');
}
for (const [file, contents] of staged) fs.writeFileSync(path.join(root, file), contents);
console.log(`Applied native production image import ${release}; kept current editor and project storage.`);
