'use strict';
/* Marge — carnets de notes manuscrites (Apple Pencil), hors ligne.
   Données : IndexedDB sur l'appareil. Aucune donnée n'est envoyée nulle part. */
(() => {
const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = v => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const PW = 794, PH = 1123;           // page A4 portrait (unités = px à 96 dpi)
const GAP = 28;                      // espace entre pages
const MAXPX = 12e6;                  // pixels max par canevas (limite mémoire iPad)
const COLORS = {
  pen: ['#1d1e22', '#1f5bd8', '#d3382c', '#1d8a4b', '#7b3fd2'],
  hl: ['#ffe14d', '#8bf07a', '#ff92c9', '#7cc9ff', '#ffb04d']
};
const SIZES = { pen: [1.4, 2.4, 4.2], hl: [12, 20, 30], eraser: [6, 14, 28] };
const SIZEDOTS = { pen: [4, 7, 11], hl: [8, 12, 17], eraser: [6, 11, 18], text: [8, 11, 14] };
COLORS.text = COLORS.pen;
const DARKPAL = ['#1d1e22', '#6aa5ff', '#ff7a6b', '#4fd18a', '#b993ff'];
const pal = t => COLORS[t] && (t === 'pen' || t === 'text') && st.darkPages ? DARKPAL : COLORS[t];
SIZES.text = [21, 25, 29];           // taille de la police manuscrite
const LH = 32;                       // interligne = lignes du papier
const TFONT = 'Caveat, CaveatX, "Bradley Hand", cursive';
const COVERS = ['#2453e6', '#d3382c', '#1d8a4b', '#e08a00', '#7b3fd2', '#0f8fa3', '#c2185b', '#3c4250'];
const BGS = [['blank', 'Blanc'], ['lines', 'Lignes'], ['grid', 'Petits carreaux'], ['dots', 'Points']];
const BGNAME = Object.fromEntries(BGS);

/* ---------------- préférences ---------------- */
const st = {
  tool: 'pen',
  color: { pen: COLORS.pen[0], hl: COLORS.hl[0] },
  custom: { pen: '#e0661b', hl: '#c9a0ff' },
  size: { pen: 1, hl: 1, eraser: 1 },
  fingerDraw: false,
  darkPages: false,
  locked: false,
  eraseWhole: false
};
st.color.text = COLORS.pen[1]; st.custom.text = '#e0661b'; st.size.text = 1; st.prevTool = 'pen';
try {
  const saved = JSON.parse(localStorage.getItem('marge-prefs') || '{}');
  for (const k of ['color', 'custom', 'size']) Object.assign(st[k], saved[k] || {});
  for (const k of ['tool', 'fingerDraw', 'prevTool', 'darkPages', 'locked', 'eraseWhole']) if (k in saved) st[k] = saved[k];
} catch (e) {}
const savePrefs = () => { try { localStorage.setItem('marge-prefs', JSON.stringify(st)); } catch (e) {} };

/* ---------------- base de données ---------------- */
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('marge', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('notebooks', { keyPath: 'id' });
        d.createObjectStore('pages', { keyPath: 'id' }).createIndex('nb', 'nb');
        d.createObjectStore('blobs', { keyPath: 'id' });
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  os(s, m = 'readonly') { return this.db.transaction(s, m).objectStore(s); },
  get(s, id) { return req(this.os(s).get(id)); },
  all(s) { return req(this.os(s).getAll()); },
  byNb(id) { return req(this.os('pages').index('nb').getAll(id)); },
  put(s, v) { return req(this.os(s, 'readwrite').put(v)); },
  del(s, id) { return req(this.os(s, 'readwrite').delete(id)); }
};
async function putBlob(blob) {
  const id = uid();
  await DB.put('blobs', { id, type: blob.type || 'image/jpeg', data: await blob.arrayBuffer() });
  return id;
}
async function blobUrl(id) {
  const b = await DB.get('blobs', id);
  return b ? URL.createObjectURL(new Blob([b.data], { type: b.type })) : null;
}
async function loadImg(id) {
  const url = await blobUrl(id);
  if (!url) return null;
  const im = new Image();
  im.src = url;
  try { await im.decode(); } catch (e) { await new Promise(r => { im.onload = im.onerror = r; }); }
  URL.revokeObjectURL(url);
  return im;
}

/* ---------------- petites fenêtres ---------------- */
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms);
}
function modal(html, setup) {
  const m = $('#modal'), box = m.firstElementChild;
  box.innerHTML = html; m.hidden = false;
  return new Promise(res => {
    const close = v => { m.hidden = true; box.innerHTML = ''; res(v); };
    setup(box, close);
  });
}
function askText(title, value, ok = 'OK') {
  return modal(`<h2>${esc(title)}</h2><input type="text" id="mIn" value="${esc(value)}" autocomplete="off" enterkeyhint="done">
    <div class="row"><button class="btn" data-x>Annuler</button><button class="btn primary" data-ok>${esc(ok)}</button></div>`, (b, close) => {
    const i = b.querySelector('#mIn');
    setTimeout(() => { i.focus(); i.select(); }, 60);
    const done = () => close(i.value.trim() || value);
    b.querySelector('[data-x]').onclick = () => close(null);
    b.querySelector('[data-ok]').onclick = done;
    i.onkeydown = e => { if (e.key === 'Enter') done(); };
  });
}
function confirmBox(title, text, ok, danger = true) {
  return modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button class="btn" data-x>Annuler</button>
    <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button></div>`, (b, close) => {
    b.querySelector('[data-x]').onclick = () => close(false);
    b.querySelector('[data-ok]').onclick = () => close(true);
  });
}
function progress(title) {
  let setFn = () => {}, closeFn = () => {};
  modal(`<h2>${esc(title)}</h2><div class="bar"><i></i></div><p id="pTxt">Un instant…</p>`, (b, close) => {
    const bar = b.querySelector('.bar i'), txt = b.querySelector('#pTxt');
    setFn = (f, s) => { bar.style.width = Math.round(f * 100) + '%'; if (s) txt.textContent = s; };
    closeFn = () => close();
  });
  return { set: (f, s) => setFn(f, s), close: () => closeFn() };
}
function showMenu(anchor, items) {
  const m = $('#menu');
  m.innerHTML = items.map((it, i) => it.sep ? '<hr>' :
    `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${esc(it.label)}${it.check ? '<span class="chk">✓</span>' : ''}</button>`).join('');
  m.hidden = false;
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
  let x = Math.min(r.left, innerWidth - mw - 8), y = r.bottom + 6;
  if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 6);
  m.style.left = Math.max(8, x) + 'px'; m.style.top = y + 'px';
  m.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    m.hidden = true; items[+b.dataset.i].act();
  };
}
document.addEventListener('pointerdown', e => {
  const m = $('#menu');
  if (!m.hidden && !m.contains(e.target)) { m.hidden = true; e.stopPropagation(); }
}, true);
function pickFile(input) {
  return new Promise(res => {
    input.value = '';
    input.onchange = () => res(input.files[0] || null);
    input.click();
  });
}
function offerFile(file, title) {
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  return modal(`<h2>${esc(title)}</h2><p>${esc(file.name)} · ${(file.size / 1048576).toFixed(1)} Mo</p>
    <div class="row">${canShare ? '<button class="btn primary" data-s>Partager ou enregistrer dans Fichiers</button>' : ''}
    <button class="btn ${canShare ? '' : 'primary'}" data-d>Télécharger</button><button class="btn" data-x>Fermer</button></div>`, (b, close) => {
    b.querySelector('[data-x]').onclick = () => close();
    b.querySelector('[data-d]').onclick = () => {
      const a = document.createElement('a'), u = URL.createObjectURL(file);
      a.href = u; a.download = file.name; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    };
    const s = b.querySelector('[data-s]');
    if (s) s.onclick = async () => {
      try { await navigator.share({ files: [file], title: file.name }); close(); }
      catch (e) { if (e.name !== 'AbortError') toast('Partage impossible : essaie « Télécharger ».'); }
    };
  });
}

/* ---------------- dessin ---------------- */
const pw = pr => 0.35 + 1.3 * pr;
/* Pages sombres : le papier devient sombre, l'encre garde ses vraies couleurs.
   Seule exception : l'encre très foncée s'affiche claire (et inversement sur papier blanc),
   sinon elle serait invisible. inkDark vaut vrai seulement pendant l'affichage à l'écran. */
let inkDark = false;
const lumCache = new Map();
function lum(hex) {
  if (lumCache.has(hex)) return lumCache.get(hex);
  const [r, g, b] = [1, 3, 5].map(k => { const v = parseInt(hex.slice(k, k + 2), 16) / 255; return v <= 0.04 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b; lumCache.set(hex, L); return L;
}
const ink = c => inkDark ? (lum(c) < 0.03 ? '#f1f2f4' : c) : (lum(c) > 0.8 ? '#1d1e22' : c);
const onScreen = f => { inkDark = !!st.darkPages; try { f(); } finally { inkDark = false; } };
/* Courbe de Catmull-Rom : passe par tous les points du Pencil, sans angles, avec des sous-points serrés. */
function spline(p, step) {
  const n = p.length / 3, out = [];
  if (n < 2) return p.slice();
  for (let i = 0; i < n - 1; i++) {
    const a = Math.max(0, i - 1) * 3, b = i * 3, c = (i + 1) * 3, d = Math.min(n - 1, i + 2) * 3;
    const x0 = p[a], y0 = p[a + 1], x1 = p[b], y1 = p[b + 1], x2 = p[c], y2 = p[c + 1], x3 = p[d], y3 = p[d + 1];
    const k = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / step));
    for (let j = 0; j < k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t;
      out.push(
        0.5 * (2 * x1 + (x2 - x0) * t + (2 * x0 - 5 * x1 + 4 * x2 - x3) * t2 + (3 * x1 - x0 - 3 * x2 + x3) * t3),
        0.5 * (2 * y1 + (y2 - y0) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (3 * y1 - y0 - 3 * y2 + y3) * t3),
        p[b + 2] + (p[c + 2] - p[b + 2]) * t);
    }
  }
  out.push(p[n * 3 - 3], p[n * 3 - 2], p[n * 3 - 1]);
  return out;
}
/* Trait du stylo : une forme pleine (cercles reliés par leurs tangentes), dont l'épaisseur suit
   la pression en douceur. Plus de « marches » entre les segments comme avant. */
function drawStroke(x, s, dx = 0, dy = 0) {
  const p = s.p, n = p.length / 3;
  if (!n) return;
  x.lineCap = 'round'; x.lineJoin = 'round';
  if (s.t === 'hl') {
    const q = n > 2 ? spline(p, 2) : p, m = q.length / 3;
    x.save();
    x.globalAlpha = inkDark ? 0.52 : 0.4; x.globalCompositeOperation = inkDark ? 'source-over' : 'multiply';
    x.strokeStyle = s.c; x.lineWidth = s.s;
    x.beginPath(); x.moveTo(q[0] + dx, q[1] + dy);
    if (m === 1) x.lineTo(q[0] + dx + 0.1, q[1] + dy);
    for (let i = 1; i < m; i++) x.lineTo(q[i * 3] + dx, q[i * 3 + 1] + dy);
    x.stroke(); x.restore();
    return;
  }
  x.fillStyle = ink(s.c);
  const q = n > 1 ? spline(p, Math.max(0.3, s.s * 0.3)) : p, m = q.length / 3;
  // épaisseurs lissées (moyenne glissante) pour une pression sans à-coups
  const R = new Float32Array(m);
  for (let i = 0; i < m; i++) R[i] = s.s * pw(q[i * 3 + 2]) / 2;
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < m - 1; i++) R[i] = (R[i - 1] + 2 * R[i] + R[i + 1]) / 4;
  x.beginPath();
  for (let i = 0; i < m; i++) {
    const cx = q[i * 3] + dx, cy = q[i * 3 + 1] + dy, r = Math.max(0.15, R[i]);
    x.moveTo(cx + r, cy); x.arc(cx, cy, r, 0, Math.PI * 2);
    if (!i) continue;
    const ax = q[i * 3 - 3] + dx, ay = q[i * 3 - 2] + dy, ra = Math.max(0.15, R[i - 1]);
    const ddx = cx - ax, ddy = cy - ay, d = Math.hypot(ddx, ddy);
    if (d <= Math.abs(ra - r) + 1e-4) continue;
    const th = Math.atan2(ddy, ddx), be = Math.acos(clamp((ra - r) / d, -1, 1));
    const c1 = Math.cos(th + be), s1 = Math.sin(th + be), c2 = Math.cos(th - be), s2 = Math.sin(th - be);
    const P1x = ax + ra * c1, P1y = ay + ra * s1, P2x = cx + r * c1, P2y = cy + r * s1;
    const P3x = cx + r * c2, P3y = cy + r * s2, P4x = ax + ra * c2, P4y = ay + ra * s2;
    // même sens de rotation que les cercles, pour que tout se fonde en une seule forme
    const area = (P1x * P2y - P2x * P1y) + (P2x * P3y - P3x * P2y) + (P3x * P4y - P4x * P3y) + (P4x * P1y - P1x * P4y);
    if (area > 0) { x.moveTo(P1x, P1y); x.lineTo(P2x, P2y); x.lineTo(P3x, P3y); x.lineTo(P4x, P4y); }
    else { x.moveTo(P4x, P4y); x.lineTo(P3x, P3y); x.lineTo(P2x, P2y); x.lineTo(P1x, P1y); }
    x.closePath();
  }
  x.fill('nonzero');
}
function drawStrokes(x, list, hide) {
  for (const s of list) if (!hide || !hide.has(s.id)) drawStroke(x, s);
}
/* ---- écriture propre : blocs de texte en police manuscrite, alignés sur les lignes ---- */
const tctx = document.createElement('canvas').getContext('2d');
const tfont = s => `500 ${s}px ${TFONT}`;
function baseOff(s) {                 // position de la ligne de base dans une ligne de 32 (comme le CSS)
  tctx.font = tfont(s);
  const m = tctx.measureText('Hg');
  const A = m.fontBoundingBoxAscent || s * 0.8, D = m.fontBoundingBoxDescent || s * 0.25;
  return (LH - (A + D)) / 2 + A;
}
function wrapText(v, s, w) {
  tctx.font = tfont(s);
  const out = [];
  for (const para of String(v).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const tryL = line + word;
      if (line && /\S/.test(word) && tctx.measureText(tryL.trimEnd()).width > w) { out.push(line.trimEnd()); line = word.trimStart(); }
      else line = tryL;
      while (tctx.measureText(line).width > w && line.length > 1) {   // mot plus long que la ligne
        let k = line.length - 1; while (k > 1 && tctx.measureText(line.slice(0, k)).width > w) k--;
        out.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    out.push(line);
  }
  return out;
}
function textBox(t) { const n = wrapText(t.v, t.s, t.w).length; return [t.x, t.y, t.x + t.w, t.y + Math.max(1, n) * LH]; }
function drawText(x, t, dx = 0, dy = 0) {
  const lines = wrapText(t.v, t.s, t.w), bo = baseOff(t.s);
  x.save(); x.font = tfont(t.s); x.fillStyle = ink(t.c); x.textBaseline = 'alphabetic';
  lines.forEach((l, k) => x.fillText(l, t.x + dx, t.y + dy + k * LH + bo));
  x.restore();
}
function drawTexts(x, pg, hide, editing) {
  for (const t of pg.texts || []) if ((!hide || !hide.has(t.id)) && t.id !== editing) drawText(x, t);
}
function drawPattern(x, pg) {
  x.save();
  if (pg.bg === 'lines') {
    x.strokeStyle = '#c7d3e8'; x.lineWidth = 1; x.beginPath();
    for (let y = 15.5; y < pg.h; y += 32) { x.moveTo(0, y); x.lineTo(pg.w, y); }
    x.stroke();
  } else if (pg.bg === 'grid') {
    x.strokeStyle = '#dbe1ea'; x.lineWidth = 1; x.beginPath();
    for (let y = 0.5; y < pg.h; y += 19) { x.moveTo(0, y); x.lineTo(pg.w, y); }
    for (let v = 0.5; v < pg.w; v += 19) { x.moveTo(v, 0); x.lineTo(v, pg.h); }
    x.stroke();
  } else if (pg.bg === 'dots') {
    x.fillStyle = '#aab3c2';
    for (let y = 24; y < pg.h; y += 24) for (let v = 24; v < pg.w; v += 24) { x.beginPath(); x.arc(v, y, 1.4, 0, 7); x.fill(); }
  }
  x.restore();
}
async function renderPage(pg, scale) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(pg.w * scale)); c.height = Math.max(1, Math.round(pg.h * scale));
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.setTransform(c.width / pg.w, 0, 0, c.height / pg.h, 0, 0);
  if (pg.img) { const im = await loadImg(pg.img); if (im) x.drawImage(im, 0, 0, pg.w, pg.h); }
  else drawPattern(x, pg);
  drawStrokes(x, pg.strokes);
  drawTexts(x, pg);
  return c;
}
const toBlob = (c, type, q) => new Promise(res => c.toBlob(res, type, q));
const bbCache = new WeakMap();
function bbox(s) {
  let b = bbCache.get(s);
  if (b) return b;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < s.p.length; i += 3) {
    const x = s.p[i], y = s.p[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const m = s.s * (s.t === 'hl' ? 0.5 : 1);
  b = [x0 - m, y0 - m, x1 + m, y1 + m];
  bbCache.set(s, b);
  return b;
}

/* =============================================================
   BIBLIOTHÈQUE
   ============================================================= */
const grid = $('#nbGrid');
let notebooks = [];
const fmtDate = t => new Date(t).toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric' });

async function showLibrary() {
  $('#editor').hidden = true; $('#library').hidden = false;
  notebooks = (await DB.all('notebooks')).sort((a, b) => a.order - b.order);
  $('#libEmpty').hidden = notebooks.length > 0;
  grid.innerHTML = notebooks.map(n => `<div class="nb" data-id="${esc(n.id)}">
    <div class="cover" style="--c:${esc(n.color)}"><div class="thumb"></div><div class="lbl">${esc(n.name)}</div></div>
    <div class="nbinfo"><div><b>${esc(n.name)}</b><small>${n.pages.length} page${n.pages.length > 1 ? 's' : ''} · ${fmtDate(n.updated)}</small></div>
    <button class="icon more" aria-label="Options du carnet"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button></div></div>`).join('');
  for (const n of notebooks) {
    const pg = n.pages[0] && await DB.get('pages', n.pages[0]);
    const holder = grid.querySelector(`[data-id="${CSS.escape(n.id)}"] .thumb`);
    if (!pg || !holder) continue;
    const c = await renderPage(pg, 200 / pg.w);
    c.style.cssText = 'width:100%;height:100%;object-fit:cover;object-position:top;border-radius:3px';
    holder.append(c);
  }
}
grid.addEventListener('click', e => {
  const card = e.target.closest('.nb'); if (!card) return;
  const n = notebooks.find(x => x.id === card.dataset.id); if (!n) return;
  if (e.target.closest('.more')) return nbMenu(e.target.closest('.more'), n);
  openNotebook(n.id);
});
function nbMenu(anchor, n) {
  const i = notebooks.indexOf(n);
  const swap = async j => {
    const o = notebooks[j]; if (!o) return;
    [n.order, o.order] = [o.order, n.order];
    await DB.put('notebooks', n); await DB.put('notebooks', o); showLibrary();
  };
  showMenu(anchor, [
    { label: 'Ouvrir', act: () => openNotebook(n.id) },
    { label: 'Renommer', act: async () => { const v = await askText('Renommer le carnet', n.name, 'Renommer'); if (v) { n.name = v; await DB.put('notebooks', n); showLibrary(); } } },
    { label: 'Changer la couleur', act: async () => { const c = await pickColor(n.color); if (c) { n.color = c; await DB.put('notebooks', n); showLibrary(); } } },
    { label: 'Exporter en PDF', act: async () => exportPdf(n, await loadPages(n)) },
    { sep: 1 },
    { label: 'Déplacer vers la gauche', act: () => swap(i - 1) },
    { label: 'Déplacer vers la droite', act: () => swap(i + 1) },
    { sep: 1 },
    { label: 'Supprimer le carnet', danger: 1, act: async () => {
      if (await confirmBox('Supprimer « ' + n.name + ' » ?', 'Le carnet et toutes ses pages seront effacés de cet iPad. Impossible de revenir en arrière.', 'Supprimer')) {
        await deleteNotebook(n); showLibrary();
      } } }
  ]);
}
function pickColor(cur) {
  return modal(`<h2>Couleur de la couverture</h2><div class="dots">${COVERS.map(c => `<button style="--c:${c}" data-c="${c}" class="${c === cur ? 'on' : ''}" aria-label="Couleur"></button>`).join('')}</div>
    <div class="row"><button class="btn" data-x>Annuler</button></div>`, (b, close) => {
    b.querySelector('[data-x]').onclick = () => close(null);
    b.querySelectorAll('[data-c]').forEach(x => { x.onclick = () => close(x.dataset.c); });
  });
}
async function deleteNotebook(n) {
  for (const id of n.pages) {
    const pg = await DB.get('pages', id);
    if (pg && pg.img) await DB.del('blobs', pg.img);
    await DB.del('pages', id);
  }
  await DB.del('notebooks', n.id);
}
const loadPages = async n => (await Promise.all(n.pages.map(id => DB.get('pages', id)))).filter(Boolean);
const newPage = (nbId, bg) => ({ id: uid(), nb: nbId, w: PW, h: PH, bg: bg || 'blank', img: null, strokes: [], texts: [], title: '', rev: 0 });
async function createNotebook(name, color, bg, withPage = true) {
  const all = await DB.all('notebooks');
  const n = { id: uid(), name, color, bg, pages: [], created: Date.now(), updated: Date.now(), order: all.reduce((m, x) => Math.max(m, x.order), 0) + 1 };
  if (withPage) { const p = newPage(n.id, bg); await DB.put('pages', p); n.pages.push(p.id); }
  await DB.put('notebooks', n);
  return n;
}
$('#btnNewNb').onclick = async () => {
  let color = COVERS[Math.floor(Math.random() * COVERS.length)], bg = 'lines';
  const res = await modal(`<h2>Nouveau carnet</h2><input type="text" id="mIn" value="" placeholder="Nom du carnet (ex. Comptabilité générale)" autocomplete="off">
    <p>Couleur</p><div class="dots">${COVERS.map(c => `<button style="--c:${c}" data-c="${c}" class="${c === color ? 'on' : ''}" aria-label="Couleur"></button>`).join('')}</div>
    <p>Fond des pages</p><div class="choices">${BGS.map(([k, l]) => `<button data-b="${k}" class="${k === bg ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="row"><button class="btn" data-x>Annuler</button><button class="btn primary" data-ok>Créer</button></div>`, (b, close) => {
    b.querySelectorAll('[data-c]').forEach(x => { x.onclick = () => { color = x.dataset.c; b.querySelectorAll('[data-c]').forEach(y => y.classList.toggle('on', y === x)); }; });
    b.querySelectorAll('[data-b]').forEach(x => { x.onclick = () => { bg = x.dataset.b; b.querySelectorAll('[data-b]').forEach(y => y.classList.toggle('on', y === x)); }; });
    b.querySelector('[data-x]').onclick = () => close(null);
    b.querySelector('[data-ok]').onclick = () => close(b.querySelector('#mIn').value.trim() || 'Nouveau carnet');
  });
  if (!res) return;
  const n = await createNotebook(res, color, bg);
  openNotebook(n.id);
};
$('#btnImportNb').onclick = async () => {
  const f = await pickFile($('#fileIn')); if (!f) return;
  const n = await createNotebook(f.name.replace(/\.[^.]+$/, '') || 'Import', COVERS[Math.floor(Math.random() * COVERS.length)], 'blank', false);
  const added = await importFile(f, n.id);
  if (!added.length) { await deleteNotebook(n); return; }
  n.pages = added.map(p => p.id); await DB.put('notebooks', n);
  openNotebook(n.id);
};
$('#btnLibMore').onclick = e => showMenu(e.currentTarget, [
  { label: 'Pages sombres (fond noir)', check: st.darkPages, act: () => { toggleDark(); showLibrary(); } },
  { sep: 1 },
  { label: 'Sauvegarder tous mes carnets (fichier)', act: exportBackup },
  { label: 'Restaurer une sauvegarde', act: importBackup },
  { sep: 1 },
  { label: 'Aide', act: () => modal(`<h2>Aide</h2><p>Le Pencil écrit. Un doigt fait défiler, deux doigts zooment. Touche avec deux doigts pour annuler.</p>
    <p>Tes notes restent sur cet iPad, même sans internet. Pense à faire de temps en temps « Sauvegarder tous mes carnets » : si tu supprimes l'icône de Marge, les notes sont effacées avec elle.</p>
    <div class="row"><button class="btn primary" data-x>OK</button></div>`, (b, c) => { b.querySelector('[data-x]').onclick = () => c(); }) }
]);

/* ---------------- import PDF / image ---------------- */
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
async function importFile(file, nbId) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const out = [];
  const pr = progress(isPdf ? 'Import du PDF' : 'Import de l\'image');
  try {
    if (isPdf) {
      if (!window.pdfjsLib) throw new Error('Lecteur PDF absent');
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
      for (let i = 1; i <= doc.numPages; i++) {
        pr.set((i - 1) / doc.numPages, `Page ${i} sur ${doc.numPages}`);
        const page = await doc.getPage(i);
        const v1 = page.getViewport({ scale: 1 });
        const sc = Math.min(2000 / v1.width, Math.sqrt(6e6 / (v1.width * v1.height)));
        const vp = page.getViewport({ scale: sc });
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: x, viewport: vp }).promise;
        const blob = await toBlob(c, 'image/jpeg', 0.9);
        c.width = c.height = 0; page.cleanup();
        const p = newPage(nbId, 'blank');
        p.h = Math.round(PW * v1.height / v1.width); p.img = await putBlob(blob);
        await DB.put('pages', p); out.push(p);
      }
      doc.destroy();
    } else {
      const url = URL.createObjectURL(file), im = new Image();
      im.src = url;
      try { await im.decode(); } catch (e) { URL.revokeObjectURL(url); throw new Error('Image illisible'); }
      const sc = Math.min(1, 2000 / im.naturalWidth, Math.sqrt(6e6 / (im.naturalWidth * im.naturalHeight)));
      const c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * sc); c.height = Math.round(im.naturalHeight * sc);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      const blob = await toBlob(c, 'image/jpeg', 0.9); c.width = c.height = 0;
      const p = newPage(nbId, 'blank');
      p.h = Math.round(PW * im.naturalHeight / im.naturalWidth); p.img = await putBlob(blob);
      await DB.put('pages', p); out.push(p);
    }
    pr.close();
    toast(out.length + (out.length > 1 ? ' pages importées' : ' page importée'));
  } catch (e) {
    pr.close();
    console.error(e);
    toast('Import impossible : ' + (e.message || 'fichier non reconnu'), 4000);
  }
  return out;
}

