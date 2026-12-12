const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(c));
  return e;
}
function msg(el, kind, text, list) {
  el.replaceChildren();
  if (!text && !(list && list.length)) return;
  el.append(h('div', { class: 'msg ' + kind }, text || '', list && list.length ? h('ul', {}, list.map((x) => h('li', {}, x))) : ''));
}
async function api(url, body, opts = {}) {
  const method = opts.method || (body !== undefined ? 'POST' : 'GET');
  const r = await fetch(url, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (r.status === 401) { location.href = '/login.html?next=' + encodeURIComponent(location.pathname); throw new Error('انتهت الجلسة'); }
  if (!r.ok) { let m = 'حدث خطأ'; try { m = (await r.json()).fehler || m; } catch {} throw new Error(m); }
  return opts.raw ? r : r.json();
}
function busy(btn, on, label) { btn.disabled = on; btn.dataset.l = btn.dataset.l || btn.textContent; btn.innerHTML = on ? '<span class="spin"></span>' + label : btn.dataset.l; }
const fmtAmount = (n) => n == null ? '' : new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const STATUS_AR = { entwurf: 'مسودة', gesendet: 'مُرسل', angenommen: 'مقبول', abgelehnt: 'مرفوض', storniert: 'ملغى' };

// gemeinsame Kopfzeile
function navbar(active, extra) {
  const link = (href, id, t) => h('a', { href, class: id === active ? 'on' : '' }, t);
  return h('header', {}, h('h1', {}, 'مولّد عروض الأسعار'),
    h('nav', {}, link('/', 'write', '✎ كتابة عرض'), link('/offers.html', 'offers', '▤ العروض المحفوظة'), link('/settings.html', 'settings', '⚙ الإعدادات')),
    h('span', { class: 'nr', id: 'firma' }, extra || ''));
}
