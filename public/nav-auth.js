// Gemeinsame Kopfzeile für alle Seiten: Rollen-Prüfung, Benutzermenü (Avatar), automatisches Ausblenden beim Scrollen,
// und auf dem Handy eine untere Tab-Leiste statt der oberen Navigation.
(function () {
  const RANK = { viewer: 1, editor: 2, admin: 3 };
  const NEED = { '/': 'editor', '/settings.html': 'admin', '/users.html': 'admin', '/audit.html': 'admin' };
  const LBL = { viewer: 'مشاهد', editor: 'محرر', admin: 'مدير' };
  window.ME = fetch('/api/me').then((r) => { if (r.status === 401) { location.href = '/login.html?next=' + encodeURIComponent(location.pathname); return new Promise(() => {}); } return r.json(); });
  window.canDo = (role) => window.ME.then((m) => RANK[m.user.role] >= RANK[role]);

  const CSS = `
  header{position:sticky;top:0;z-index:60;transition:transform .25s ease}
  header.hide{transform:translateY(-110%)}
  .avatar{width:38px;height:38px;min-height:0!important;padding:0!important;border-radius:50%!important;border:0!important;background:var(--blue)!important;color:#fff!important;font-weight:700;font-size:16px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
  .umenu{position:absolute;top:calc(100% + 6px);inset-inline-end:12px;min-width:230px;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:14px;box-shadow:0 8px 28px rgba(0,0,0,.22);padding:6px;z-index:70;font-size:15px}
  .umenu[hidden]{display:none}
  .umenu .who{padding:10px 12px 8px;border-bottom:1px solid var(--line);margin-bottom:4px}
  .umenu .who b{display:block} .umenu .who small{color:var(--mute)}
  .umenu a,.umenu button{display:flex;gap:10px;align-items:center;width:100%;text-align:start;padding:10px 12px;border-radius:9px;color:inherit;text-decoration:none;background:transparent;border:0;font:inherit;cursor:pointer;min-height:44px}
  .umenu a:hover,.umenu button:hover{background:rgba(0,112,192,.10)}
  .umenu .out{color:#b00020;border-top:1px solid var(--line);border-radius:0 0 9px 9px;margin-top:4px}
  .tabbar{display:none}
  @media (max-width:700px){
    header{padding:8px 14px!important;gap:10px!important;flex-wrap:nowrap!important}
    header h1{font-size:16px!important;flex:1}
    header nav,header .nr{display:none!important}
    .tabbar{display:flex;position:fixed;bottom:0;left:0;right:0;z-index:60;background:var(--card);border-top:1px solid var(--line);padding:6px 8px calc(6px + env(safe-area-inset-bottom));gap:4px;transition:transform .25s ease}
    .tabbar.hide{transform:translateY(110%)}
    .tabbar a{flex:1;display:flex;flex-direction:column;align-items:center;gap:1px;padding:6px 4px;border-radius:12px;color:var(--mute);text-decoration:none;font-size:12px}
    .tabbar a i{font-style:normal;font-size:20px;line-height:1.1}
    .tabbar a.on{color:var(--blue);background:rgba(0,112,192,.10);font-weight:600}
    body{padding-bottom:calc(68px + env(safe-area-inset-bottom))!important}
    .umenu{inset-inline-end:8px;inset-inline-start:8px;min-width:0}
  }`;

  document.addEventListener('DOMContentLoaded', async () => {
    const m = await window.ME; const role = m.user.role;
    const need = NEED[location.pathname === '/index.html' ? '/' : location.pathname];
    if (need && RANK[role] < RANK[need]) { location.replace(RANK[role] >= 2 ? '/' : '/offers.html'); return; }
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    const header = document.querySelector('header'); const nav = header && header.querySelector('nav'); if (!header || !nav) return;
    nav.querySelectorAll('a').forEach((a) => { const n = NEED[a.getAttribute('href')]; if (n && RANK[role] < RANK[n]) a.remove(); });
    nav.querySelectorAll('a[href="/users.html"],a[href="/audit.html"]').forEach((a) => a.remove());   // diese Links liegen im Benutzermenü

    // untere Tab-Leiste (nur Handy, per CSS)
    const bar = document.createElement('div'); bar.className = 'tabbar';
    nav.querySelectorAll('a').forEach((a) => {
      const [icon, ...rest] = a.textContent.trim().split(' '); const t = document.createElement('a'); t.href = a.getAttribute('href'); if (a.classList.contains('on')) t.className = 'on';
      const i = document.createElement('i'); i.textContent = icon; t.append(i, rest.join(' ').replace('العروض المحفوظة', 'العروض').replace('كتابة عرض', 'كتابة')); bar.append(t);
    });
    document.body.append(bar);

    // Benutzermenü
    const item = (href, ico, text) => { const a = document.createElement('a'); a.href = href; a.append(Object.assign(document.createElement('span'), { textContent: ico }), text); return a; };
    const menu = document.createElement('div'); menu.className = 'umenu'; menu.hidden = true;
    const who = document.createElement('div'); who.className = 'who';
    const b = document.createElement('b'); b.textContent = m.open ? 'الوضع المحلي (بدون حسابات)' : m.user.name; const sm = document.createElement('small'); sm.textContent = m.open ? 'أنشئ حساب مدير لتفعيل تسجيل الدخول' : `${m.user.username} · ${LBL[role]}`;
    who.append(b, sm); menu.append(who);
    if (!m.open) menu.append(item('/account.html', '⚙', 'إعدادات المستخدم وكلمة المرور'));
    if (role === 'admin') { menu.append(item('/users.html', '👥', 'إدارة المستخدمين')); menu.append(item('/audit.html', '🧾', 'سجل التدقيق')); }
    if (!m.open) {
      const out = document.createElement('button'); out.className = 'out'; out.append(Object.assign(document.createElement('span'), { textContent: '⎋' }), 'تسجيل الخروج');
      out.onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.href = '/login.html'; }; menu.append(out);
    }
    const av = document.createElement('button'); av.className = 'avatar'; av.setAttribute('aria-label', 'قائمة المستخدم'); av.setAttribute('aria-haspopup', 'true');
    av.textContent = (m.open ? '👤' : (m.user.name || m.user.username).trim().charAt(0).toUpperCase());
    const toggle = (v) => { menu.hidden = v === undefined ? !menu.hidden : !v; av.setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) show(); };
    av.onclick = (e) => { e.stopPropagation(); toggle(); };
    document.addEventListener('click', (e) => { if (!menu.contains(e.target)) toggle(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });
    header.append(av, menu);

    // automatisch ausblenden: nach unten scrollen = weg, nach oben = zurück
    const setHdr = () => document.documentElement.style.setProperty('--hdr', header.classList.contains('hide') ? '0px' : header.offsetHeight + 'px');
    function show() { header.classList.remove('hide'); bar.classList.remove('hide'); setHdr(); }
    let last = scrollY;
    addEventListener('scroll', () => {
      const y = Math.max(0, scrollY); if (Math.abs(y - last) < 8) return;
      const hide = y > last && y > 90 && menu.hidden && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && !document.activeElement.isContentEditable;
      header.classList.toggle('hide', hide); bar.classList.toggle('hide', hide); setHdr(); last = y;
    }, { passive: true });
    setHdr(); addEventListener('resize', setHdr);
  });
})();