/* ---------------- export PDF ---------------- */
async function exportPdf(n, list) {
  if (!window.PDFLib) return toast('Export PDF indisponible');
  const pr = progress('Création du PDF');
  try {
    const doc = await PDFLib.PDFDocument.create();
    doc.setTitle(n.name); doc.setCreator('Marge');
    for (let i = 0; i < list.length; i++) {
      pr.set(i / list.length, `Page ${i + 1} sur ${list.length}`);
      const pg = list[i];
      const c = await renderPage(pg, Math.min(2.5, Math.sqrt(MAXPX / (pg.w * pg.h))));
      const bytes = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.9)).arrayBuffer());
      c.width = c.height = 0;
      const img = await doc.embedJpg(bytes);
      const w = pg.w * 0.75, h = pg.h * 0.75;
      doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    }
    const out = await doc.save();
    pr.close();
    const name = (n.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'notes') + '.pdf';
    await offerFile(new File([out], name, { type: 'application/pdf' }), 'Ton PDF est prêt');
  } catch (e) {
    pr.close(); console.error(e); toast('Export impossible : ' + e.message, 4000);
  }
}

/* ---------------- sauvegarde complète ---------------- */
const b64 = buf => new Promise(res => {
  const fr = new FileReader();
  fr.onload = () => res(String(fr.result).split(',')[1] || '');
  fr.readAsDataURL(new Blob([buf]));
});
async function exportBackup() {
  const pr = progress('Sauvegarde');
  const nbs = await DB.all('notebooks'), pgs = await DB.all('pages'), blobs = await DB.all('blobs');
  const parts = ['{"app":"marge","v":1,"notebooks":', JSON.stringify(nbs), ',"pages":', JSON.stringify(pgs), ',"blobs":['];
  for (let i = 0; i < blobs.length; i++) {
    pr.set(i / Math.max(1, blobs.length), `Image ${i + 1} sur ${blobs.length}`);
    parts.push((i ? ',' : '') + JSON.stringify({ id: blobs[i].id, type: blobs[i].type, b64: await b64(blobs[i].data) }));
  }
  parts.push(']}');
  pr.close();
  const d = new Date(), pad = v => String(v).padStart(2, '0');
  await offerFile(new File(parts, `marge-sauvegarde-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`, { type: 'application/json' }), 'Sauvegarde prête');
}
async function importBackup() {
  const f = await pickFile($('#backupIn')); if (!f) return;
  const pr = progress('Restauration');
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'marge') throw new Error('ce fichier n\'est pas une sauvegarde Marge');
    for (let i = 0; i < data.blobs.length; i++) {
      pr.set(i / data.blobs.length, 'Images…');
      const b = data.blobs[i], bin = atob(b.b64), u = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
      await DB.put('blobs', { id: b.id, type: b.type, data: u.buffer });
    }
    for (const p of data.pages) await DB.put('pages', p);
    for (const n of data.notebooks) await DB.put('notebooks', n);
    pr.close(); toast(data.notebooks.length + ' carnet(s) restauré(s)'); showLibrary();
  } catch (e) { pr.close(); toast('Restauration impossible : ' + e.message, 4000); }
}

