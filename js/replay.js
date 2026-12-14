// Match replays: plays a finished game back roll by roll on a canvas, and records the same
// canvas as a short video clip to share (WhatsApp or anything else the phone's share sheet offers).
// Works from a saved game (a row of public.game_results), so it needs nothing new in the database.
window.REPLAY = (() => {
  const COLORS = ['#2ec4b6', '#ffc94d', '#ff8fa3', '#8ecae6', '#b9e769', '#f4a261', '#cdb4db', '#ffd6a5', '#a0e7e5', '#ffadad', '#caffbf', '#bdb2ff'];
  const PIPS = {1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8]};
  const W = 720, H = 1000;

  // Every roll in the order it was played, with each player's score after it.
  function steps(g) {
    const ps = [...g.players].sort((a, b) => a.seat - b.seat);
    const score = Object.fromEntries(ps.map(p => [p.user_id, 0]));
    const out = [];
    const push = (p, dice, label, kind) => out.push({seat: ps.indexOf(p), dice, label, kind, scores: ps.map(x => score[x.user_id])});
    if (g.game === 'snakes') {
      const left = ps.map(p => [...(p.results || [])]), six = g.rules?.six !== false;
      let guard = 0;
      while (left.some(l => l.length) && guard++ < 2000) {
        ps.forEach((p, i) => {
          let n = 0;
          while (left[i].length) {
            const r = left[i].shift(); n = r.d === 6 ? n + 1 : 0;
            score[p.user_id] = r.to;
            const label = r.via === 'ladder' ? `Ladder! ${r.land} up to ${r.to}` : r.via === 'snake' ? `Snake! ${r.land} down to ${r.to}`
              : r.over ? `Too far. Stays on ${r.from}` : r.to === 100 ? 'Square 100!' : `${r.from} to ${r.to}`;
            push(p, [r.d], label, r.via || (r.to === 100 ? 'win' : ''));
            if (!(r.d === 6 && six && n < 3 && r.to !== 100)) break;
          }
        });
      }
      return out;
    }
    ps.forEach(p => (p.results || []).forEach(r => {
      const chain = r.rolls || [];
      chain.forEach((dice, k) => {
        const last = k === chain.length - 1;
        if (!last) return push(p, dice, 'Double six! Roll again', 'six');
        if (r.cancelled) return push(p, dice, 'Three double sixes. Cancelled!', 'cancel');
        score[p.user_id] += r.value || 0;
        push(p, dice, `${r.so ? 'Super over: ' : ''}+${r.value}${chain.length > 1 ? ' from the chain' : ''}`, r.so ? 'so' : '');
      });
    }));
    return out;
  }

  const rr = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  // Dice skins and board themes from the locker, so a clip shows the dice each player rolled with.
  // [face colour, second face colour for a gradient, pip colour, pip glow]
  const DICE = {classic: ['#fffdf6', null, '#2a1418'], ruby: ['#c42a40', '#9b1b2e', '#fff3f0'], ocean: ['#1e88c7', '#15649a', '#f0fbff'],
    emerald: ['#1f9d5a', '#147a44', '#f2fff6'], marble: ['#fdfcfa', '#d8d3cc', '#2a2a2a'], ice: ['#f4fdff', '#bfe6f5', '#1b5d7a'],
    midnight: ['#1c1c2e', '#2a2a44', '#f6e7a8'], candy: ['#ffd1e6', '#fff', '#7a0f45'], neon: ['#111', '#222', '#39ff88', '#39ff88'],
    wood: ['#d3a06a', '#b98049', '#3a2210'], gold: ['#ffe48a', '#e0a92c', '#5a3a08'], galaxy: ['#7a5cff', '#0c0626', '#fff', '#c9b8ff'],
    lava: ['#5a1200', '#1a0806', '#ff7a1a', '#ff3d00']};
  const BOARD = {classic: ['#c42a40', '#5c0d1a'], emerald: ['#1d8a50', '#0f5a33'], ocean: ['#1a6aa8', '#0d3f6b'], midnight: ['#2a2a4a', '#12121f'],
    royal: ['#6a2a9a', '#3d145e'], wood: ['#a5703a', '#6b4220'], sunset: ['#b5483e', '#6e1f3a'], sakura: ['#a8406e', '#6a1f45'], desert: ['#95581f', '#6e3c14'],
    arctic: ['#22789a', '#0f4458'], galaxy: ['#3a2780', '#140c30'], arcade: ['#1c1c48', '#080818']};
  function die(c, x, y, s, v, tilt, skin) {
    const d = DICE[skin] || DICE.classic;
    c.save(); c.translate(x + s / 2, y + s / 2); c.rotate(tilt || 0);
    c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 18; c.shadowOffsetY = 8;
    let face = d[0];
    if (d[1]) { face = c.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2); face.addColorStop(0, d[0]); face.addColorStop(1, d[1]); }
    rr(c, -s / 2, -s / 2, s, s, s * .18); c.fillStyle = face; c.fill(); c.shadowColor = 'transparent';
    c.fillStyle = skin && skin !== 'classic' ? d[2] : v === 6 ? '#c42a40' : '#2a1418';
    if (d[3]) { c.shadowColor = d[3]; c.shadowBlur = s * .12; }
    (PIPS[v] || []).forEach(k => { c.beginPath(); c.arc(-s / 2 + s * (.22 + .28 * (k % 3)), -s / 2 + s * (.22 + .28 * Math.floor(k / 3)), s * .085, 0, 7); c.fill(); });
    c.restore();
  }
  const fit = (c, text, max, size, weight = 800, font = 'Nunito') => { let s = size; do { c.font = `${weight} ${s}px ${font}, sans-serif`; s -= 2; } while (c.measureText(text).width > max && s > 12); return text; };

  // Draws the replay at time t (ms). Returns false once it is over.
  function draw(c, g, st, t, o) {
    const step = o.stepMs, n = st.length, end = n * step, ps = [...g.players].sort((a, b) => a.seat - b.seat);
    const i = Math.min(n - 1, Math.floor(t / step)), into = (t - i * step) / step, over = t >= end;
    const cur = st[i];
    const bd = BOARD[o.board] || BOARD.classic, grd = c.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, bd[0]); grd.addColorStop(1, bd[1]);
    c.fillStyle = grd; c.fillRect(0, 0, W, H);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#ffc94d';
    c.font = '48px "Lilita One", sans-serif'; c.fillText('Game Night', W / 2, 62);
    c.fillStyle = 'rgba(255,255,255,.9)'; fit(c, `${o.title} · ${g.room_name}`, W - 80, 24); c.fillText(`${o.title} · ${g.room_name}`, W / 2, 108);
    // players
    const rowH = Math.min(86, 340 / ps.length), top = 150;
    ps.forEach((p, k) => {
      const y = top + k * rowH, on = !over && cur && cur.seat === k;
      const sc = over ? p.score : cur ? (into < .45 && cur.seat === k ? (i > 0 ? st[i - 1].scores[k] : 0) : cur.scores[k]) : 0;
      rr(c, 40, y, W - 80, rowH - 10, 18); c.fillStyle = on ? 'rgba(255,201,77,.28)' : 'rgba(0,0,0,.22)'; c.fill();
      if (on) { c.strokeStyle = '#ffc94d'; c.lineWidth = 3; c.stroke(); }
      const r = (rowH - 10) * .34, cx = 40 + 18 + r, cy = y + (rowH - 10) / 2;
      c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = COLORS[k % COLORS.length]; c.fill();
      c.fillStyle = '#2a1418'; c.font = `900 ${Math.round(r)}px Nunito, sans-serif`; c.fillText((p.name || '?')[0].toUpperCase(), cx, cy + 1);
      c.textAlign = 'left'; c.fillStyle = '#fff'; fit(c, p.name, W - 320, Math.min(30, rowH * .38)); c.fillText(p.name, cx + r + 16, cy);
      if (g.game === 'snakes') { rr(c, W - 250, cy - 6, 120, 12, 6); c.fillStyle = 'rgba(255,255,255,.2)'; c.fill(); rr(c, W - 250, cy - 6, Math.max(12, 120 * sc / 100), 12, 6); c.fillStyle = COLORS[k % COLORS.length]; c.fill(); }
      c.textAlign = 'right'; c.font = `${Math.min(40, rowH * .5)}px "Lilita One", sans-serif`; c.fillStyle = '#ffc94d'; c.fillText(String(sc), W - 64, cy + 2);
      c.textAlign = 'center';
    });
    const midY = top + ps.length * rowH + 40;
    if (over) {
      const win = ps.filter(p => p.rank === 1);
      c.font = '86px sans-serif'; c.fillText('🏆', W / 2, midY + 90);
      c.fillStyle = '#fff'; const wt = win.length > 1 ? `${win.map(p => p.name).join(' and ')} tie!` : `${win[0]?.name || '?'} wins!`;
      fit(c, wt, W - 80, 54, 400, '"Lilita One"'); c.fillText(wt, W / 2, midY + 200);
      c.fillStyle = 'rgba(255,255,255,.85)'; c.font = '800 26px Nunito, sans-serif';
      c.fillText(g.game === 'snakes' ? 'First to square 100' : `${win[0]?.score ?? ''} points`, W / 2, midY + 252);
    } else if (cur) {
      const nd = cur.dice.length, s = nd > 2 ? 130 : 160, gap = 30, x0 = W / 2 - (nd * s + (nd - 1) * gap) / 2;
      const tumbling = into < .35;
      const skin = (o.skins || {})[ps[cur.seat]?.user_id];
      cur.dice.forEach((v, k) => die(c, x0 + k * (s + gap), midY + 10 + (tumbling ? Math.sin(into * 40 + k) * 14 : 0), s, tumbling ? 1 + ((Math.floor(t / 70) + k * 3) % 6) : v, tumbling ? Math.sin(into * 30 + k) * .5 : 0, skin));
      if (!tumbling) {
        c.fillStyle = cur.kind === 'cancel' || cur.kind === 'snake' ? '#ffadad' : cur.kind === 'six' || cur.kind === 'ladder' || cur.kind === 'win' ? '#ffc94d' : '#fff';
        fit(c, cur.label, W - 80, 44, 400, '"Lilita One"'); c.fillText(cur.label, W / 2, midY + s + 80);
      }
      c.fillStyle = 'rgba(255,255,255,.7)'; c.font = '800 24px Nunito, sans-serif';
      c.fillText(`${ps[cur.seat]?.name || ''} is rolling · roll ${i + 1} of ${n}`, W / 2, midY + s + 140);
    }
    c.fillStyle = 'rgba(255,255,255,.75)'; c.font = '800 22px Nunito, sans-serif'; c.fillText(o.footer || 'Play dice with friends on Game Night', W / 2, H - 40);
    return t < end + o.endMs;
  }

  // Shows the replay in a canvas inside `host`. Returns controls.
  function mount(host, g, o = {}) {
    const st = steps(g);
    const opts = {title: o.title || '', footer: o.footer, skins: o.skins || {}, board: o.board || 'classic', stepMs: Math.max(260, Math.min(900, 16000 / Math.max(1, st.length))), endMs: 2600};
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.className = 'rpcv';
    host.innerHTML = ''; host.append(cv);
    const c = cv.getContext('2d');
    let t0 = performance.now(), paused = false, pausedAt = 0, raf = 0, rec = null, onEnd = null, ended = false;
    const loop = now => {
      const t = paused ? pausedAt : now - t0;
      const more = draw(c, g, st, t, opts);
      if (!more && !ended) { ended = true; if (rec) { rec.stop(); rec = null; } paused = true; pausedAt = t; onEnd && onEnd(); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const ctl = {
      steps: st.length,
      restart() { t0 = performance.now(); paused = false; ended = false; },
      toggle() { if (ended) { ctl.restart(); return false; } if (paused) { t0 = performance.now() - pausedAt; paused = false; } else { paused = true; pausedAt = performance.now() - t0; } return paused; },
      get paused() { return paused; },
      set onEnd(f) { onEnd = f; },
      stop() { cancelAnimationFrame(raf); if (rec) try { rec.stop(); } catch (e) {} },
      canRecord: !!(cv.captureStream && window.MediaRecorder),
      // Records the whole replay from the start and resolves with a video File.
      record() {
        return new Promise((res, rej) => {
          if (!ctl.canRecord) return rej(new Error("This browser can't make video clips"));
          const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
          const type = types.find(x => MediaRecorder.isTypeSupported(x)) || '';
          let r;
          try { r = new MediaRecorder(cv.captureStream(30), type ? {mimeType: type, videoBitsPerSecond: 2500000} : undefined); } catch (e) { return rej(e); }
          const parts = [];
          r.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
          r.onstop = () => {
            const mime = (r.mimeType || type || 'video/webm').split(';')[0], ext = mime.includes('mp4') ? 'mp4' : 'webm';
            res(new File(parts, `game-night-replay.${ext}`, {type: mime}));
          };
          r.onerror = e => rej(e.error || new Error('Recording failed'));
          rec = r; r.start(250); ctl.restart();
        });
      }
    };
    return ctl;
  }

  return {steps, mount};
})();
