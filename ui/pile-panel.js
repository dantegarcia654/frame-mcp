// Lego Pile panel: browse, filter and place pieces onto the live table.
const TYPES = ['video', 'b-roll', 'image', 'title', 'lower-third', 'motion-graphic', 'effect', 'voice', 'sfx', 'music'];
const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'magenta', 'white', 'black', 'neutral'];

export function mountPilePanel({ $, el, esc, post, getProject, getTime }) {
  const typeSel = $('#pileType'), colorSel = $('#pileColor');
  if (typeSel && typeSel.options.length < 3) {
    for (const t of TYPES) typeSel.append(new Option(t, t));
    for (const c of COLORS) colorSel.append(new Option(c, c));
  }
  let selected = null;
  const filters = () => {
    const size = $('#pileSize')?.value;
    const qty = $('#pileQty')?.value;
    return {
      q: $('#pileQ')?.value.trim() || '',
      type: typeSel?.value || '',
      color: colorSel?.value || '',
      size, qty,
    };
  };
  function visible(piece, f) {
    if (f.type && piece.type !== f.type) return false;
    if (f.color && piece.color !== f.color) return false;
    if (f.qty === 'available' && !(piece.quantity?.available > 0)) return false;
    if (f.qty === 'placed' && !(piece.quantity?.placed > 0)) return false;
    const d = piece.duration || 0;
    if (f.size === 'short' && d > 1.5) return false;
    if (f.size === 'mid' && (d <= 1.5 || d > 3)) return false;
    if (f.size === 'long' && d < 3) return false;
    if (f.q) {
      const hay = `${piece.id} ${piece.name} ${piece.type} ${piece.color} ${piece.tone} ${(piece.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(f.q.toLowerCase())) return false;
    }
    return true;
  }
  function render() {
    const P = getProject();
    const box = $('#pile'); if (!box) return;
    const pieces = Object.values(P?.pile?.pieces || {});
    $('#pileCount').textContent = pieces.length ? `${pieces.filter((x) => x.quantity?.available > 0).length}/${pieces.length}` : '';
    const f = filters();
    const list = pieces.filter((p) => visible(p, f));
    box.innerHTML = '';
    if (!pieces.length) { box.append(el('div', 'pileEmpty', 'Run the multi-bot demo or register pieces with frame_pile.')); return; }
    for (const piece of list) {
      const card = el('button', `pileCard${selected === piece.id ? ' sel' : ''}`);
      card.type = 'button';
      const sw = el('i', 'swatch'); sw.dataset.color = piece.color || 'neutral';
      card.append(sw, el('b', '', esc(piece.name)), el('small', '', `${esc(piece.type)} · ${piece.duration ?? '—'}s · ${piece.quantity?.available ?? 0} left`));
      card.title = `${piece.id}\n${piece.color} / ${piece.tone}\n${(piece.tags || []).join(', ')}`;
      card.onclick = () => { selected = piece.id; inspect(piece); render(); };
      card.ondblclick = () => place(piece);
      box.append(card);
    }
    if (selected) {
      const piece = P.pile.pieces[selected];
      if (piece) inspect(piece);
    }
  }
  function inspect(piece) {
    const box = $('#pileInspect'); if (!box) return;
    box.hidden = false;
    box.innerHTML = `<b>${esc(piece.name)}</b><div class="dim">${esc(piece.id)} · ${esc(piece.type)} · ${esc(piece.color)} / ${esc(piece.tone)}</div>
      <div>${piece.duration ?? '—'}s · ${esc(piece.aspect || '')} · ${piece.width || '?'}×${piece.height || '?'}</div>
      <div>stock ${piece.quantity?.stock ?? 1} · placed ${piece.quantity?.placed ?? 0} · available ${piece.quantity?.available ?? 0}</div>
      <div class="dim">${esc((piece.tags || []).join(', '))}</div>`;
    const btn = el('button', 'solid', 'Place on table');
    btn.onclick = () => place(piece);
    box.append(btn);
  }
  function place(piece) {
    const P = getProject(); if (!P) return;
    post({ action: 'pile_place', id: piece.id, start: getTime() });
  }
  for (const id of ['pileQ', 'pileType', 'pileColor', 'pileSize', 'pileQty']) {
    const n = $(`#${id}`); if (n) n.oninput = n.onchange = render;
  }
  return { render };
}

export function renderActivity({ $, el, esc, project }) {
  const box = $('#activity'); if (!box) return;
  const rows = project?.table?.activity || [];
  const crew = project?.table?.crew;
  $('#crewHint').textContent = crew ? `${crew.state}${crew.step ? ' · ' + crew.step : ''}` : (project?.table?.enforced ? 'lanes on' : 'lanes off');
  box.innerHTML = '';
  if (!rows.length) { box.append(el('div', 'dim pileEmpty', 'Bot commits, conflicts and QA notes land here.')); return; }
  for (const row of rows.slice(-30)) {
    const d = el('div', `act ${row.status || 'ok'}`);
    d.innerHTML = `<span class="who">${esc(row.agent || row.role || 'bot')}</span> ${esc(row.text || '')}`;
    box.append(d);
  }
  box.scrollTop = box.scrollHeight;
}