/* =============================================================
   ÉDITEUR
   ============================================================= */
const vp = $('#viewport'), world = $('#world'), live = $('#live'), lctx = live.getContext('2d');
let nb = null, pages = [], layout = [], worldW = PW, worldH = PH;
let view = { x: 0, y: 0, z: 1 }, fitZ = 1, vpW = 0, vpH = 0, dpr = 1, vpRect = { left: 0, top: 0 };
let undoS = [], redoS = [], sel = null, act = null, hideIds = null, curIdx = 0, tedit = null;
const els = new Map();     // id de page -> { el, img, url, cv, r }

async function openNotebook(id) {
  nb = await DB.get('notebooks', id);
  if (!nb) return showLibrary();
  pages = await loadPages(nb);
  if (!pages.length) { const p = newPage(nb.id, nb.bg); await DB.put('pages', p); pages = [p]; nb.pages = [p.id]; await DB.put('notebooks', nb); }
  undoS = []; redoS = []; sel = null; act = null;
  $('#library').hidden = true; $('#editor').hidden = false; $('#panel').hidden = true;
  $('#nbTitle').textContent = nb.name;
  renderToolbar(); measure(); buildWorld();
  view.z = fitZ; view.x = (vpW - worldW * fitZ) / 2; view.y = 0;
  applyView(); updUndo();
}
async function closeEditor() {
  commitText(); ruler.on = false; drawRuler();
  Object.values(wins).forEach(w => { w.hidden = true; });
  await flushSaves();
  for (const e of els.values()) freeEl(e);
  els.clear(); world.innerHTML = ''; nb = null; pages = [];
  showLibrary();
}
$('#btnBack').onclick = closeEditor;

function measure() {
  const r = vp.getBoundingClientRect();
  vpW = r.width; vpH = r.height; vpRect = r; dpr = window.devicePixelRatio || 1;
  live.width = Math.round(vpW * dpr); live.height = Math.round(vpH * dpr);
  fitZ = Math.min((vpW - 32) / worldW, 2.2);
}
const onResize = () => {
  if (!nb) return;
  const cx = (vpW / 2 - view.x) / view.z, cy = (vpH / 2 - view.y) / view.z;
  measure(); view.x = vpW / 2 - cx * view.z; view.y = vpH / 2 - cy * view.z;
  applyView(); scheduleLive();
};
addEventListener('resize', onResize);
if (window.ResizeObserver) new ResizeObserver(() => { const r = vp.getBoundingClientRect(); if (Math.abs(r.width - vpW) > 1 || Math.abs(r.height - vpH) > 1 || Math.abs(r.top - vpRect.top) > 1) onResize(); }).observe(vp);

function layoutPages() {
  worldW = Math.max(PW, ...pages.map(p => p.w));
  let y = GAP;
  layout = pages.map(p => { const L = { x: (worldW - p.w) / 2, y, w: p.w, h: p.h }; y += p.h + GAP; return L; });
  worldH = y;
}
function freeEl(e) {
  if (e.cv) { e.cv.width = e.cv.height = 0; e.cv.remove(); e.cv = null; }
  if (e.img) { e.img.remove(); e.img = null; }
  if (e.url) { URL.revokeObjectURL(e.url); e.url = null; }
}
function buildWorld() {
  for (const e of els.values()) freeEl(e);
  els.clear(); world.innerHTML = '';
  layoutPages();
  pages.forEach((p, i) => {
    const L = layout[i], el = document.createElement('div');
    el.className = 'page' + (p.img ? '' : ' bg-' + p.bg);
    el.style.cssText = `left:${L.x * view.z}px;top:${L.y * view.z}px;width:${L.w * view.z}px;height:${L.h * view.z}px`;
    world.append(el);
    els.set(p.id, { el, img: null, url: null, cv: null, r: 0, loading: false });
  });
  fitZ = Math.min((vpW - 32) / worldW, 2.2);
  applyView.z = null;
}
function clampView() {
  const cw = worldW * view.z, ch = worldH * view.z;
  view.x = cw <= vpW ? (vpW - cw) / 2 : clamp(view.x, vpW - cw - 24, 24);
  view.y = clamp(view.y, Math.min(0, vpH - ch - vpH * 0.3), vpH * 0.3);
}
let resTimer = 0, visQueued = false;
function applyView() {
  clampView();
  // Pas de scale() CSS : Safari étirerait une image figée de la page (flou). Chaque page est
  // placée et dimensionnée en vrais pixels, puis son canevas est redessiné à la bonne résolution.
  world.style.transform = `translate(${view.x}px,${view.y}px)`;
  const z = view.z;
  if (z !== applyView.z || layout !== applyView.L) {
    applyView.z = z; applyView.L = layout;
    world.style.setProperty('--z', z);
    pages.forEach((p, i) => {
      const e = els.get(p.id), L = layout[i]; if (!e) return;
      const st2 = e.el.style;
      st2.left = L.x * z + 'px'; st2.top = L.y * z + 'px'; st2.width = L.w * z + 'px'; st2.height = L.h * z + 'px';
    });
  }
  if (!visQueued) { visQueued = true; requestAnimationFrame(() => { visQueued = false; updateVisible(false); }); }
  clearTimeout(resTimer); resTimer = setTimeout(() => updateVisible(true), 160);
  if (sel || act) scheduleLive();
  if (tedit) placeTa();
  if (ruler.on && ruler.z !== view.z) { ruler.z = view.z; drawRuler(); }
}
function wantRes() { return Math.max(0.5, Math.round(view.z * dpr * 4) / 4); }
/* Zone de la page à dessiner : toute la page si la mémoire le permet, sinon seulement la partie
   visible (avec une marge) en pleine résolution — c'est ce qui garde l'écriture nette en zoomant. */
function wantRegion(i, r) {
  const p = pages[i], L = layout[i];
  if (p.w * p.h * r * r <= MAXPX) return [0, 0, p.w, p.h];
  const vw = vpW / view.z, vh = vpH / view.z, x0 = -view.x / view.z - L.x, y0 = -view.y / view.z - L.y;
  const m = 0.35;
  return [clamp(x0 - vw * m, 0, p.w), clamp(y0 - vh * m, 0, p.h), clamp(x0 + vw * (1 + m), 0, p.w), clamp(y0 + vh * (1 + m), 0, p.h)];
}
function covers(reg, i) {
  const p = pages[i], L = layout[i], x0 = -view.x / view.z - L.x, y0 = -view.y / view.z - L.y;
  const a = [clamp(x0, 0, p.w), clamp(y0, 0, p.h), clamp(x0 + vpW / view.z, 0, p.w), clamp(y0 + vpH / view.z, 0, p.h)];
  return a[0] >= reg[0] - 0.5 && a[1] >= reg[1] - 0.5 && a[2] <= reg[2] + 0.5 && a[3] <= reg[3] + 0.5;
}
function pageCtx(e, p) {
  const x = e.cv.getContext('2d'), g = e.reg || [0, 0, p.w, p.h];
  x.setTransform(e.cv.width / (g[2] - g[0]), 0, 0, e.cv.height / (g[3] - g[1]), -g[0] * e.cv.width / (g[2] - g[0]), -g[1] * e.cv.height / (g[3] - g[1]));
  return x;
}
function updateVisible(rescale) {
  if (!nb) return;
  const top = -view.y / view.z, bot = (vpH - view.y) / view.z, h = bot - top;
  let best = 0, bd = 1e12;
  const mid = (top + bot) / 2;
  pages.forEach((p, i) => {
    const L = layout[i], e = els.get(p.id); if (!e) return;
    const vis = L.y + L.h > top - h * 0.5 && L.y < bot + h * 0.5;
    const near = L.y + L.h > top - h * 3 && L.y < bot + h * 3;
    const d = Math.abs(L.y + L.h / 2 - mid); if (d < bd) { bd = d; best = i; }
    if (vis) {
      const r = wantRes();
      if (!e.cv) {
        e.cv = document.createElement('canvas'); e.el.append(e.cv); e.r = 0;
      }
      if (!e.r || (rescale && (Math.abs(r - e.r) / e.r > 0.2 || (e.part && !covers(e.reg, i))))) { e.r = r; redrawPage(i); }
    } else if (e.cv) { e.cv.width = e.cv.height = 0; e.cv.remove(); e.cv = null; e.r = 0; }
    if (p.img) {
      if (near && !e.img && !e.loading) {
        e.loading = true;
        blobUrl(p.img).then(u => {
          e.loading = false;
          if (!u || !els.has(p.id) || els.get(p.id) !== e) { if (u) URL.revokeObjectURL(u); return; }
          e.url = u; e.img = new Image(); e.img.decoding = 'async'; e.img.src = u; e.el.prepend(e.img);
        });
      } else if (!near && e.img) { e.img.remove(); e.img = null; URL.revokeObjectURL(e.url); e.url = null; }
    }
  });
  curIdx = best;
  const ind = $('#pageInd');
  ind.textContent = `Page ${best + 1} / ${pages.length}`;
  $('#lockTxt').textContent = `${best + 1} / ${pages.length}`;
  ind.style.opacity = 1; clearTimeout(ind.t); ind.t = setTimeout(() => { ind.style.opacity = 0; }, 1500);
}
function redrawPage(i) {
  const p = pages[i], e = p && els.get(p.id);
  if (!e || !e.cv) return;
  const g = wantRegion(i, e.r), gw = Math.max(1, g[2] - g[0]), gh = Math.max(1, g[3] - g[1]);
  let r = e.r; if (gw * gh * r * r > MAXPX) r = Math.sqrt(MAXPX / (gw * gh));
  e.reg = g; e.part = gw < p.w - 0.5 || gh < p.h - 0.5;
  const W = Math.max(1, Math.round(gw * r)), H = Math.max(1, Math.round(gh * r));
  if (e.cv.width !== W || e.cv.height !== H) { e.cv.width = W; e.cv.height = H; }
  Object.assign(e.cv.style, { inset: 'auto', left: g[0] / p.w * 100 + '%', top: g[1] / p.h * 100 + '%', width: gw / p.w * 100 + '%', height: gh / p.h * 100 + '%' });
  const x = e.cv.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
  pageCtx(e, p);
  onScreen(() => {
    drawStrokes(x, p.strokes, sel && sel.i === i ? hideIds : null);
    drawTexts(x, p, sel && sel.i === i && hideIds ? sel.tids : null, tedit && tedit.pg === p.id ? tedit.t.id : null);
  });
}
/* ---------------- écriture propre (Griffonner / Scribble d'iPadOS) ----------------
   Le Pencil écrit dans un vrai champ de texte : l'iPad reconnaît l'écriture (même hors ligne),
   puis Marge l'affiche en police manuscrite, bien droite sur les lignes. */
