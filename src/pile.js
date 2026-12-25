// The Lego Pile: a structured, queryable registry of pieces bots and the human can search and place.
import { EFFECTS } from '../ui/effects.js';
import { uid, round } from './util.js';

export const PIECE_TYPES = ['video', 'b-roll', 'image', 'title', 'lower-third', 'motion-graphic', 'effect', 'voice', 'sfx', 'music'];
export const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'magenta', 'white', 'black', 'neutral'];
export const TONES = ['warm', 'cool', 'neutral', 'high-contrast', 'muted'];

export function ensurePile(p) {
  p.pile ||= { pieces: {}, updatedAt: Date.now() };
  p.pile.pieces ||= {};
  return p.pile;
}

export function placedCount(p, pieceId) {
  return (p.clips || []).filter((c) => c.pieceId === pieceId).length;
}

export function refreshUsage(p) {
  const pile = ensurePile(p);
  for (const piece of Object.values(pile.pieces)) {
    const placed = placedCount(p, piece.id);
    const stock = Number(piece.quantity?.stock ?? 1);
    piece.quantity = { stock, placed, available: Math.max(0, stock - placed) };
  }
  pile.updatedAt = Date.now();
  return pile;
}

function aspectOf(w, h) {
  if (!w || !h) return null;
  const r = w / h;
  if (Math.abs(r - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(r - 9 / 16) < 0.08) return '9:16';
  if (Math.abs(r - 1) < 0.08) return '1:1';
  if (Math.abs(r - 4 / 5) < 0.08) return '4:5';
  return `${w}x${h}`;
}

export function registerPiece(p, spec) {
  const pile = ensurePile(p);
  if (!spec || !spec.name) throw new Error('A piece needs a name.');
  const type = spec.type || 'video';
  if (!PIECE_TYPES.includes(type)) throw new Error(`Unknown piece type "${type}". Types: ${PIECE_TYPES.join(', ')}.`);
  const id = spec.id || uid('pk_');
  const asset = spec.asset ? p.assets[spec.asset] : null;
  if (spec.asset && !asset) throw new Error(`No asset "${spec.asset}" to register.`);
  const duration = spec.duration ?? asset?.duration ?? spec.place?.duration ?? null;
  const width = spec.width ?? asset?.width ?? p.width;
  const height = spec.height ?? asset?.height ?? p.height;
  const piece = {
    id,
    name: String(spec.name).slice(0, 80),
    type,
    asset: spec.asset || null,
    builtin: spec.builtin || null,
    color: spec.color || 'neutral',
    palette: spec.palette || [],
    tone: spec.tone || 'neutral',
    duration: duration != null ? round(Number(duration), 3) : null,
    width, height,
    aspect: spec.aspect || aspectOf(width, height),
    tags: [...new Set((spec.tags || []).map((t) => String(t).toLowerCase()))],
    keywords: [...new Set((spec.keywords || spec.tags || []).map((t) => String(t).toLowerCase()))],
    quantity: { stock: Math.max(1, Number(spec.quantity?.stock ?? spec.stock ?? 1)), placed: 0, available: 1 },
    place: spec.place || defaultPlace(type, spec),
    thumb: spec.thumb || (asset ? `/thumbs/${p.id}/${asset.id}` : null),
    about: spec.about || '',
  };
  pile.pieces[id] = piece;
  refreshUsage(p);
  return pile.pieces[id];
}

function defaultPlace(type, spec) {
  if (['music', 'sfx', 'voice'].includes(type)) return { op: 'add_clip', track: type === 'music' ? 'A1' : 'A2' };
  if (type === 'title') return { op: 'add_text', track: 'T1', duration: spec.duration || 2.2 };
  if (type === 'lower-third') return { op: 'add_text', track: 'T2', duration: spec.duration || 2.4 };
  if (type === 'effect' || type === 'motion-graphic') return { op: 'add_effect', track: 'V2', duration: spec.duration || 1.6 };
  if (type === 'image') return { op: 'add_clip', track: 'V2', duration: spec.duration || 2 };
  return { op: 'add_clip', track: 'V1' };
}

export function inspectPiece(p, id) {
  refreshUsage(p);
  const piece = ensurePile(p).pieces[id];
  if (!piece) throw new Error(`No pile piece "${id}".`);
  return piece;
}

function matches(piece, q) {
  if (q.type && piece.type !== q.type) return false;
  if (q.types?.length && !q.types.includes(piece.type)) return false;
  if (q.color && piece.color !== q.color) return false;
  if (q.tone && piece.tone !== q.tone) return false;
  if (q.aspect && piece.aspect !== q.aspect) return false;
  if (q.minDuration != null && !(piece.duration >= Number(q.minDuration))) return false;
  if (q.maxDuration != null && !(piece.duration <= Number(q.maxDuration))) return false;
  if (q.available === true && !(piece.quantity.available > 0)) return false;
  if (q.available === false && piece.quantity.available > 0) return false;
  if (q.minAvailable != null && piece.quantity.available < Number(q.minAvailable)) return false;
  if (q.tag && ![...(piece.tags || []), ...(piece.keywords || [])].includes(String(q.tag).toLowerCase())) return false;
  if (q.tags?.length && !q.tags.every((t) => [...(piece.tags || []), ...(piece.keywords || [])].includes(String(t).toLowerCase()))) return false;
  if (q.q) {
    const hay = `${piece.id} ${piece.name} ${piece.type} ${piece.color} ${piece.tone} ${piece.about} ${(piece.tags || []).join(' ')} ${(piece.keywords || []).join(' ')}`.toLowerCase();
    if (!hay.includes(String(q.q).toLowerCase())) return false;
  }
  return true;
}

export function searchPile(p, query = {}) {
  refreshUsage(p);
  const list = Object.values(ensurePile(p).pieces).filter((piece) => matches(piece, query));
  const sort = query.sort || 'name';
  list.sort((a, b) => {
    if (sort === 'duration') return (a.duration || 0) - (b.duration || 0);
    if (sort === 'available') return b.quantity.available - a.quantity.available;
    if (sort === 'color') return String(a.color).localeCompare(b.color);
    if (sort === 'type') return String(a.type).localeCompare(b.type);
    return String(a.name).localeCompare(b.name);
  });
  const limit = Math.min(200, Number(query.limit) || 80);
  return { total: list.length, pieces: list.slice(0, limit), facets: facetSummary(p) };
}

export function facetSummary(p) {
  refreshUsage(p);
  const pieces = Object.values(ensurePile(p).pieces);
  const count = (key) => pieces.reduce((m, x) => ((m[x[key]] = (m[x[key]] || 0) + 1), m), {});
  return {
    total: pieces.length,
    types: count('type'),
    colors: count('color'),
    tones: count('tone'),
    available: pieces.filter((x) => x.quantity.available > 0).length,
    placed: pieces.reduce((n, x) => n + x.quantity.placed, 0),
  };
}

export function placeOps(p, piece, extra = {}) {
  const spec = { ...(piece.place || {}), ...extra };
  const start = extra.start;
  if (piece.type === 'title' || piece.type === 'lower-third') {
    const style = piece.builtin?.style || (piece.type === 'lower-third'
      ? { size: 0.038, y: 0.86, bg: '#000000', uppercase: false }
      : { size: 0.07, y: 0.42, uppercase: true });
    return [{
      op: 'add_text', text: extra.text || piece.builtin?.text || piece.name,
      start: start ?? 0, duration: extra.duration || spec.duration || piece.duration || 2.2,
      track: extra.track || spec.track, style, pieceId: piece.id, label: piece.name,
    }];
  }
  if (piece.type === 'effect' || (piece.type === 'motion-graphic' && piece.builtin?.effect)) {
    const effect = piece.builtin?.effect || 'impact_frame';
    if (!EFFECTS[effect] || EFFECTS[effect].hidden) throw new Error(`Piece ${piece.id} names unknown effect "${effect}".`);
    return [{
      op: 'add_effect', effect, start: start ?? 0,
      duration: extra.duration || spec.duration || piece.duration || 1.5,
      track: extra.track || spec.track || 'V2', source: extra.source || 'V1',
      params: piece.builtin?.params, pieceId: piece.id,
    }];
  }
  if (!piece.asset) throw new Error(`Piece ${piece.id} has no asset to place.`);
  const asset = p.assets[piece.asset];
  const op = {
    op: 'add_clip', asset: piece.asset, track: extra.track || spec.track,
    start: start ?? 'append', pieceId: piece.id, label: extra.label || piece.name,
  };
  if (extra.in != null) op.in = extra.in;
  if (extra.out != null) op.out = extra.out;
  else if (extra.duration != null && asset?.kind !== 'image') op.out = (op.in || 0) + Number(extra.duration);
  if (asset?.kind === 'image') op.duration = extra.duration || piece.duration || 2;
  if (extra.volume != null) op.volume = extra.volume;
  if (extra.muted != null) op.muted = extra.muted;
  if (extra.scale != null) op.scale = extra.scale;
  if (extra.x != null) op.x = extra.x;
  if (extra.y != null) op.y = extra.y;
  if (extra.opacity != null) op.opacity = extra.opacity;
  if (extra.fadeIn != null) op.fadeIn = extra.fadeIn;
  if (extra.fadeOut != null) op.fadeOut = extra.fadeOut;
  return [op];
}

export function indexBuiltins(p) {
  const builtins = [
    { id: 'pk_title_open', name: 'Opening title', type: 'title', color: 'white', tone: 'high-contrast', duration: 2.2, stock: 2, tags: ['title', 'open', 'hook'], builtin: { text: 'FRAME LEGO', style: { size: 0.078, y: 0.4, uppercase: true } } },
    { id: 'pk_title_end', name: 'End card', type: 'title', color: 'white', tone: 'high-contrast', duration: 2, stock: 2, tags: ['title', 'end'], builtin: { text: 'BUILT ON THE TABLE', style: { size: 0.06, y: 0.5, uppercase: true } } },
    { id: 'pk_lt_cut', name: 'Lower third · Cut', type: 'lower-third', color: 'white', tone: 'neutral', duration: 2.4, stock: 3, tags: ['lower-third', 'credit'], builtin: { text: 'CUT EDITOR  ·  V1', style: { size: 0.034, y: 0.86, bg: '#000000' } } },
    { id: 'pk_fx_impact', name: 'Impact frame', type: 'effect', color: 'white', tone: 'high-contrast', duration: 0.4, stock: 4, tags: ['effect', 'hit'], builtin: { effect: 'impact_frame' } },
  ];
  for (const b of builtins) {
    if (!ensurePile(p).pieces[b.id]) registerPiece(p, { ...b, quantity: { stock: b.stock } });
  }
  refreshUsage(p);
}

export function describePiece(piece) {
  const q = piece.quantity || {};
  return `${piece.id} · ${piece.type} · "${piece.name}" · ${piece.color}/${piece.tone} · ${piece.duration ?? '?'}s · ${piece.aspect || ''} · ${q.available ?? 0} available / ${q.placed ?? 0} placed${piece.tags?.length ? ` · ${piece.tags.join(', ')}` : ''}`;
}
