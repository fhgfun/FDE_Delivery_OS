const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  flow: '<rect x="3" y="3" width="6" height="6" rx="1.4"/><rect x="15" y="15" width="6" height="6" rx="1.4"/><path d="M9 6h5a4 4 0 0 1 4 4v5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4.5 4.5"/>',
  bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  arrowUpRight: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  sparkles: '<path d="m12 3 1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3Z"/><path d="M19 15.5 20 18l2.5 1-2.5 1-1 2.5-1-2.5L15.5 19l2.5-1 1-2.5Z"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17.5 14.5A5.5 5.5 0 0 1 23 20"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/><path d="m3 18 9 5 9-5"/>',
  shield: '<path d="M12 3 20 6v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Z"/><path d="m9 12 2 2 4-4"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19v2h16v-2"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>',
  filter: '<path d="M3 4h18l-7 8v7l-4 2v-9L3 4Z"/>',
  alert: '<path d="M12 3 22 20H2L12 3Z"/><path d="M12 9v5"/><path d="M12 17.2v.1"/>',
  external: '<path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
  play: '<path d="m8 5 11 7-11 7V5Z"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  tool: '<path d="M14.7 6.3a4 4 0 0 0 5 5L11 20H4v-7L14.7 6.3Z"/><path d="m13 8 3 3"/>',
  bot: '<rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 3v5"/><circle cx="8.5" cy="13" r=".8"/><circle cx="15.5" cy="13" r=".8"/><path d="M9 17h6"/>',
  route: '<circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M9 19h5a4 4 0 0 0 0-8h-4a4 4 0 0 1 0-8h5"/>',
  chart: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20v-4"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m6 6 1 15h10l1-15"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M3 11h18"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2"/>',
  dot: '<circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M9 9v11"/><path d="M15 9v11"/>',
  code: '<path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/>',
};

export function icon(name, size = 18, className = '') {
  const body = ICONS[name] || ICONS.dot;
  return `<svg class="icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function pct(value, digits = 0) {
  return `${Number(value).toFixed(digits)}%`;
}

export function initials(name = '') {
  return name.trim().slice(0, 1) || 'F';
}

export function statusTone(status) {
  if (['done', 'ready', 'pass', '通过', '已交付', '已注册', '满足', '高'].includes(status)) return 'green';
  if (['active', 'building', 'doing', 'cleaning', '进行中', '部分', '中', '联调中'].includes(status)) return 'amber';
  if (['warn', 'pending', '待优化', '缺失', '低'].includes(status)) return 'red';
  if (['mvp', 'blue'].includes(status)) return 'blue';
  return 'neutral';
}

export function badge(text, tone = 'neutral', extra = '') {
  return `<span class="badge badge--${tone} ${extra}">${esc(text)}</span>`;
}

export function progressBar(value, tone = 'green', height = 6) {
  return `<div class="progress" style="height:${height}px"><span class="progress__fill progress__fill--${tone}" style="width:${Math.max(0, Math.min(100, value))}%"></span></div>`;
}

export function donut(value, size = 74, stroke = 7, tone = 'green', label = '') {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (Math.max(0, Math.min(100, value)) / 100) * c;
  return `<div class="donut" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--line)" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--${tone === 'green' ? 'accent' : tone})" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${dash} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    </svg>
    <div class="donut__label"><strong>${value}%</strong>${label ? `<span>${esc(label)}</span>` : ''}</div>
  </div>`;
}

let toastTimer = null;
export function toast(message, tone = 'default') {
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    document.body.appendChild(root);
  }
  const item = document.createElement('div');
  item.className = `toast toast--${tone}`;
  item.innerHTML = `${icon(tone === 'error' ? 'alert' : tone === 'success' ? 'check' : 'sparkles', 16)}<span>${esc(message)}</span>`;
  root.appendChild(item);
  requestAnimationFrame(() => item.classList.add('is-in'));
  clearTimeout(toastTimer);
  setTimeout(() => {
    item.classList.remove('is-in');
    setTimeout(() => item.remove(), 220);
  }, 2800);
}

function ensureOverlay() {
  let overlay = document.getElementById('overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'overlay';
    overlay.className = 'overlay';
    overlay.innerHTML = '<div class="overlay__backdrop" data-close="1"></div><div class="overlay__panel" role="dialog" aria-modal="true"></div>';
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (event) => {
      if (event.target.dataset.close) closeOverlay();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeOverlay();
    });
  }
  return overlay;
}

export function closeOverlay() {
  const overlay = document.getElementById('overlay');
  if (!overlay) return;
  overlay.classList.remove('is-open');
  document.body.classList.remove('is-locked');
  window.setTimeout(() => {
    const panel = overlay.querySelector('.overlay__panel');
    if (panel) panel.innerHTML = '';
  }, 180);
}

export function openDrawer({ title, subtitle = '', body = '', footer = '', wide = false }) {
  const overlay = ensureOverlay();
  const panel = overlay.querySelector('.overlay__panel');
  panel.className = `overlay__panel overlay__panel--drawer ${wide ? 'is-wide' : ''}`;
  panel.innerHTML = `
    <div class="drawer__head">
      <div>
        <h2>${esc(title)}</h2>
        ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
      </div>
      <button class="icon-btn" data-close="1" aria-label="关闭">${icon('x', 18)}</button>
    </div>
    <div class="drawer__body">${body}</div>
    ${footer ? `<div class="drawer__foot">${footer}</div>` : ''}
  `;
  overlay.classList.add('is-open');
  document.body.classList.add('is-locked');
  panel.querySelectorAll('[data-close="1"]').forEach((btn) => btn.addEventListener('click', closeOverlay));
  return panel;
}

export function openModal({ title, body = '', footer = '', wide = false }) {
  const overlay = ensureOverlay();
  const panel = overlay.querySelector('.overlay__panel');
  panel.className = `overlay__panel overlay__panel--modal ${wide ? 'is-wide' : ''}`;
  panel.innerHTML = `
    <div class="drawer__head">
      <div><h2>${esc(title)}</h2></div>
      <button class="icon-btn" data-close="1" aria-label="关闭">${icon('x', 18)}</button>
    </div>
    <div class="drawer__body">${body}</div>
    ${footer ? `<div class="drawer__foot">${footer}</div>` : ''}
  `;
  overlay.classList.add('is-open');
  document.body.classList.add('is-locked');
  panel.querySelectorAll('[data-close="1"]').forEach((btn) => btn.addEventListener('click', closeOverlay));
  return panel;
}

export function confirmDialog(message, onConfirm) {
  const panel = openModal({
    title: '请确认',
    body: `<p class="modal-copy">${esc(message)}</p>`,
    footer: `<button class="btn btn--ghost" data-close="1">取消</button><button class="btn btn--danger" id="confirm-ok">确认</button>`,
  });
  panel.querySelectorAll('[data-close="1"]').forEach((btn) => btn.addEventListener('click', closeOverlay));
  panel.querySelector('#confirm-ok').addEventListener('click', () => {
    closeOverlay();
    onConfirm();
  });
}

export function downloadFile(filename, content, type = 'text/markdown;charset=utf-8') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function emptyState(title, desc, iconName = 'layers') {
  return `<div class="empty"><div class="empty__icon">${icon(iconName, 22)}</div><h3>${esc(title)}</h3><p>${esc(desc)}</p></div>`;
}