const ta = document.createElement('textarea');
ta.id = 'tedit'; ta.hidden = true;
ta.setAttribute('lang', 'fr'); ta.setAttribute('spellcheck', 'true'); ta.setAttribute('autocorrect', 'on');
ta.setAttribute('autocapitalize', 'sentences'); ta.setAttribute('aria-label', 'Texte'); ta.placeholder = 'Écris ici avec le Pencil — des mots entiers, en grand';
$('#editor').append(ta);
const clone = o => o && JSON.parse(JSON.stringify(o));
function placeTa() {
  if (!tedit) return;
  const i = pages.findIndex(p => p.id === tedit.pg); if (i < 0) return;
  const L = layout[i], t = tedit.t, z = view.z;
  const n = Math.max(1, wrapText(ta.value || ' ', t.s, t.w).length);
  // Grande zone d'écriture autour du texte : la main a de la place, et Griffonner voit toute la lettre
  // (une lettre qui dépasse du cadre est mal reconnue : un L coupé ressemble à un C).
  const lh = LH * z, padT = Math.max(70, lh * 2), padB = Math.max(150, lh * 4), padL = 28;
  Object.assign(ta.style, {
    left: (vpRect.left + view.x + (L.x + t.x) * z - padL) + 'px', top: (vpRect.top + view.y + (L.y + t.y) * z - padT) + 'px',
    width: (t.w * z + padL + 12) + 'px', height: (n * lh + padT + padB) + 'px',
    paddingTop: padT + 'px', paddingBottom: padB + 'px', paddingLeft: padL + 'px', paddingRight: '12px',
    fontSize: (t.s * z) + 'px', lineHeight: lh + 'px', color: st.darkPages ? (lum(t.c) < 0.03 ? '#f1f2f4' : t.c) : t.c
  });
}
function hitText(p, px, py) {
  const T = p.texts || [];
  for (let k = T.length - 1; k >= 0; k--) { const b = textBox(T[k]); if (px >= b[0] - 6 && px <= b[2] + 6 && py >= b[1] && py <= b[3]) return T[k]; }
  return null;
}
function openText(i, px, py) {
  commitText();
  const p = pages[i]; p.texts = p.texts || [];
  let t = hitText(p, px, py), before = clone(t);
  if (!t) {
    const k = Math.max(1, Math.ceil((py - 15.5) / LH));               // ligne du papier juste sous le Pencil
    const s = SIZES.text[st.size.text];
    const x = clamp(px - 4, 16, p.w - 140);
    t = { id: uid(), x: r2(x), y: r2(15.5 + k * LH - baseOff(s)), w: r2(p.w - x - 24), s, c: st.color.text, v: '' };
    p.texts.push(t);
  }
  tedit = { pg: p.id, t, before };
  ta.value = t.v; ta.hidden = false; placeTa(); redrawPage(i);
  // faire défiler pour que tout le cadre d'écriture soit visible
  const b = ta.getBoundingClientRect(), vr = vp.getBoundingClientRect();
  if (b.bottom > vr.bottom - 8 || b.top < vr.top + 8) {
    view.y -= b.bottom > vr.bottom - 8 ? Math.min(b.bottom - vr.bottom + 8, b.top - vr.top - 8) : b.top - vr.top - 8;
    applyView();
  }
  ta.focus({ preventScroll: true });
}
function commitText() {
  if (!tedit) return;
  const { pg, t, before } = tedit; tedit = null;
  ta.hidden = true; ta.blur();
  const i = pages.findIndex(p => p.id === pg); if (i < 0) return;
  const p = pages[i];
  t.v = ta.value.replace(/\s+$/, '');
  if (!t.v) p.texts = p.texts.filter(x => x.id !== t.id);
  const after = t.v ? clone(t) : null;
  if (JSON.stringify(before) !== JSON.stringify(after)) { pushOp({ t: 'text', pg, before, after }); savePage(p); }
  redrawPage(i);
}
ta.addEventListener('input', () => { if (tedit) { tedit.t.v = ta.value; placeTa(); } });
ta.addEventListener('blur', () => setTimeout(() => { if (tedit && document.activeElement !== ta) commitText(); }, 150));
ta.addEventListener('keydown', e => { if (e.key === 'Escape') commitText(); });
function setTextState(p, id, obj) {
  p.texts = p.texts || [];
  const k = p.texts.findIndex(x => x.id === id);
  if (!obj) { if (k >= 0) p.texts.splice(k, 1); }
  else if (k >= 0) p.texts[k] = clone(obj); else p.texts.push(clone(obj));
}
function toggleNeat() {
  commitText();
  if (st.tool === 'text') { st.tool = st.prevTool || 'pen'; toast('Écriture propre désactivée : le Pencil dessine à nouveau'); }
  else { st.prevTool = st.tool; st.tool = 'text'; clearSel(); toast('Écriture propre : touche une ligne, puis écris des mots entiers, en grand, dans le cadre bleu', 4500); }
  renderToolbar(); savePrefs();
}

function goToPage(i) {
  if (!layout[i]) return;
  view.y = -layout[i].y * view.z + 12; applyView();
}

/* ---------------- sauvegarde automatique ---------------- */
const saveTimers = new Map();
function savePage(p) {
  p.rev = (p.rev || 0) + 1;
  clearTimeout(saveTimers.get(p.id));
  saveTimers.set(p.id, setTimeout(() => { saveTimers.delete(p.id); DB.put('pages', p); }, 400));
  touchNb();
}
function touchNb() {
  if (!nb) return;
  nb.updated = Date.now();
  clearTimeout(touchNb.t); const n = nb;
  touchNb.t = setTimeout(() => DB.put('notebooks', n), 400);
}
async function flushSaves() {
  for (const [id, t] of saveTimers) { clearTimeout(t); const p = pages.find(x => x.id === id); if (p) await DB.put('pages', p); }
  saveTimers.clear();
  if (nb) { clearTimeout(touchNb.t); await DB.put('notebooks', nb); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSaves(); });
addEventListener('pagehide', flushSaves);

/* ---------------- barre d'outils ---------------- */
function renderToolbar() {
  const t = st.tool;
  const cols = pal(t);
  $('#colors').style.visibility = cols ? '' : 'hidden';
  if (cols || !$('#colors').children.length) {      // outil sans couleur : on garde la place (barre de hauteur fixe)
    const k = cols ? t : 'pen';
    $('#colors').innerHTML = pal(k).map(c => `<button class="sw" data-c="${c}" style="--c:${st.darkPages && lum(c) < 0.03 ? '#f1f2f4' : c}" aria-label="Couleur"><i></i></button>`).join('') +
      `<label class="sw custom" style="--c:${st.custom[k]}" aria-label="Autre couleur"><i></i><input type="color" value="${st.custom[k]}"></label>`;
    const inp = $('#colors input');
    inp.addEventListener('click', () => { st.color[t] = st.custom[t]; markToolbar(); savePrefs(); });
    inp.addEventListener('input', () => { st.custom[t] = st.color[t] = inp.value; inp.parentNode.style.setProperty('--c', inp.value); markToolbar(); savePrefs(); });
  }
  const dots = SIZEDOTS[t];
  $('#sizes').style.visibility = dots ? '' : 'hidden';
  const seps = document.querySelectorAll('#tools .sep');
  seps[0].style.visibility = !cols && !dots ? 'hidden' : ''; seps[1].style.visibility = !(cols && dots) ? 'hidden' : '';
  if (dots || !$('#sizes').children.length) $('#sizes').innerHTML = (dots || SIZEDOTS.pen).map((d, i) => `<button class="sz" data-s="${i}" aria-label="Épaisseur ${i + 1}"><i style="width:${d}px;height:${d}px"></i></button>`).join('');
  markToolbar();
}
function markToolbar() {
  const t = st.tool;
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  document.querySelectorAll('#colors .sw[data-c]').forEach(b => b.classList.toggle('on', b.dataset.c === st.color[t]));
  const cu = $('#colors .custom'); if (cu) cu.classList.toggle('on', !pal(t).includes(st.color[t]));
  document.querySelectorAll('#sizes .sz').forEach(b => b.classList.toggle('on', +b.dataset.s === st.size[t]));
}
$('#tools').addEventListener('click', e => {
  const tb = e.target.closest('.tool'), sw = e.target.closest('.sw[data-c]'), sz = e.target.closest('.sz');
  if (tb && tb.dataset.tool === 'text') return toggleNeat();
  if (tb) { commitText(); st.tool = tb.dataset.tool; if (st.tool !== 'lasso') clearSel(); renderToolbar(); }
  else if (sw) { st.color[st.tool] = sw.dataset.c; markToolbar(); restyleText(); }
  else if (sz) { st.size[st.tool] = +sz.dataset.s; markToolbar(); restyleText(); }
  else return;
  savePrefs();
});
function restyleText() {           // changer couleur/taille pendant qu'on écrit un bloc
  if (!tedit || st.tool !== 'text') return;
  const t = tedit.t, base = t.y + baseOff(t.s);
  t.c = st.color.text; t.s = SIZES.text[st.size.text]; t.y = r2(base - baseOff(t.s));
  placeTa(); ta.focus({ preventScroll: true });
}
$('#toolbar').addEventListener('mousedown', e => { if (tedit && !e.target.closest('input')) e.preventDefault(); });
$('#btnUndo').onclick = () => doUndo();
$('#btnRedo').onclick = () => doRedo();
$('#btnExport').onclick = async () => { await flushSaves(); exportPdf(nb, pages); };
$('#btnAdd').onclick = e => showMenu(e.currentTarget, [
  { label: 'Nouvelle page après celle-ci', act: () => addPage(curIdx + 1) },
  { label: 'Nouvelle page à la fin', act: () => addPage(pages.length) },
  { sep: 1 },
  { label: 'Importer un PDF (slides…)', act: () => importInto() },
  { label: 'Importer une image ou une photo', act: () => importInto() }
]);
$('#btnEdMore').onclick = e => {
  const p = pages[curIdx];
  const items = [
    { label: 'Pages sombres (fond noir)', check: st.darkPages, act: toggleDark },
    { label: 'Gomme : effacer des traits entiers', check: st.eraseWhole, act: () => { st.eraseWhole = !st.eraseWhole; savePrefs(); toast(st.eraseWhole ? 'La gomme efface le trait entier qu\'elle touche' : 'La gomme efface seulement là où tu passes', 3000); } },
    { label: 'Dessiner aussi avec le doigt', check: st.fingerDraw, act: () => { st.fingerDraw = !st.fingerDraw; savePrefs(); toast(st.fingerDraw ? 'Un doigt dessine, deux doigts défilent et zooment' : 'Seul le Pencil dessine'); } },
    { label: 'Renommer le carnet', act: async () => { const v = await askText('Renommer le carnet', nb.name, 'Renommer'); if (v) { nb.name = v; $('#nbTitle').textContent = v; touchNb(); } } },
    { label: 'Exporter cette page en PDF', act: async () => { await flushSaves(); exportPdf({ name: nb.name + ' - page ' + (curIdx + 1) }, [p]); } }
  ];
  if (p && !p.img) {
    items.push({ sep: 1 });
    BGS.forEach(([k, l]) => items.push({ label: 'Fond de cette page : ' + l, check: p.bg === k, act: () => setBg(curIdx, k) }));
  }
  showMenu(e.currentTarget, items);
};
document.addEventListener('keydown', e => {
  if (!nb || e.target.closest('input')) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
});

