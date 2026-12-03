// Read-only view of the owner's Frame Inbox footage library for remote hosts.
// The model sees short footage IDs, labels, durations and transcript snippets — never file paths.
import fs from 'node:fs';
import path from 'node:path';

const SHORT = 12;
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9$]+/).filter(Boolean);

export function createInbox({ dir }) {
  const data = path.join(dir, 'data'), records = path.join(data, 'records');
  const available = () => fs.existsSync(records);
  function load() {
    if (!available()) return [];
    let index = {}; try { for (const f of JSON.parse(fs.readFileSync(path.join(data, 'editing-index.json'), 'utf8')).files || []) index[f.content_id] = f; } catch {}
    const out = [];
    for (const name of fs.readdirSync(records)) {
      if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
      let r; try { r = JSON.parse(fs.readFileSync(path.join(records, name), 'utf8')); } catch { continue; }
      if (!r?.id || r.id !== name.slice(0, 64)) continue;
      const i = index[r.id] || {}, info = r.info || {};
      const edit = r.edit_path && fs.existsSync(r.edit_path) ? r.edit_path : null, orig = r.path && fs.existsSync(r.path) ? r.path : null;
      out.push({
        footage_id: r.id.slice(0, SHORT), content_id: r.id, name: r.name, label: r.role || '', description: i.description || '',
        videos: i.buckets || [], kind: info.kind || 'video', duration: info.duration ?? null, width: info.width ?? null, height: info.height ?? null,
        has_audio: info.hasAudio ?? null, status: r.status || 'unknown', uploaded: r.created_at || null,
        transcript: r.transcript?.text ? String(r.transcript.text).replace(/\s+/g, ' ').trim() : '',
        _file: edit || orig, _quality: edit ? 'edit proxy' : 'original',
      });
    }
    return out.sort((a, b) => String(b.uploaded).localeCompare(String(a.uploaded)));
  }
  const pub = (f, withTranscript) => ({ footage_id: f.footage_id, name: f.name, label: f.label, description: f.description || undefined, videos: f.videos.length ? f.videos : undefined,
    kind: f.kind, duration: f.duration, width: f.width, height: f.height, has_audio: f.has_audio, status: f.status, uploaded: f.uploaded,
    transcript: f.transcript ? (withTranscript ? f.transcript.slice(0, 600) : f.transcript.slice(0, 140) + (f.transcript.length > 140 ? '…' : '')) : undefined, importable: !!f._file && f.status === 'ready' });
  function list({ query, video, limit = 25 } = {}) {
    const all = load(), terms = words(query);
    const hits = all.filter((f) => (!video || f.videos.includes(video) || f.label.toLowerCase().includes(String(video).toLowerCase()))
      && terms.every((t) => words(`${f.name} ${f.label} ${f.description} ${f.videos.join(' ')} ${f.transcript}`).some((w) => w.startsWith(t))));
    return { total: all.length, matched: hits.length, footage: hits.slice(0, Math.max(1, Math.min(50, limit))).map((f) => pub(f, terms.length > 0)) };
  }
  function resolve(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{8,64}$/.test(id)) throw new Error('footage_id must be the hex ID from frame_list_footage');
    const hits = load().filter((f) => f.content_id.startsWith(id));
    if (hits.length !== 1) throw new Error(hits.length ? 'That footage_id is ambiguous; use more characters' : 'No footage with that ID in the library');
    const f = hits[0];
    if (f.status !== 'ready' || !f._file) throw new Error(`"${f.name}" is not ready to edit yet (${f.status})`);
    return f;
  }
  return { available, list, resolve, publicView: pub };
}
