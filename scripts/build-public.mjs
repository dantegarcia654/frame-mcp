#!/usr/bin/env node
// Copy the Frame window into public/ so a static host can serve a page at /.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'ui');
const dest = path.join(root, 'public');
fs.mkdirSync(dest, { recursive: true });
for (const name of fs.readdirSync(src)) {
  const from = path.join(src, name);
  if (fs.statSync(from).isFile()) fs.copyFileSync(from, path.join(dest, name));
}
console.log(`Wrote Frame window to ${dest}`);