/* ---------------- gestion des pages ---------------- */
async function addPage(at, bg) {
  const p = newPage(nb.id, bg || (pages[curIdx] && !pages[curIdx].img ? pages[curIdx].bg : nb.bg) || 'blank');
  await DB.put('pages', p);
  pages.splice(at, 0, p); await commitOrder();
  goToPage(at); return p;
}
async function importInto() {
  const f = await pickFile($('#fileIn')); if (!f) return;
  const added = await importFile(f, nb.id); if (!added.length) return;
  const at = Math.min(curIdx + 1, pages.length);
  pages.splice(at, 0, ...added); await commitOrder(); goToPage(at);
}
async function commitOrder() {
  nb.pages = pages.map(p => p.id); touchNb(); await DB.put('notebooks', nb);
  clearSel(); buildWorld(); applyView();
  if (!$('#panel').hidden) renderPanel();
}
function setBg(i, k) { const p = pages[i]; p.bg = k; savePage(p); els.get(p.id).el.className = 'page bg-' + k; if (!$('#panel').hidden) renderPanel(); }
async function deletePage(i) {
  const p = pages[i];
  if (!await confirmBox(`Supprimer la page ${i + 1} ?`, 'Cette page et tout ce qui est écrit dessus seront effacés.', 'Supprimer')) return;
  pages.splice(i, 1);
  clearTimeout(saveTimers.get(p.id)); saveTimers.delete(p.id);
  await DB.del('pages', p.id); if (p.img) await DB.del('blobs', p.img);
  undoS = undoS.filter(o => !opTouches(o, p.id)); redoS = redoS.filter(o => !opTouches(o, p.id)); updUndo();
  if (!pages.length) { const np = newPage(nb.id, nb.bg); await DB.put('pages', np); pages.push(np); }
  await commitOrder();
}
async function duplicatePage(i) {
  const p = pages[i], c = JSON.parse(JSON.stringify(p));
  c.id = uid(); c.rev = 0;
  if (p.img) { const b = await DB.get('blobs', p.img); c.img = uid(); await DB.put('blobs', { id: c.img, type: b.type, data: b.data }); }
  await DB.put('pages', c); pages.splice(i + 1, 0, c); await commitOrder();
}
const thumbs = new Map();
async function renderPanel() {
  const ol = $('#pageList');
  ol.innerHTML = pages.map((p, i) => `<li data-i="${i}" class="${i === curIdx ? 'cur' : ''}"><span class="th"></span>
    <div class="pmeta"><b>Page ${i + 1}</b><small>${esc(p.title || (p.img ? 'Document importé' : BGNAME[p.bg]))}</small></div>
    <div class="pbtns"><button class="icon" data-a="up" aria-label="Monter" ${i ? '' : 'disabled'}><svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <button class="icon" data-a="down" aria-label="Descendre" ${i < pages.length - 1 ? '' : 'disabled'}><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
    <button class="icon" data-a="more" aria-label="Options de la page"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button></li>`).join('');
  const list = pages.slice();
  for (let i = 0; i < list.length; i++) {
    const p = list[i]; if (pages !== list && !pages.includes(p)) return;
    let t = thumbs.get(p.id);
    if (!t || t.rev !== p.rev) { t = { rev: p.rev, c: await renderPage(p, 96 * 2 / p.w) }; thumbs.set(p.id, t); }
    const holder = ol.querySelector(`li[data-i="${i}"] .th`);
    if (holder && pages[i] === p) holder.replaceWith(t.c);
  }
}
$('#btnPages').onclick = () => { const pn = $('#panel'); pn.hidden = !pn.hidden; if (!pn.hidden) renderPanel(); };
$('#panelClose').onclick = () => { $('#panel').hidden = true; };
$('#panelAdd').onclick = () => addPage(pages.length);
$('#pageList').addEventListener('click', async e => {
  const li = e.target.closest('li'); if (!li) return;
  const i = +li.dataset.i, b = e.target.closest('[data-a]');
  if (!b) { goToPage(i); if (innerWidth < 800) $('#panel').hidden = true; else renderPanel(); return; }
  const a = b.dataset.a;
  if (a === 'up' && i > 0) { [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]]; await commitOrder(); }
  else if (a === 'down' && i < pages.length - 1) { [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]]; await commitOrder(); }
  else if (a === 'more') {
    const p = pages[i], items = [
      { label: 'Aller à cette page', act: () => goToPage(i) },
      { label: 'Renommer la page', act: async () => { const v = await askText('Nom de la page', p.title || 'Page ' + (i + 1), 'Renommer'); if (v) { p.title = v; savePage(p); renderPanel(); } } },
      { label: 'Dupliquer la page', act: () => duplicatePage(i) },
      { label: 'Insérer une page vierge après', act: () => addPage(i + 1) }
    ];
    if (!p.img) { items.push({ sep: 1 }); BGS.forEach(([k, l]) => items.push({ label: 'Fond : ' + l, check: p.bg === k, act: () => setBg(i, k) })); }
    items.push({ sep: 1 }, { label: 'Supprimer la page', danger: 1, act: () => deletePage(i) });
    showMenu(b, items);
  }
});

/* ---------------- annuler / rétablir ---------------- */
const opTouches = (o, id) => o.t === 'multi' ? o.ops.some(x => x.pg === id) : o.pg === id;
function pushOp(o) { undoS.push(o); if (undoS.length > 300) undoS.shift(); redoS = []; updUndo(); }
function updUndo() { $('#btnUndo').disabled = !undoS.length; $('#btnRedo').disabled = !redoS.length; }
function applyOp(o, dir) {
  if (o.t === 'multi') { (dir > 0 ? o.ops : o.ops.slice().reverse()).forEach(x => applyOp(x, dir)); return; }
  const i = pages.findIndex(p => p.id === o.pg); if (i < 0) return;
  const p = pages[i], S = p.strokes;
  const removeIds = ids => { const set = new Set(ids); p.strokes = S.filter(s => !set.has(s.id)); };
  if (o.t === 'add') { if (dir > 0) S.push(...o.sts); else removeIds(o.sts.map(s => s.id)); }
  else if (o.t === 'erase') {
    if (dir > 0) removeIds(o.items.map(x => x.st.id));
    else for (let k = o.items.length - 1; k >= 0; k--) S.splice(o.items[k].i, 0, o.items[k].st);
  } else if (o.t === 'move') {
    const set = new Set(o.ids), dx = o.dx * dir, dy = o.dy * dir;
    for (const s of S) if (set.has(s.id)) { for (let k = 0; k < s.p.length; k += 3) { s.p[k] = r2(s.p[k] + dx); s.p[k + 1] = r2(s.p[k + 1] + dy); } bbCache.delete(s); }
    const tset = new Set(o.tids || []);
    for (const t of p.texts || []) if (tset.has(t.id)) { t.x = r2(t.x + dx); t.y = r2(t.y + dy); }
  } else if (o.t === 'split') {          // gomme précise : un trait remplacé par ses morceaux restants
    if (dir > 0) for (const it of o.items) S.splice(it.i, 1, ...it.pieces);
    else for (let k = o.items.length - 1; k >= 0; k--) { const it = o.items[k]; S.splice(it.i, it.pieces.length, it.st); }
  } else if (o.t === 'text') {
    const obj = dir > 0 ? o.after : o.before, id = (o.after || o.before).id;
    setTextState(p, id, obj);
  }
  redrawPage(i); savePage(p);
}
function doUndo() { const o = undoS.pop(); if (!o) return; clearSel(); applyOp(o, -1); redoS.push(o); updUndo(); }
function doRedo() { const o = redoS.pop(); if (!o) return; clearSel(); applyOp(o, 1); undoS.push(o); updUndo(); }

/* ---------------- sélection (lasso) ---------------- */
function clearSel() {
  if (!sel) return;
  const i = sel.i; sel = null; hideIds = null; $('#selbar').hidden = true; redrawPage(i); scheduleLive();
}
function inPoly(x, y, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function finishLasso(i, poly) {
  if (poly.length < 6) return;
  const p = pages[i], ids = new Set();
  let box = [1e9, 1e9, -1e9, -1e9];
  for (const s of p.strokes) {
    const n = s.p.length / 3, step = Math.max(1, Math.floor(n / 24));
    let tot = 0, inn = 0;
    for (let k = 0; k < n; k += step) { tot++; if (inPoly(s.p[k * 3], s.p[k * 3 + 1], poly)) inn++; }
    if (inn / tot >= 0.5) {
      ids.add(s.id); const b = bbox(s);
      box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
    }
  }
  const tids = new Set();
  for (const t of p.texts || []) {
    const b = textBox(t);
    if (inPoly((b[0] + Math.min(b[2], b[0] + measureW(t))) / 2, (b[1] + b[3]) / 2, poly)) {
      tids.add(t.id); b[2] = b[0] + measureW(t);
      box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
    }
  }
  if (ids.size || tids.size) sel = { i, ids, tids, box };
}
function measureW(t) {                  // largeur réellement écrite (pas toute la ligne)
  tctx.font = tfont(t.s);
  return Math.min(t.w, Math.max(20, ...wrapText(t.v, t.s, t.w).map(l => tctx.measureText(l).width)));
}
function selStrokes() { return sel ? pages[sel.i].strokes.filter(s => sel.ids.has(s.id)) : []; }
function selTexts() { return sel ? (pages[sel.i].texts || []).filter(t => sel.tids.has(t.id)) : []; }
$('#selDelete').onclick = () => {
  if (!sel) return;
  const p = pages[sel.i], items = [], ops = [];
  for (let k = p.strokes.length - 1; k >= 0; k--) if (sel.ids.has(p.strokes[k].id)) { items.push({ st: p.strokes[k], i: k }); p.strokes.splice(k, 1); }
  if (items.length) ops.push({ t: 'erase', pg: p.id, items });
  for (const t of selTexts()) { ops.push({ t: 'text', pg: p.id, before: clone(t), after: null }); setTextState(p, t.id, null); }
  pushOp(ops.length === 1 ? ops[0] : { t: 'multi', ops }); savePage(p); clearSel();
};
$('#selDup').onclick = () => {
  if (!sel) return;
  const p = pages[sel.i], copies = selStrokes().map(s => ({ ...s, id: uid(), p: s.p.map((v, k) => k % 3 === 2 ? v : r2(v + 20)) }));
  const tcopies = selTexts().map(t => ({ ...t, id: uid(), x: r2(t.x + 20), y: r2(t.y + LH) }));
  const ops = [];
  if (copies.length) { p.strokes.push(...copies); ops.push({ t: 'add', pg: p.id, sts: copies }); }
  for (const t of tcopies) { setTextState(p, t.id, t); ops.push({ t: 'text', pg: p.id, before: null, after: clone(t) }); }
  pushOp(ops.length === 1 ? ops[0] : { t: 'multi', ops }); savePage(p);
  const i = sel.i, b = sel.box;
  sel = { i, ids: new Set(copies.map(s => s.id)), tids: new Set(tcopies.map(t => t.id)), box: [b[0] + 20, b[1] + (tcopies.length ? LH : 20), b[2] + 20, b[3] + (tcopies.length ? LH : 20)] };
  redrawPage(i); scheduleLive();
};

/* ---------------- canevas de tracé en direct ---------------- */
let liveQueued = false;
function scheduleLive() { if (!liveQueued) { liveQueued = true; requestAnimationFrame(drawLive); } }
function pageTf(i) {
  const L = layout[i], z = view.z;
  lctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (view.x + L.x * z), dpr * (view.y + L.y * z));
}
function drawLive() { onScreen(drawLive0); }
function drawLive0() {
  liveQueued = false;
  lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, live.width, live.height);
  const bar = $('#selbar');
  if (act && act.type === 'draw' && act.pts.length) {
    pageTf(act.i);
    let pts = act.pts;
    if (act.raw || act.pred) { pts = pts.slice(); const pr = pts[pts.length - 1]; if (act.raw) pts.push(act.raw[0], act.raw[1], pr); if (act.pred) for (const q of act.pred) pts.push(q[0], q[1], pr); }
    drawStroke(lctx, { t: act.t, c: act.c, s: act.s, p: pts });
  }
  if (act && act.type === 'lasso' && act.poly.length > 2) {
    pageTf(act.i); const q = act.poly;
    lctx.beginPath(); lctx.moveTo(q[0], q[1]); for (let k = 2; k < q.length; k += 2) lctx.lineTo(q[k], q[k + 1]);
    lctx.closePath(); lctx.fillStyle = 'rgba(36,83,230,.07)'; lctx.fill();
    lctx.setLineDash([6 / view.z, 5 / view.z]); lctx.lineWidth = 1.5 / view.z; lctx.strokeStyle = '#2453e6'; lctx.stroke(); lctx.setLineDash([]);
  }
  if (act && act.type === 'erase' && act.last) {
    pageTf(act.i); lctx.beginPath(); lctx.arc(act.last[0], act.last[1], act.r, 0, 7);
    lctx.lineWidth = 1.5 / view.z; lctx.strokeStyle = 'rgba(60,66,80,.8)'; lctx.fillStyle = 'rgba(255,255,255,.35)'; lctx.fill(); lctx.stroke();
  }
  if (sel) {
    const drag = act && act.type === 'drag', dx = drag ? act.dx : 0, dy = drag ? act.dy : 0;
    pageTf(sel.i);
    if (drag) { for (const s of selStrokes()) drawStroke(lctx, s, dx, dy); for (const t of selTexts()) drawText(lctx, t, dx, dy); }
    const b = sel.box, pad = 6 / view.z;
    lctx.setLineDash([6 / view.z, 5 / view.z]); lctx.lineWidth = 1.5 / view.z; lctx.strokeStyle = '#2453e6';
    lctx.strokeRect(b[0] + dx - pad, b[1] + dy - pad, b[2] - b[0] + pad * 2, b[3] - b[1] + pad * 2); lctx.setLineDash([]);
    const L = layout[sel.i];
    bar.hidden = drag;
    if (!drag) {
      const sx = view.x + (L.x + (b[0] + b[2]) / 2) * view.z, sy = view.y + (L.y + b[3]) * view.z + 14;
      bar.style.left = clamp(sx - bar.offsetWidth / 2, 8, vpW - bar.offsetWidth - 8) + 'px';
      bar.style.top = clamp(sy, 8, vpH - bar.offsetHeight - 8) + 'px';
    }
  } else bar.hidden = true;
}

/* ---------------- entrées : Pencil, doigts, souris ---------------- */
const touches = new Map();
let gest = null, inertia = 0, lastPen = 0;
/* ---------------- cadenas : la page ne bouge plus ---------------- */
function updLock() {
  const b = $('#btnLock');
  b.classList.toggle('on', !!st.locked);
  b.setAttribute('aria-label', st.locked ? 'Débloquer la page' : 'Bloquer la page');
  $('#locknav').hidden = !st.locked;
}
$('#btnLock').onclick = () => {
  st.locked = !st.locked; savePrefs(); updLock();
  touches.clear(); gest = null; cancelAnimationFrame(inertia);
  toast(st.locked ? 'Page bloquée : ta main ne la fait plus bouger. Change de page avec les flèches.' : 'Page débloquée : les doigts font défiler et zoomer', 3500);
};
$('#pgPrev').onclick = () => goToPage(Math.max(0, curIdx - 1));
$('#pgNext').onclick = () => goToPage(Math.min(pages.length - 1, curIdx + 1));
updLock();
const toWorld = (cx, cy) => [(cx - vpRect.left - view.x) / view.z, (cy - vpRect.top - view.y) / view.z];
function pageAt(wx, wy) {
  for (let i = 0; i < layout.length; i++) { const L = layout[i]; if (wx >= L.x && wx <= L.x + L.w && wy >= L.y && wy <= L.y + L.h) return i; }
  return -1;
}
['touchstart', 'touchmove'].forEach(t => vp.addEventListener(t, e => { if (!e.target.closest('#selbar,#locknav')) e.preventDefault(); }, { passive: false }));
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());

