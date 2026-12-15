// Swipe actions on list rows, the way iPhone lists do them.
// Swipe a row left for its trailing actions (the red, destructive one sits at the edge), or right for its leading ones.
// Drag far enough and the edge action runs by itself. Tap outside, scroll, or press Escape to close.
// Works with touch, a mouse drag, and right-click or the keyboard's menu key (which open the trailing actions).
//
//   SWIPE.bind(listEl, '.room', row => ({lead: [...], trail: [...]}))
// Each action: {label, icon (svg string), tone: 'red' | 'blue' | 'orange' | 'gray' | 'green', run(row)}.
// The edge action is the first one in each list. A run() that returns a promise keeps the row open until it settles.
(() => {
  const W = 76;           // width of one action button
  const SLOP = 8;         // px before we decide a drag is sideways or a scroll
  const FULL = 0.62;      // drag past this share of the row to run the edge action
  let open = null;        // the row that's open: {wrap, side, close}
  let swallow = false;    // a tap that only closed an open row shouldn't also open the link under it
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function closeOpen(instant) { if (open) open.close(instant); }

  document.addEventListener('pointerdown', e => {
    if (!open) return;
    if (open.wrap.contains(e.target) && e.target.closest('.swa')) return;   // tapping one of its actions
    const inRow = e.target.closest('.sw');
    closeOpen();
    if (inRow) swallow = true;                                            // iPhone: the first tap only closes
  }, true);
  document.addEventListener('click', e => { if (swallow) { swallow = false; if (e.target.closest('.sw')) { e.preventDefault(); e.stopPropagation(); } } }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) { const w = open.wrap; closeOpen(); w.querySelector('.swc')?.focus(); } });
  window.addEventListener('scroll', () => closeOpen(), {passive: true, capture: true});
  window.addEventListener('hashchange', () => closeOpen(true));
  window.addEventListener('resize', () => closeOpen(true));

  const btnHtml = (a, i) => `<button type="button" class="swb ${a.tone || 'gray'}" data-i="${i}" tabindex="-1">${a.icon || ''}<span>${a.label}</span></button>`;

  function wrapRow(row, acts) {
    const wrap = document.createElement('div');
    wrap.className = 'sw sw-' + row.classList[0];
    row.parentNode.insertBefore(wrap, row);
    // Leading actions read left to right with the edge one first; trailing ones end with the edge one on the right.
    const lead = acts.lead || [], trail = acts.trail || [];
    wrap.innerHTML = (lead.length ? `<div class="swa swlead" role="group" aria-label="Actions">${lead.map((a, i) => btnHtml(a, i)).join('')}</div>` : '') +
      (trail.length ? `<div class="swa swtrail" role="group" aria-label="Actions">${trail.map((a, i) => btnHtml(a, i)).reverse().join('')}</div>` : '');
    wrap.appendChild(row);
    row.classList.add('swc');
    row.setAttribute('draggable', 'false');
    row.querySelectorAll('img').forEach(i => i.setAttribute('draggable', 'false'));
    const panes = {lead: wrap.querySelector('.swa.swlead'), trail: wrap.querySelector('.swa.swtrail')};
    const n = {lead: lead.length, trail: trail.length};
    let x = 0, side = null;

    const paint = (px, animate) => {
      x = px;
      const t = animate && !reduce() ? 'transform .28s cubic-bezier(.2,.8,.2,1)' : 'none';
      row.style.transition = t; row.style.transform = px ? `translate3d(${px}px,0,0)` : '';
      for (const s of ['lead', 'trail']) {
        const p = panes[s]; if (!p) continue;
        const w = s === 'lead' ? Math.max(0, px) : Math.max(0, -px);
        p.style.transition = animate && !reduce() ? 'width .28s cubic-bezier(.2,.8,.2,1)' : 'none';
        p.style.width = w + 'px';
        // Past the full-swipe point the edge action takes the whole space, as on iPhone.
        p.classList.toggle('full', w > wrap.clientWidth * FULL);
      }
      wrap.classList.toggle('open', !!px);
    };
    const setTab = on => wrap.querySelectorAll('.swb').forEach(b => { b.tabIndex = on && b.closest('.swa.sw' + side) ? 0 : -1; });
    const close = instant => { paint(0, !instant); side = null; setTab(false); if (open && open.wrap === wrap) open = null; };
    const show = s => {
      if (!n[s]) return close();
      if (open && open.wrap !== wrap) closeOpen();
      side = s; paint((s === 'lead' ? 1 : -1) * n[s] * W, true);
      open = {wrap, side: s, close}; setTab(true);
      try { localStorage.setItem('gn_swiped', '1'); } catch (_) {}
      document.querySelectorAll('.swhint').forEach(h => h.remove());
    };
    const run = async (s, i) => {
      const a = (s === 'lead' ? lead : trail)[i]; if (!a) return;
      wrap.classList.add('busy');
      try { await a.run(row); } finally { if (wrap.isConnected) { wrap.classList.remove('busy'); close(); } }
    };

    wrap.addEventListener('click', e => {
      const b = e.target.closest('.swb'); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      run(b.closest('.swa').classList.contains('swlead') ? 'lead' : 'trail', +b.dataset.i);
    });
    // Right-click, a long press on Android, or the keyboard's menu key open the trailing actions (or the leading ones if there are none).
    row.addEventListener('contextmenu', e => { if (!n.trail && !n.lead) return; e.preventDefault(); show(n.trail ? 'trail' : 'lead'); wrap.querySelector('.swa.sw' + side + ' .swb')?.focus({preventScroll: true}); });

    let d = null;
    row.addEventListener('pointerdown', e => {
      if (e.button !== 0 || wrap.classList.contains('busy')) return;
      d = {id: e.pointerId, x0: e.clientX, y0: e.clientY, base: x, mode: null, t0: performance.now(), moved: false};
    });
    row.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      if (!d.mode) {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        d.mode = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
        if (d.mode === 'y') { d = null; return; }
        if (open && open.wrap !== wrap) closeOpen();
        try { row.setPointerCapture(e.pointerId); } catch (_) {}
        wrap.classList.add('drag');
      }
      d.moved = true;
      let px = d.base + dx;
      // No actions on that side, or past the end of the row: resist like a rubber band.
      const max = n.lead ? wrap.clientWidth : 0, min = n.trail ? -wrap.clientWidth : 0;
      if (px > max) px = max + (px - max) * 0.25;
      if (px < min) px = min + (px - min) * 0.25;
      paint(px, false);
      e.preventDefault();
    });
    const end = e => {
      if (!d || e.pointerId !== d.id) return;
      const was = d; d = null;
      wrap.classList.remove('drag');
      if (was.mode !== 'x') return;
      swallow = true; setTimeout(() => { swallow = false; }, 400);   // the click that ends a drag isn't a tap
      const w = wrap.clientWidth, v = (e.clientX - was.x0) / Math.max(1, performance.now() - was.t0);   // px per ms
      if (x < 0 && n.trail) {
        if (-x > w * FULL) { paint(-w, true); return run('trail', 0); }
        return -x > (n.trail * W) / 2 || v < -0.5 ? show('trail') : close();
      }
      if (x > 0 && n.lead) {
        if (x > w * FULL) { paint(w, true); return run('lead', 0); }
        return x > (n.lead * W) / 2 || v > 0.5 ? show('lead') : close();
      }
      close();
    };
    row.addEventListener('pointerup', end);
    row.addEventListener('pointercancel', e => { if (d && e.pointerId === d.id) { d = null; wrap.classList.remove('drag'); close(); } });
    row.addEventListener('dragstart', e => e.preventDefault());
    return wrap;
  }

  // Wrap every row in the list that has actions. Call again after the list is redrawn.
  function bind(list, sel, actionsFor) {
    if (!list) return;
    if (open && !open.wrap.isConnected) open = null;
    list.querySelectorAll(sel).forEach(row => {
      if (row.closest('.sw')) return;
      const acts = actionsFor(row) || {};
      if (!(acts.lead || []).length && !(acts.trail || []).length) return;
      wrapRow(row, acts);
    });
  }

  // An iPhone-style action sheet to confirm something that can't be undone. Resolves true if confirmed.
  function confirm({title, text, ok, cancel = 'Cancel'}) {
    return new Promise(res => {
      const s = window.GN.sheet(`<div class="swconf"><h2>${title}</h2>${text ? `<p class="lead">${text}</p>` : ''}
        <button class="btn swdel" type="button" data-ok>${ok}</button><button class="btn soft" type="button" data-x>${cancel}</button></div>`);
      let done = false;
      const fin = v => { if (done) return; done = true; s.close(); res(v); };
      s.el.querySelector('[data-ok]').onclick = () => fin(true);
      s.el.querySelector('[data-x]').onclick = () => fin(false);
      // Closing the sheet any other way (tap outside, ×, Escape) cancels.
      new MutationObserver((_, o) => { if (!s.el.isConnected) { o.disconnect(); fin(false); } }).observe(document.body, {childList: true});
      s.el.querySelector('[data-x]').focus({preventScroll: true});
    });
  }

  window.SWIPE = {bind, close: closeOpen, confirm};
})();