vp.addEventListener('pointerdown', e => {
  if (e.target.closest('#selbar,#locknav')) return;
  vpRect = vp.getBoundingClientRect();
  cancelAnimationFrame(inertia);
  {
    const sx = e.clientX - vpRect.left, sy = e.clientY - vpRect.top, hit = (e.pointerType !== 'pen' && !touches.size && !act) ? rulerHit(sx, sy) : null;
    if (hit) {                                        // un doigt sur la latte : on la déplace / la tourne
      try { vp.setPointerCapture(e.pointerId); } catch (_) {}
      rulerAct = { pid: e.pointerId, mode: hit, ox: sx - ruler.cx, oy: sy - ruler.cy, da: Math.atan2(sy - ruler.cy, sx - ruler.cx) - ruler.a };
      return;
    }
  }
  if (e.pointerType === 'touch') {
    if (act && act.pen) return;                       // paume pendant que le Pencil écrit
    if (st.locked) {                                  // page bloquée : doigts et paume ne bougent rien
      if (st.fingerDraw && !act && !touches.size) startAct(e, false);
      return;
    }
    if (!act && !touches.size && performance.now() - lastPen < 600) return;   // paume posée juste après un trait
    if (act && act.finger) {                          // 2e doigt : on passe en défilement/zoom
      const f = act; act = null; scheduleLive();
      if (f.type === 'draw') { /* tracé abandonné */ } else if (f.type === 'erase') endErase(f);
      touches.set(f.pid, { x: f.lx, y: f.ly });
    } else if (st.fingerDraw && !touches.size) { startAct(e, false); return; }
    try { vp.setPointerCapture(e.pointerId); } catch (_) {}
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    startGesture();
    return;
  }
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (gest && performance.now() - gest.first < 700) { view = { ...gest.v0 }; applyView(); }  // la paume a bougé la page juste avant : on la remet
  touches.clear(); gest = null;                       // le Pencil prend la main
  if (e.pointerType === 'pen') lastPen = performance.now();
  startAct(e, e.pointerType === 'pen');
});
vp.addEventListener('pointermove', e => {
  if (rulerAct && rulerAct.pid === e.pointerId) {
    const sx = e.clientX - vpRect.left, sy = e.clientY - vpRect.top;
    if (rulerAct.mode === 'move') { ruler.cx = sx - rulerAct.ox; ruler.cy = sy - rulerAct.oy; }
    else {
      let a = Math.atan2(sy - ruler.cy, sx - ruler.cx) - rulerAct.da;
      const q = Math.PI / 4, n = Math.round(a / q); if (Math.abs(a - n * q) < 0.05) a = n * q;   // aimant à 0°, 45°, 90°…
      ruler.a = a;
    }
    drawRuler(); return;
  }
  if (e.pointerType === 'pen' && act) lastPen = performance.now();
  if (touches.has(e.pointerId)) { touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); moveGesture(); return; }
  if (act && act.pid === e.pointerId) moveAct(e);
});
const upH = e => {
  if (rulerAct && rulerAct.pid === e.pointerId) { rulerAct = null; return; }
  if (e.pointerType === 'pen') lastPen = performance.now();
  if (touches.has(e.pointerId)) {
    touches.delete(e.pointerId);
    if (touches.size) startGesture(); else endGesture();
    return;
  }
  if (act && act.pid === e.pointerId) endAct(e.type === 'pointercancel' && act.finger);
};
vp.addEventListener('pointerup', upH);
vp.addEventListener('pointercancel', upH);
vp.addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    const r = vp.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
    const z = clamp(view.z * Math.exp(-e.deltaY * 0.01), fitZ * 0.4, fitZ * 6);
    view.x = cx - (cx - view.x) * z / view.z; view.y = cy - (cy - view.y) * z / view.z; view.z = z;
  } else { view.x -= e.deltaX; view.y -= e.deltaY; }
  applyView();
}, { passive: false });

function centroid() { let x = 0, y = 0; for (const t of touches.values()) { x += t.x; y += t.y; } return { x: x / touches.size, y: y / touches.size }; }
function spread() { const a = [...touches.values()]; return a.length < 2 ? 1 : Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1; }
function startGesture() {
  const now = performance.now();
  gest = { v: { ...view }, c: centroid(), d: spread(), n: touches.size, vx: 0, vy: 0, lt: now, lc: centroid(),
    t0: gest && gest.t0 && touches.size > 1 ? gest.t0 : now, first: gest ? gest.first : now, v0: gest ? gest.v0 : { ...view }, maxN: Math.max(touches.size, gest ? gest.maxN : 0), moved: gest ? gest.moved : 0 };
}
function moveGesture() {
  if (!gest) return;
  const c = centroid(), now = performance.now();
  const ox = c.x - vpRect.left, oy = c.y - vpRect.top, cx0 = gest.c.x - vpRect.left, cy0 = gest.c.y - vpRect.top;
  gest.moved = Math.max(gest.moved, Math.hypot(c.x - gest.c.x, c.y - gest.c.y));
  if (gest.n >= 2) {
    const z = clamp(gest.v.z * spread() / gest.d, fitZ * 0.4, fitZ * 6);
    gest.moved = Math.max(gest.moved, Math.abs(spread() - gest.d));
    const wx = (cx0 - gest.v.x) / gest.v.z, wy = (cy0 - gest.v.y) / gest.v.z;
    view.z = z; view.x = ox - wx * z; view.y = oy - wy * z;
  } else {
    view.x = gest.v.x + (c.x - gest.c.x); view.y = gest.v.y + (c.y - gest.c.y);
    const dt = Math.max(1, now - gest.lt);
    gest.vx = gest.vx * 0.6 + 0.4 * (c.x - gest.lc.x) / dt; gest.vy = gest.vy * 0.6 + 0.4 * (c.y - gest.lc.y) / dt;
  }
  gest.lt = now; gest.lc = c;
  applyView();
}
function endGesture() {
  const g = gest; gest = null; if (!g) return;
  if (g.maxN === 2 && g.moved < 12 && performance.now() - g.t0 < 300 && performance.now() - lastPen > 1500) { doUndo(); return; }  // tape à 2 doigts = annuler
  if (g.n !== 1 || performance.now() - g.lt > 80) return;
  let vx = clamp(g.vx, -4, 4), vy = clamp(g.vy, -4, 4), last = performance.now();
  if (Math.hypot(vx, vy) < 0.25) return;
  const step = t => {
    const dt = t - last; last = t;
    view.x += vx * dt; view.y += vy * dt; const f = Math.pow(0.994, dt); vx *= f; vy *= f;
    applyView();
    if (Math.hypot(vx, vy) > 0.03) inertia = requestAnimationFrame(step);
  };
  inertia = requestAnimationFrame(step);
}

function startAct(e, isPen) {
  try { vp.setPointerCapture(e.pointerId); } catch (_) {}
  const [wx, wy] = toWorld(e.clientX, e.clientY), base = { pid: e.pointerId, pen: isPen, finger: e.pointerType === 'touch', lx: e.clientX, ly: e.clientY };
  const t = st.tool;
  if (t === 'text') {
    act = { ...base, type: 'tap', i: pageAt(wx, wy), wx, wy, sx: e.clientX, sy: e.clientY, far: false };
    return;
  }
  commitText();
  if (t === 'pen' || t === 'hl') {
    clearSel();
    const i = pageAt(wx, wy); if (i < 0) return;
    act = { ...base, type: 'draw', i, t, c: st.color[t], s: SIZES[t][st.size[t]], pts: [], pr: -1,
      edge: rulerEdgeFor(e.clientX - vpRect.left, e.clientY - vpRect.top) };
    addPts(e);
  } else if (t === 'eraser') {
    clearSel();
    act = { ...base, type: 'erase', i: Math.max(0, pageAt(wx, wy)), r: SIZES.eraser[st.size.eraser] / view.z, items: new Map(), splits: new Map(), tops: [], last: null, prev: null };
    eraseAt(wx, wy);
  } else if (t === 'lasso') {
    if (sel) {
      const L = layout[sel.i], px = wx - L.x, py = wy - L.y, b = sel.box, pad = 14 / view.z;
      if (px > b[0] - pad && px < b[2] + pad && py > b[1] - pad && py < b[3] + pad) {
        act = { ...base, type: 'drag', sx: wx, sy: wy, dx: 0, dy: 0 };
        hideIds = sel.ids; redrawPage(sel.i); scheduleLive(); return;
      }
      clearSel();
    }
    const i = pageAt(wx, wy); if (i < 0) return;
    act = { ...base, type: 'lasso', i, poly: [r2(wx - layout[i].x), r2(wy - layout[i].y)] };
  }
  scheduleLive();
}
function moveAct(e) {
  act.lx = e.clientX; act.ly = e.clientY;
  if (act.type === 'draw') return addPts(e);
  if (act.type === 'tap') { if (Math.hypot(e.clientX - act.sx, e.clientY - act.sy) > 12) act.far = true; return; }
  const [wx, wy] = toWorld(e.clientX, e.clientY);
  if (act.type === 'erase') eraseAt(wx, wy);
  else if (act.type === 'lasso') { const L = layout[act.i]; act.poly.push(r2(wx - L.x), r2(wy - L.y)); }
  else if (act.type === 'drag') { act.dx = r2(wx - act.sx); act.dy = r2(wy - act.sy); }
  scheduleLive();
}
function snapPt(cx, cy) {                  // le long de la latte : le point est posé sur son bord
  if (!act.edge) return [cx, cy];
  const [lx] = rulerLocal(cx - vpRect.left, cy - vpRect.top);
  const [sx, sy] = rulerScreen(lx, act.edge * (ruler.h / 2 + act.s * view.z * 0.6));
  return [sx + vpRect.left, sy + vpRect.top];
}
function straighten(a) {                    // Pencil immobile un instant : le trait devient une ligne droite
  if (act !== a || a.straight || a.edge || a.pts.length < 6) return;
  const P = a.pts, n = P.length, d = Math.hypot(P[n - 3] - P[0], P[n - 2] - P[1]);
  if (d < 14) return;
  let pr = 0; for (let k = 2; k < n; k += 3) pr += P[k]; pr = r2(pr / (n / 3));
  a.straight = true; a.pr0 = pr; a.raw = null; a.pred = null;
  a.pts = [P[0], P[1], pr, P[n - 3], P[n - 2], pr];
  scheduleLive();
}
function addPts(e) {
  if (act.straight) {                       // ligne droite : seule l'extrémité suit le Pencil
    const L = layout[act.i], [wx, wy] = toWorld(e.clientX, e.clientY);
    let x = wx - L.x, y = wy - L.y; const x0 = act.pts[0], y0 = act.pts[1];
    const ang = Math.atan2(y - y0, x - x0), len = Math.hypot(x - x0, y - y0), q = Math.PI / 4, k = Math.round(ang / q);
    if (Math.abs(ang - k * q) < 0.07) { x = x0 + Math.cos(k * q) * len; y = y0 + Math.sin(k * q) * len; }  // aimant horizontal/vertical/45°
    act.pts = [x0, y0, act.pr0, r2(x), r2(y), act.pr0];
    return scheduleLive();
  }
  if (!act.edge) {
    const h = act.hold0;
    if (!h || Math.hypot(e.clientX - h[0], e.clientY - h[1]) > 3) {
      act.hold0 = [e.clientX, e.clientY]; clearTimeout(act.holdT);
      const a = act; act.holdT = setTimeout(() => straighten(a), 550);
    }
  }
  const list = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
  const evs = list.length ? list : [e], L = layout[act.i], P = act.pts, minD = 0.3 / view.z;
  for (const ev of evs) {
    const [cx, cy] = snapPt(ev.clientX, ev.clientY);
    const [wx, wy] = toWorld(cx, cy), rx = wx - L.x, ry = wy - L.y;
    let pr = ev.pointerType === 'pen' ? (ev.pressure || 0.3) : 0.5;
    act.pr = act.pr < 0 ? pr : act.pr * 0.7 + pr * 0.3; pr = act.pr;
    // lissage léger de la position : enlève le tremblement sans retard visible
    if (!act.sm) act.sm = [rx, ry];
    const k = 0.55; act.sm[0] += (rx - act.sm[0]) * k; act.sm[1] += (ry - act.sm[1]) * k;
    const x = P.length && !act.edge ? act.sm[0] : rx, y = P.length && !act.edge ? act.sm[1] : ry;
    act.raw = [rx, ry, pr];
    const n = P.length;
    if (n && Math.hypot(x - P[n - 3], y - P[n - 2]) < minD) { P[n - 1] = r2(Math.max(P[n - 1], pr)); continue; }
    P.push(r2(x), r2(y), r2(pr));
  }
  // points « prédits » par l'iPad : affichés seulement, pour réduire le retard du trait
  const pred = e.getPredictedEvents && !act.edge ? e.getPredictedEvents() : [];
  act.pred = pred.length ? pred.slice(0, 2).map(ev => { const [wx, wy] = toWorld(ev.clientX, ev.clientY); return [wx - L.x, wy - L.y]; }) : null;
  scheduleLive();
}
function densify(p, step) {               // ajoute des points pour que la gomme coupe précisément
  const out = [p[0], p[1], p[2]];
  for (let i = 3; i < p.length; i += 3) {
    const ax = p[i - 3], ay = p[i - 2], ap = p[i - 1], bx = p[i], by = p[i + 1], bp = p[i + 2];
    const k = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
    for (let j = 1; j <= k; j++) { const t = j / k; out.push(ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t); }
  }
  return out;
}
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
let eraseRedraw = new Set();
function eraseAt(wx, wy) {
  const i = pageAt(wx, wy);
  if (i >= 0) act.i = i;
  const L = layout[act.i], p = pages[act.i], x = wx - L.x, y = wy - L.y, r = act.r;
  const prev = act.prev && act.prev[2] === act.i ? act.prev : [x, y];
  act.last = [x, y]; act.prev = [x, y, act.i];
  if (i < 0) return;
  let hit = false;
  for (let k = p.strokes.length - 1; k >= 0; k--) {
    const s = p.strokes[k], b = bbox(s), m = r + s.s;
    if (Math.max(x, prev[0]) < b[0] - m || Math.min(x, prev[0]) > b[2] + m || Math.max(y, prev[1]) < b[1] - m || Math.min(y, prev[1]) > b[3] + m) continue;
    if (st.eraseWhole) {                     // ancien mode : tout le trait touché disparaît
      const lim = r + (s.t === 'hl' ? s.s / 2 : s.s);
      for (let q = 0; q < s.p.length; q += 3) {
        if (distSeg(s.p[q], s.p[q + 1], prev[0], prev[1], x, y) < lim) {
          if (!act.items.has(p.id)) act.items.set(p.id, []);
          act.items.get(p.id).push({ st: s, i: k }); p.strokes.splice(k, 1); hit = true; break;
        }
      }
      continue;
    }
    // gomme précise : on retire seulement les morceaux du trait sous la gomme
    const P = densify(s.p, Math.max(0.4, r / 3)), n = P.length / 3;
    const keep = new Uint8Array(n); let cut = false;
    for (let q = 0; q < n; q++) {
      const half = s.t === 'hl' ? s.s / 2 : s.s * pw(P[q * 3 + 2]) / 2;
      keep[q] = distSeg(P[q * 3], P[q * 3 + 1], prev[0], prev[1], x, y) >= r + half ? 1 : 0;
      if (!keep[q]) cut = true;
    }
    if (!cut) continue;
    const pieces = [];
    for (let q = 0; q < n;) {
      if (!keep[q]) { q++; continue; }
      let e = q; while (e < n && keep[e]) e++;
      if (e - q >= 2) pieces.push({ id: uid(), t: s.t, c: s.c, s: s.s, p: Array.from(P.slice(q * 3, e * 3), r2) });
      q = e;
    }
    p.strokes.splice(k, 1, ...pieces);
    if (!act.splits.has(p.id)) act.splits.set(p.id, []);
    act.splits.get(p.id).push({ st: s, i: k, pieces });
    hit = true;
  }
  const T = p.texts || [];
  for (let k = T.length - 1; k >= 0; k--) {
    const t = T[k], b = textBox(t); b[2] = b[0] + measureW(t);
    if (x + r > b[0] && x - r < b[2] && y + r > b[1] && y - r < b[3]) {
      act.tops.push({ t: 'text', pg: p.id, before: clone(t), after: null }); T.splice(k, 1); hit = true;
      if (!act.items.has(p.id)) act.items.set(p.id, []);
    }
  }
  if (hit) {
    eraseRedraw.add(act.i);
    requestAnimationFrame(() => { for (const j of eraseRedraw) redrawPage(j); eraseRedraw.clear(); });
  }
}
function endErase(a) {
  const ops = [];
  for (const [pg, items] of a.items) { if (items.length) ops.push({ t: 'erase', pg, items }); const p = pages.find(x => x.id === pg); if (p) savePage(p); }
  for (const [pg, items] of a.splits) { ops.push({ t: 'split', pg, items }); const p = pages.find(x => x.id === pg); if (p) savePage(p); }
  ops.push(...a.tops);
  if (ops.length) pushOp(ops.length === 1 ? ops[0] : { t: 'multi', ops });
}
function endAct(discard) {
  const a = act; act = null;
  clearTimeout(a.holdT);
  if (a.type === 'tap') {
    if (!a.far && !discard && a.i >= 0) openText(a.i, a.wx - layout[a.i].x, a.wy - layout[a.i].y);
    else if (a.i < 0) commitText();
    return;
  }
  if (a.type === 'draw' && a.pts.length && !discard) {
    const p = pages[a.i], n = a.pts.length;
    if (a.raw && Math.hypot(a.raw[0] - a.pts[n - 3], a.raw[1] - a.pts[n - 2]) > 0.2) a.pts.push(r2(a.raw[0]), r2(a.raw[1]), a.pts[n - 1]);
    const s = { id: uid(), t: a.t, c: a.c, s: a.s, p: a.pts };
    p.strokes.push(s);
    const e = els.get(p.id);
    if (e && e.cv) { const x = pageCtx(e, p); onScreen(() => drawStroke(x, s)); }
    pushOp({ t: 'add', pg: p.id, sts: [s] }); savePage(p);
  } else if (a.type === 'erase') endErase(a);
  else if (a.type === 'lasso') { finishLasso(a.i, a.poly); if (sel) redrawPage(sel.i); }
  else if (a.type === 'drag' && sel) {
    const i = sel.i, p = pages[i];
    if (a.dx || a.dy) {
      const o = { t: 'move', pg: p.id, ids: [...sel.ids], tids: [...sel.tids], dx: a.dx, dy: a.dy };
      hideIds = null; applyOp(o, 1); pushOp(o);
      sel.box = [sel.box[0] + a.dx, sel.box[1] + a.dy, sel.box[2] + a.dx, sel.box[3] + a.dy];
    }
    hideIds = null; redrawPage(i);
  }
  scheduleLive();
}

/* ---------------- démarrage ---------------- */
/* =============================================================
   OUTILS : calculatrice, latte, dictionnaire, Claude
   ============================================================= */
function insertText(str) {               // pose un texte « écriture propre » au milieu de l'écran
  if (!nb || !str) return;
  const i = curIdx, p = pages[i], L = layout[i]; p.texts = p.texts || [];
  const s = SIZES.text[st.size.text];
  const midY = clamp((vpH / 2 - view.y) / view.z - L.y, 40, p.h - 60);
  const k = Math.max(1, Math.round((midY - 15.5) / LH));
  const t = { id: uid(), x: 40, y: r2(15.5 + k * LH - baseOff(s)), w: p.w - 64, s, c: st.color.text, v: String(str) };
  setTextState(p, t.id, t); pushOp({ t: 'text', pg: p.id, before: null, after: clone(t) });
  savePage(p); redrawPage(i); toast('Ajouté sur la page ' + (i + 1));
}
const wins = {};
function toolWin(id, title, html, setup) {
  if (wins[id]) { wins[id].hidden = false; return wins[id]; }
  const w = document.createElement('div');
  w.className = 'twin'; w.id = 'win-' + id;
  w.innerHTML = `<header><b>${esc(title)}</b><button class="icon" data-close aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke-width="2.2" stroke-linecap="round"/></svg></button></header><div class="body">${html}</div>`;
  document.body.append(w);
  const n = Object.keys(wins).length;
  w.style.left = Math.max(8, innerWidth - 360 - n * 24) + 'px'; w.style.top = (110 + n * 30) + 'px';
  w.querySelector('[data-close]').onclick = () => { w.hidden = true; };
  const hd = w.querySelector('header');
  hd.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    const sx = e.clientX - w.offsetLeft, sy = e.clientY - w.offsetTop;
    hd.setPointerCapture(e.pointerId);
    const mv = ev => { w.style.left = clamp(ev.clientX - sx, 0, innerWidth - 80) + 'px'; w.style.top = clamp(ev.clientY - sy, 0, innerHeight - 60) + 'px'; };
    const up = () => { hd.removeEventListener('pointermove', mv); hd.removeEventListener('pointerup', up); };
    hd.addEventListener('pointermove', mv); hd.addEventListener('pointerup', up);
  });
  wins[id] = w; setup(w.querySelector('.body'));
  return w;
}

/* ---------- calculatrice (avec TVA belge) ---------- */
function calcEval(src) {
  const s = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/,/g, '.').replace(/\s+/g, '');
  const tok = s.match(/\d*\.?\d+(?:e[+-]?\d+)?|[()+\-*/%]/g) || [];
  if (tok.join('') !== s) throw new Error('expression');
  let i = 0;
  const peek = () => tok[i], next = () => tok[i++];
  function prim() {
    const t = next();
    if (t === '-') return -prim();
    if (t === '+') return prim();
    if (t === '(') { const v = expr(); if (next() !== ')') throw new Error(')'); return post(v); }
    if (t !== undefined && /\d|\./.test(t)) return post(parseFloat(t));
    throw new Error('nombre');
  }
  function post(v) { while (peek() === '%') { next(); v /= 100; } return v; }
  function term() { let v = prim(); while (peek() === '*' || peek() === '/') { const o = next(), b = prim(); v = o === '*' ? v * b : v / b; } return v; }
  function expr() { let v = term(); while (peek() === '+' || peek() === '-') { const o = next(), b = term(); v = o === '+' ? v + b : v - b; } return v; }
  const v = expr(); if (i < tok.length) throw new Error('fin');
  if (!isFinite(v)) throw new Error('division par zéro');
  return v;
}
const fmtNum = v => (Math.round(v * 1e8) / 1e8).toLocaleString('fr-BE', { maximumFractionDigits: 8 });
const fmtMoney = v => v.toLocaleString('fr-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function openCalc() {
  toolWin('calc', 'Calculatrice', `
    <div class="calc-disp"><div class="ex"></div><div class="res">0</div></div>
    <div class="calc-keys">${['(', ')', 'C', '⌫', '7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', ',', '%', '+'].map(k =>
      `<button data-k="${k}" class="${'÷×−+%()'.includes(k) ? 'op' : ''}">${k}</button>`).join('')}<button data-k="=" class="eq">=</button><button data-k="ans" class="op">Rés.</button><button data-k="neg" class="op">±</button></div>
    <div class="calc-tva"><span>TVA</span><select aria-label="Taux de TVA"><option value="21">21 %</option><option value="12">12 %</option><option value="6">6 %</option><option value="0">0 %</option></select>
      <button class="btn small" data-t="add">HTVA → TVAC</button><button class="btn small" data-t="sub">TVAC → HTVA</button><button class="btn small" data-t="amt">Montant TVA</button></div>
    <div class="acts"><button class="btn small primary" data-a="ins">Écrire sur la page</button><button class="btn small" data-a="copy">Copier</button></div>
    <div class="calc-hist"></div>`, b => {
    let ex = '', last = 0, hist = [];
    const exEl = b.querySelector('.ex'), resEl = b.querySelector('.res'), hEl = b.querySelector('.calc-hist');
    const show = () => {
      exEl.textContent = ex;
      if (!ex) return;
      try { resEl.textContent = fmtNum(calcEval(ex)); resEl.style.opacity = .55; } catch (e) { /* expression incomplète */ }
    };
    const equals = () => {
      try {
        const v = calcEval(ex); last = v;
        hist.unshift(ex + ' = ' + fmtNum(v)); hist = hist.slice(0, 6);
        hEl.innerHTML = hist.map((h, k) => `<div data-h="${k}">${esc(h)}</div>`).join('');
        ex = String(Math.round(v * 1e10) / 1e10).replace('.', ','); resEl.textContent = fmtNum(v); resEl.style.opacity = 1; exEl.textContent = hist[0];
      } catch (e) { resEl.textContent = 'Erreur'; resEl.style.opacity = 1; }
    };
    const key = k => {
      if (k === 'C') { ex = ''; resEl.textContent = '0'; resEl.style.opacity = 1; }
      else if (k === '⌫') ex = ex.slice(0, -1);
      else if (k === '=') return equals();
      else if (k === 'ans') ex += String(Math.round(last * 1e10) / 1e10).replace('.', ',');
      else if (k === 'neg') ex = ex ? '−(' + ex + ')' : '−';
      else ex += k;
      show();
    };
    b.querySelector('.calc-keys').onclick = e => { const k = e.target.closest('[data-k]'); if (k) key(k.dataset.k); };
    b.querySelector('.calc-tva').onclick = e => {
      const t = e.target.closest('[data-t]'); if (!t) return;
      let v; try { v = calcEval(ex || '0'); } catch (_) { return toast('Calcul incomplet'); }
      const rate = +b.querySelector('select').value / 100;
      const r = t.dataset.t === 'add' ? v * (1 + rate) : t.dataset.t === 'sub' ? v / (1 + rate) : v * rate;
      const lbl = t.dataset.t === 'add' ? 'TVAC' : t.dataset.t === 'sub' ? 'HTVA' : 'TVA';
      last = Math.round(r * 100) / 100;
      hist.unshift(`${fmtMoney(v)} → ${lbl} (${rate * 100} %) = ${fmtMoney(last)}`); hist = hist.slice(0, 6);
      hEl.innerHTML = hist.map((h, k) => `<div data-h="${k}">${esc(h)}</div>`).join('');
      ex = String(last).replace('.', ','); exEl.textContent = hist[0]; resEl.textContent = fmtMoney(last); resEl.style.opacity = 1;
    };
    hEl.onclick = e => { const h = e.target.closest('[data-h]'); if (h) insertText(hist[+h.dataset.h]); };
    b.querySelector('[data-a="ins"]').onclick = () => insertText(hist[0] || resEl.textContent);
    b.querySelector('[data-a="copy"]').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(resEl.textContent).then(() => toast('Résultat copié'), () => toast('Copie impossible')); };
    b.closest('.twin').addEventListener('keydown', e => {
      if (e.target.closest('select')) return;
      const m = { '*': '×', '/': '÷', '-': '−', '.': ',', Enter: '=', Backspace: '⌫', Escape: 'C' }[e.key] || e.key;
      if (/^[0-9()+%,×÷−=⌫C]$/.test(m)) { e.preventDefault(); key(m); }
    });
    b.closest('.twin').tabIndex = -1;
  });
}

/* ---------- latte : règle graduée, les traits du stylo la suivent ---------- */
const ruler = { on: false, cx: 0, cy: 0, a: 0, len: 620, h: 76 };
const rulerEl = $('#ruler'), rulerCv = rulerEl.querySelector('canvas');
function drawRuler() {
  rulerEl.hidden = !ruler.on || !nb;
  if (rulerEl.hidden) return;
  ruler.len = Math.min(760, Math.max(360, vpW * 0.8));
  const W = ruler.len, H = ruler.h, d = dpr;
  if (rulerCv.width !== Math.round(W * d)) { rulerCv.width = Math.round(W * d); rulerCv.height = Math.round(H * d); rulerCv.style.width = W + 'px'; rulerCv.style.height = H + 'px'; }
  const x = rulerCv.getContext('2d');
  x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, W, H);
  x.fillStyle = st.darkPages ? 'rgba(60,66,80,.82)' : 'rgba(236,240,248,.86)';
  x.strokeStyle = 'rgba(36,83,230,.9)'; x.lineWidth = 1.5;
  x.beginPath(); x.roundRect ? x.roundRect(0.75, 0.75, W - 1.5, H - 1.5, 10) : x.rect(0.75, 0.75, W - 1.5, H - 1.5); x.fill(); x.stroke();
  const cm = 37.8 * view.z, mm = cm / 10;           // 1 cm sur la page = 37,8 unités
  x.strokeStyle = st.darkPages ? '#dfe4ee' : '#2b3140'; x.fillStyle = x.strokeStyle; x.font = '11px -apple-system,sans-serif'; x.textAlign = 'center';
  const step = mm >= 4 ? mm : cm / 2 >= 4 ? cm / 2 : cm;
  for (let k = 0, px = 14; px < W - 60; k++, px = 14 + k * step) {
    const isCm = Math.abs((px - 14) / cm - Math.round((px - 14) / cm)) < 1e-6;
    const half = !isCm && Math.abs((px - 14) / (cm / 2) - Math.round((px - 14) / (cm / 2))) < 1e-6;
    const len = isCm ? 18 : half ? 12 : 7;
    x.beginPath(); x.moveTo(px, 0); x.lineTo(px, len); x.moveTo(px, H); x.lineTo(px, H - len); x.stroke();
    if (isCm && cm >= 18) x.fillText(String(Math.round((px - 14) / cm)), px, 31);
  }
  let deg = Math.round(((ruler.a * 180 / Math.PI) % 180 + 180) % 180);
  x.font = '600 13px -apple-system,sans-serif'; x.fillText(deg + '°', W / 2, H / 2 + 14);
  // poignée de rotation
  x.beginPath(); x.arc(W - 30, H / 2, 17, 0, Math.PI * 2); x.fillStyle = '#2453e6'; x.fill();
  x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.arc(W - 30, H / 2, 8, -2.4, 1.6); x.stroke();
  x.beginPath(); x.moveTo(W - 30 + 8 * Math.cos(1.6), H / 2 + 8 * Math.sin(1.6)); x.lineTo(W - 30 + 8 * Math.cos(1.6) + 4, H / 2 + 8 * Math.sin(1.6) - 1); x.stroke();
  rulerEl.style.transform = `translate(${ruler.cx}px,${ruler.cy}px) rotate(${ruler.a}rad) translate(${-W / 2}px,${-H / 2}px)`;
}
function rulerLocal(sx, sy) {               // coordonnées écran (dans la zone de la page) → repère de la latte
  const dx = sx - ruler.cx, dy = sy - ruler.cy, c = Math.cos(-ruler.a), s = Math.sin(-ruler.a);
  return [dx * c - dy * s, dx * s + dy * c];
}
function rulerScreen(lx, ly) { const c = Math.cos(ruler.a), s = Math.sin(ruler.a); return [ruler.cx + lx * c - ly * s, ruler.cy + lx * s + ly * c]; }
function rulerHit(sx, sy) {
  if (!ruler.on) return null;
  const [lx, ly] = rulerLocal(sx, sy);
  if (Math.abs(lx) > ruler.len / 2 + 6 || Math.abs(ly) > ruler.h / 2 + 6) return null;
  return lx > ruler.len / 2 - 58 ? 'rot' : 'move';
}
function rulerEdgeFor(sx, sy) {              // le Pencil commence près d'un bord ? on s'y aligne
  if (!ruler.on) return null;
  const [lx, ly] = rulerLocal(sx, sy);
  if (Math.abs(lx) > ruler.len / 2 + 30 || Math.abs(ly) > ruler.h / 2 + 36) return null;
  return ly < 0 ? -1 : 1;
}
let rulerAct = null;
function toggleRuler() {
  ruler.on = !ruler.on;
  if (ruler.on && !ruler.cx) { ruler.cx = vpW / 2; ruler.cy = vpH * 0.45; ruler.a = 0; }
  drawRuler();
  toast(ruler.on ? 'Latte : glisse-la avec un doigt, tourne-la avec le rond bleu. Trace le long d\'un bord avec le Pencil.' : 'Latte rangée', 4500);
}

/* ---------- dictionnaire (Wiktionnaire, demande internet) ---------- */
function wikiClean(t) {
  return t.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<[^>]+>/g, '')
    .replace(/\{\{(?:lexique|term|terme|région|registre|figuré|familier|vieilli|désuet|littéraire|soutenu|péjoratif|par extension|sens figuré)\|([^|}]+)[^}]*\}\}/gi, (m, a) => '(' + a.charAt(0).toUpperCase() + a.slice(1) + ') ')
    .replace(/\{\{(?:figuré|familier|vieilli|désuet|littéraire|soutenu|péjoratif|populaire|informel|ironique)\}\}/gi, m => '(' + m.slice(2, -2) + ') ')
    .replace(/\{\{(?:lien|l|w|ws)\|([^|}]+)[^}]*\}\}/g, '$1')
    .replace(/\{\{[^{}]*\}\}/g, '').replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1').replace(/'''?/g, '').replace(/\s+/g, ' ').trim();
}
const POS = { nom: 'Nom', verbe: 'Verbe', adjectif: 'Adjectif', adverbe: 'Adverbe', 'nom propre': 'Nom propre', préposition: 'Préposition', conjonction: 'Conjonction', pronom: 'Pronom', interjection: 'Interjection', locution: 'Locution', 'locution nominale': 'Locution', sigle: 'Sigle', abréviation: 'Abréviation' };
async function lookup(word) {
  const url = 'https://fr.wiktionary.org/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&origin=*&redirects=1&page=' + encodeURIComponent(word);
  const r = await fetch(url); const d = await r.json();
  if (!d.parse) return null;
  const w = d.parse.wikitext, i = w.indexOf('{{langue|fr}}'); if (i < 0) return null;
  let sec = w.slice(i); const j = sec.indexOf('\n== {{langue|', 5); if (j > 0) sec = sec.slice(0, j);
  const out = []; let cur = null;
  for (const line of sec.split('\n')) {
    const h = line.match(/^===\s*\{\{S\|([^|}]+)/);
    if (h) { const k = h[1].trim(); cur = POS[k] ? { pos: POS[k], defs: [] } : null; if (cur) out.push(cur); continue; }
    if (cur && /^#[^*:#]/.test(line)) { const t = wikiClean(line.replace(/^#\s*/, '')); if (t) cur.defs.push(t); }
  }
  // pour un étudiant en compta : les sens comptables / financiers d'abord
  const prio = d => /^\((Comptabilité|Finance|Fiscalité|Gestion|Économie|Commerce)/i.test(d) ? 0 : /^\(Droit/i.test(d) ? 1 : 2;
  for (const o of out) o.defs.sort((a, b) => prio(a) - prio(b));
  return out.filter(o => o.defs.length);
}
function openDict(prefill) {
  const w = toolWin('dict', 'Dictionnaire', `
    <form><input type="search" placeholder="Un mot (ex. : amortissement)" autocomplete="off" autocapitalize="off" lang="fr"></form>
    <div class="dict-res"></div><p class="note">Définitions du Wiktionnaire. Il faut internet pour chercher un mot.</p>`, b => {
    const inp = b.querySelector('input'), res = b.querySelector('.dict-res');
    b.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      const q = inp.value.trim(); if (!q) return;
      res.textContent = 'Recherche…';
      try {
        let r = await lookup(q);
        if ((!r || !r.length) && q !== q.toLowerCase()) r = await lookup(q.toLowerCase());
        if (!r || !r.length) { res.textContent = 'Aucune définition trouvée pour « ' + q + ' ».'; return; }
        res.innerHTML = '';
        for (const g of r.slice(0, 4)) {
          const h = document.createElement('h4'); h.textContent = g.pos; res.append(h);
          const ol = document.createElement('ol');
          for (const d of g.defs.slice(0, 6)) {
            const li = document.createElement('li'); li.textContent = d; li.title = 'Toucher pour écrire cette définition sur la page';
            li.style.cursor = 'pointer'; li.onclick = () => insertText(q + ' : ' + d); ol.append(li);
          }
          res.append(ol);
        }
        const n = document.createElement('p'); n.className = 'note'; n.textContent = 'Touche une définition pour l\'écrire sur ta page.'; res.append(n);
      } catch (err) { res.textContent = navigator.onLine === false ? 'Pas d\'internet : le dictionnaire ne marche qu\'en ligne.' : 'Recherche impossible pour le moment.'; }
    };
  });
  const inp = w.querySelector('input'); if (prefill) inp.value = prefill;
  setTimeout(() => inp.focus(), 50);
}

/* ---------- Claude : on lui envoie la question (et la page en image) ---------- */
function openClaude() {
  toolWin('claude', 'Demander à Claude', `
    <textarea placeholder="Ta question (ex. : explique-moi la différence entre actif et passif)" lang="fr"></textarea>
    <div class="acts"><button class="btn small" data-a="img">1. Copier ma page en image</button><button class="btn small primary" data-a="go">2. Ouvrir Claude</button></div>
    <p class="note">Claude s'ouvre avec ta question. Pour qu'il voie tes notes, copie d'abord ta page, puis colle-la dans Claude (toucher longuement → Coller). Tu utilises ton compte Claude gratuit : rien n'est payé par Marge.</p>`, b => {
    const ta2 = b.querySelector('textarea');
    b.querySelector('[data-a="img"]').onclick = () => {
      const p = pages[curIdx]; if (!p) return;
      const blob = renderPage(p, 1.5).then(c => toBlob(c, 'image/png'));
      try {
        navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(() => toast('Page ' + (curIdx + 1) + ' copiée : colle-la dans Claude'), () => toast('Copie de l\'image impossible sur cet appareil'));
      } catch (e) { toast('Copie de l\'image impossible sur cet appareil'); }
    };
    b.querySelector('[data-a="go"]').onclick = () => {
      const q = ta2.value.trim();
      const url = 'https://claude.ai/new' + (q ? '?q=' + encodeURIComponent(q) : '');
      const w2 = window.open(url, '_blank');
      if (!w2) location.href = url;
    };
  });
}
$('#btnTools').onclick = e => showMenu(e.currentTarget, [
  { label: 'Calculatrice (avec TVA)', act: openCalc },
  { label: 'Latte (tracer droit)', check: ruler.on, act: toggleRuler },
  { label: 'Dictionnaire', act: () => openDict() },
  { label: 'Demander à Claude', act: openClaude }
]);

/* ---------------- pages sombres : repose les yeux ----------------
   Les pages (et les PDF) sont affichées en négatif : fond presque noir, encre claire.
   Les couleurs gardent leur teinte. L'export PDF, lui, reste sur fond blanc pour imprimer. */
const applyDark = () => document.body.classList.toggle('darkpages', !!st.darkPages);
function toggleDark() {
  st.darkPages = !st.darkPages; savePrefs(); applyDark();
  if (nb) { pages.forEach((_, i) => redrawPage(i)); renderToolbar(); placeTa(); }
  toast(st.darkPages ? 'Pages sombres : ton encre garde ses couleurs (le noir s\'affiche en blanc). L\'export PDF reste blanc.' : 'Pages blanches', 4000);
}
applyDark();
async function start() {
  try { await DB.open(); }
  catch (e) { document.body.innerHTML = '<p style="padding:40px;font:17px sans-serif">Marge ne peut pas enregistrer de données dans ce navigateur (navigation privée ?). Ouvre-la dans Safari normal.</p>'; return; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (document.fonts) {
    try { await Promise.race([document.fonts.load(tfont(25)), new Promise(r => setTimeout(r, 3000))]); } catch (e) {}
    document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', () => { if (nb) pages.forEach((_, i) => redrawPage(i)); });
  }
  showLibrary();
  if ('serviceWorker' in navigator && !location.search.includes('nosw') && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'))
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
}
window.__marge = { st, get pages() { return pages; }, get view() { return view; }, get undo() { return undoS; }, openNotebook, exportPdf, get nb() { return nb; } };
start();
})();
