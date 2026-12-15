// Live voice chat in a room: phone to phone audio (WebRTC), set up through the room's live channel.
// Everyone in voice connects to everyone else in voice, up to MAX people.
// The connection servers come from public.voice_ice(): STUN to find a direct route, and a relay (TURN)
// with a short-lived password for when phones can't reach each other directly, as often on mobile data.
//
// How it stays healthy:
// - Each join gets its own session id (sid). Messages meant for an older session are ignored, and a
//   player who drops and comes back replaces their old connection, so they reconnect cleanly.
// - Everyone in voice sends a small "ping" every few seconds. A player who vanishes without saying
//   goodbye (app killed, screen locked, network gone) is removed once their pings stop and their
//   audio is down. A ping from someone we don't know yet works like a hello, so a lost hello heals.
// - Only the player with the lower id makes offers, so two offers never cross. A connection that
//   fails, or hangs while connecting, is restarted, and if that doesn't help it is rebuilt from scratch.
//   Each built connection has a number (cg), so late messages for an older one are ignored.
// - A mic that stops (unplugged, permission taken away) turns into listen-only, and unmuting asks for
//   the mic again. Asking for the mic and for the relay password both give up after a while.
{
const MAX = 8;                 // people in voice at once, you included
const PING = 4000;             // how often everyone says "still here"
const GONE = 20000;            // no ping for this long and no audio: they're gone
const SILENT = 75000;          // no ping for this long at all: they're gone even if audio still flows
const STUCK = 15000;           // connecting for this long: restart it
const MIC_WAIT = 20000, ICE_WAIT = 12000, ICE_AGE = 4 * 3600e3;
const STUN = [{urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']}];

let V = null;   // the voice session, see join()
let onChangeIdle = null;
const now = () => Date.now();
const rid = () => Math.random().toString(36).slice(2, 10) + now().toString(36);
const chan = () => (V && (typeof V.ch === 'function' ? V.ch() : V.ch)) || null;
const plain = d => (d && d.toJSON ? d.toJSON() : d);
function send(t, extra) {
  const ch = chan(); if (!ch) return;
  try {
    const r = ch.send({type: 'broadcast', event: 'rtc', payload: {t, from: V.me, sid: V.sid, at: V.at, name: V.name, ...extra}});
    if (r && r.catch) r.catch(() => {});
  } catch (e) {}
}
const to = (id, p) => ({to: id, toSid: p ? p.sid : undefined});
function changed() { if (V && V.onChange) V.onChange(state()); else if (onChangeIdle) onChangeIdle(state()); }
const timeout = (pr, ms) => Promise.race([pr, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

function connState(pc) {
  const s = pc.connectionState;
  if (s) return s;
  const i = pc.iceConnectionState;   // older Safari
  return i === 'checking' ? 'connecting' : i === 'completed' ? 'connected' : i || 'new';
}
function label(p) {
  const s = connState(p.pc);
  return s === 'connected' ? 'connected' : s === 'disconnected' || s === 'failed' || p.tries ? 'reconnecting' : 'connecting';
}
const hasRelay = () => !!(V && Array.isArray(V.ice) && V.ice.some(s => s && s.username && [].concat(s.urls).some(u => /^turns?:/.test(u))));
const liveTrack = () => { const t = V && V.stream && V.stream.getAudioTracks()[0]; return t && t.readyState === 'live' ? t : null; };
function state() {
  if (!V) return {on: false, peers: []};
  return {on: true, joining: V.joining, muted: V.muted, deaf: V.deaf, listenOnly: !V.joining && !liveTrack(), micLost: V.micLost, me: V.me, needTap: V.needTap,
    peers: [...V.peers.entries()].map(([id, p]) => ({id, name: p.name, muted: p.muted, live: connState(p.pc) === 'connected', state: label(p), relay: p.relay}))};
}

// Who is talking: a level meter on each voice, used for the glowing ring on avatars.
function audioCtx() {
  try {
    V.ac = V.ac || new (window.AudioContext || window.webkitAudioContext)();
    if (V.ac.state !== 'running') { const r = V.ac.resume(); if (r && r.catch) r.catch(() => {}); }
  } catch (e) { V.ac = null; }
  return V.ac;
}
function meter(id, stream) {
  try {
    const ac = audioCtx(); if (!ac) return;
    unmeter(id);
    const src = ac.createMediaStreamSource(stream), an = ac.createAnalyser();
    an.fftSize = 512; src.connect(an);
    V.levels.set(id, {src, an, buf: new Uint8Array(an.fftSize), on: false, last: 0});
  } catch (e) {}
}
function unmeter(id) {
  const m = V.levels.get(id); if (!m) return;
  try { m.src.disconnect(); } catch (e) {}
  V.levels.delete(id); paintTalk(id, false);
}
function levels() {
  const t = now();
  for (const [id, m] of V.levels) {
    try { m.an.getByteTimeDomainData(m.buf); } catch (e) { continue; }
    let sum = 0; for (const v of m.buf) { const x = (v - 128) / 128; sum += x * x; }
    const loud = Math.sqrt(sum / m.buf.length) > 0.045 && !(id === V.me && V.muted) && !(id !== V.me && V.peers.get(id)?.muted);
    if (loud) m.last = t;
    const on = t - m.last < 350;
    if (on !== m.on) { m.on = on; paintTalk(id, on); }
  }
}
function paintTalk(id, on) {
  try { document.querySelectorAll(`.av[data-uid="${CSS.escape(id)}"], [data-vid="${CSS.escape(id)}"]`).forEach(el => el.classList.toggle('talking', on)); } catch (e) {}
}

// ---------- connections ----------
let CG = 0;
function makePeer(id, sid, name, at, old) {
  const pc = new RTCPeerConnection({iceServers: V.ice, iceCandidatePoolSize: 2});
  const p = {pc, sid, at: at || 0, name: name || 'Player', muted: false, queue: [], early: [], audio: null, relay: false, tx: null,
    heard: now(), stateAt: now(), tries: 0, lastFix: 0, making: false,
    cg: V.me < id ? (CG = Math.max(now(), CG + 1)) : 0};   // the offerer numbers each connection it builds
  if (old) { p.muted = old.muted; p.heard = old.heard; p.tries = old.tries; p.early = old.early; }
  V.peers.set(id, p);
  const mine = () => V && V.peers.get(id) === p;
  pc.onicecandidate = e => { if (e.candidate && mine()) send('ice', {...to(id, p), cg: p.cg, d: plain(e.candidate)}); };
  pc.ontrack = e => {
    if (!mine()) return;
    const s = (e.streams && e.streams[0]) || new MediaStream([e.track]);
    if (!p.audio) { p.audio = document.createElement('audio'); p.audio.autoplay = true; p.audio.playsInline = true; p.audio.hidden = true; document.body.append(p.audio); }
    p.audio.srcObject = s; p.audio.muted = V.deaf;
    play(p);
    meter(id, s);
  };
  const onState = async () => {
    if (!mine()) return;
    p.stateAt = now();
    const s = connState(pc);
    if (s === 'connected') {
      p.tries = 0;
      play(p);
      // Note whether this voice goes through the relay.
      try { const st = await pc.getStats(); st.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') { const l = st.get(r.localCandidateId); p.relay = !!l && l.candidateType === 'relay'; } }); } catch (e) {}
    }
    if (s === 'failed') fix(id, p);
    changed();
  };
  pc.onconnectionstatechange = onState;
  pc.oniceconnectionstatechange = () => { if (!pc.connectionState) onState(); };
  return p;
}
function play(p) {
  if (!p.audio || V.deaf) return;
  const r = p.audio.play();
  if (r && r.catch) r.catch(() => { if (V && !V.needTap) { V.needTap = true; changed(); } });
}
// Send my mic on this connection (or nothing, when listening only). Changing it needs no new offer.
function attach(p) {
  if (!p.tx) return;
  try { if (p.tx.direction !== 'sendrecv') p.tx.direction = 'sendrecv'; } catch (e) {}
  try { const r = p.tx.sender.replaceTrack(liveTrack()); if (r && r.catch) r.catch(() => {}); } catch (e) {}
}
async function offer(id, restart) {
  const p = V && V.peers.get(id); if (!p || p.making) return;
  p.making = true;
  try {
    if (!p.tx) { p.tx = p.pc.addTransceiver('audio', {direction: 'sendrecv'}); attach(p); }
    if (p.pc.signalingState === 'have-local-offer') await p.pc.setLocalDescription({type: 'rollback'});
    if (p.pc.signalingState !== 'stable') return;
    const o = await p.pc.createOffer(restart ? {iceRestart: true} : {});
    if (!V || V.peers.get(id) !== p) return;
    await p.pc.setLocalDescription(o);
    p.stateAt = now();
    send('offer', {...to(id, p), cg: p.cg, d: plain(p.pc.localDescription)});
  } catch (e) {} finally { p.making = false; }
}
function drop(id, quiet) {
  const p = V && V.peers.get(id); if (!p) return;
  V.peers.delete(id);
  try { p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = p.pc.oniceconnectionstatechange = null; p.pc.close(); } catch (e) {}
  if (p.audio) { try { p.audio.srcObject = null; } catch (e) {} p.audio.remove(); }
  unmeter(id);
  if (!quiet) changed();
}
// Start over with a new connection to the same session. The offerer builds it and offers; its new
// number tells the other side to throw the old connection away.
function renew(id, p) {
  drop(id, true);
  const n = makePeer(id, p.sid, p.name, p.at, p);
  if (V.me < id) offer(id);
  changed();
  return n;
}
// A connection that failed or hangs: the offerer restarts it, and after two tries builds a new one.
// The other side asks the offerer to.
function fix(id, p) {
  const t = now();
  if (t - p.lastFix < 8000) return;
  p.lastFix = t; p.tries++;
  // No relay yet (its fetch failed or timed out when we joined): get it now. Without it, a phone on
  // mobile data can't be reached, so restarting would just fail again. The restart follows once it's in.
  if (!hasRelay() && t - V.iceAt > 10000) { refreshIce(true); return; }
  if (V.me > id) return send('nudge', to(id, p));
  if (p.tries > 2) { p.tries = 0; renew(id, p); return; }
  offer(id, true);
}

// ---------- messages (the room channel's "rtc" broadcast) ----------
async function signal(m) {
  if (!V || !m || typeof m !== 'object' || typeof m.from !== 'string' || typeof m.t !== 'string') return;
  if (m.from === V.me) {
    // The same player joined voice somewhere newer (another tab or phone): this one steps out.
    if (m.sid && m.sid !== V.sid && m.t === 'hello' && (m.at || 0) > V.at) leave('elsewhere');
    return;
  }
  if ((m.to && m.to !== V.me) || (m.toSid && m.toSid !== V.sid)) return;   // for someone else, or for an older session of mine
  if (V.joining) return;                                                    // hello goes out once we're ready
  if (m.t === 'dup') return leave('elsewhere');
  if (m.t === 'full') { if (!V.peers.size) leave('full'); return; }

  let p = V.peers.get(m.from);
  if (p && m.sid && p.sid !== m.sid) {
    if ((m.at || 0) < p.at) { send('dup', {to: m.from, toSid: m.sid}); return; }   // an older session of theirs is still talking
    drop(m.from, true); p = null;                                                   // they came back: start over
  }
  if (m.t === 'bye') { if (p) drop(m.from); return; }
  if (!m.sid) return;
  if (p) { p.heard = now(); if (typeof m.name === 'string' && m.name) p.name = m.name.slice(0, 24); }
  const welcome = () => {
    if (V.peers.size >= MAX - 1) { send('full', {to: m.from, toSid: m.sid}); return null; }
    return makePeer(m.from, m.sid, typeof m.name === 'string' ? m.name.slice(0, 24) : '', m.at);
  };

  if (m.t === 'hello' || m.t === 'ping' || m.t === 're') {
    const fresh = !p;
    if (!p && !(p = welcome())) return;
    if ('muted' in m) p.muted = !!m.muted;
    if (m.t === 'hello' || (fresh && m.t === 'ping')) send('re', {...to(m.from, p), muted: V.muted});
    if (fresh && V.me < m.from) offer(m.from);
    changed();
  } else if (m.t === 'mute') {
    if (p) { p.muted = !!m.muted; changed(); }
  } else if (m.t === 'offer') {
    if (V.me < m.from || !m.d || m.d.type !== 'offer') return;   // only the lower id offers
    if (!p && !(p = welcome())) return;
    const cg = +m.cg || p.cg;
    if (cg < p.cg) return;                                        // late offer for a connection they've replaced
    if (cg > p.cg && p.pc.remoteDescription) p = renew(m.from, p); // they built a new connection
    p.cg = cg;
    p.queue.push(...p.early.filter(e => e.cg === cg).map(e => e.d)); p.early = p.early.filter(e => e.cg > cg);
    try {
      if (p.pc.signalingState !== 'stable' && p.pc.signalingState !== 'have-remote-offer') await p.pc.setLocalDescription({type: 'rollback'});
      await p.pc.setRemoteDescription(m.d);
      if (V.peers.get(m.from) !== p) return;
      if (!p.tx) p.tx = p.pc.getTransceivers().find(t => t.receiver && t.receiver.track && t.receiver.track.kind === 'audio') || null;
      attach(p);
      for (const c of p.queue.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      if (V && V.peers.get(m.from) === p) send('answer', {...to(m.from, p), cg: p.cg, d: plain(p.pc.localDescription)});
    } catch (e) {}
    changed();
  } else if (m.t === 'answer') {
    if (!p || !m.d || p.pc.signalingState !== 'have-local-offer' || (m.cg && +m.cg !== p.cg)) return;
    try { await p.pc.setRemoteDescription(m.d); for (const c of p.queue.splice(0)) await p.pc.addIceCandidate(c).catch(() => {}); } catch (e) {}
  } else if (m.t === 'ice') {
    if (!p || !m.d) return;
    const cg = +m.cg || p.cg;
    if (cg < p.cg) return;
    if (cg > p.cg) { if (p.early.length < 60) p.early.push({cg, d: m.d}); return; }   // for the connection their next offer brings
    if (p.pc.remoteDescription) p.pc.addIceCandidate(m.d).catch(() => {});
    else if (p.queue.length < 60) p.queue.push(m.d);
  } else if (m.t === 'nudge') {
    if (p && V.me < m.from) fix(m.from, p);   // they can't hear us even if we think we're fine: restart (harmless when it works)
  }
}

// ---------- the watchdog: pings, dropping the vanished, fixing stuck connections ----------
function watch() {
  if (!V || V.joining) return;
  const t = now();
  if (t - V.pinged >= PING) { V.pinged = t; send('ping', {muted: V.muted}); }
  for (const [id, p] of [...V.peers]) {
    const s = connState(p.pc), quiet = t - p.heard;
    if (quiet > SILENT || (quiet > GONE && s !== 'connected')) { drop(id); continue; }
    if (s === 'failed' || (s === 'disconnected' && t - p.stateAt > 5000) || ((s === 'new' || s === 'connecting') && t - p.stateAt > STUCK)) fix(id, p);
  }
  if (t - V.iceAt > ICE_AGE) refreshIce();
}
// The relay password lasts 6 hours: fetch a new one now and then for long sessions.
// restart: also restart every connection that isn't working, so it tries the relay it didn't have.
async function refreshIce(restart) {
  const mine = V; mine.iceAt = now();
  try {
    const ice = await timeout(Promise.resolve().then(mine.getIce), ICE_WAIT);
    if (V !== mine || !Array.isArray(ice) || !ice.length) return;
    V.ice = ice;
    for (const p of V.peers.values()) try { p.pc.setConfiguration({...p.pc.getConfiguration(), iceServers: ice}); } catch (e) {}
    if (restart) for (const [id, p] of V.peers) if (connState(p.pc) !== 'connected') { p.lastFix = 0; fix(id, p); }
  } catch (e) {}
}

// ---------- the mic ----------
function getMic() {
  return timeout(navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}, video: false}), MIC_WAIT);
}
function useMic(stream) {
  const old = V.stream;
  V.stream = stream; V.micLost = false;
  const tr = stream.getAudioTracks()[0];
  if (tr) {
    tr.enabled = !V.muted;
    tr.onended = () => {
      if (!V || V.stream !== stream) return;
      V.micLost = true; V.muted = true;          // the mic stopped: carry on listening
      send('mute', {muted: true});
      for (const p of V.peers.values()) attach(p);
      unmeter(V.me); changed();
    };
  }
  meter(V.me, stream);
  for (const p of V.peers.values()) attach(p);
  if (old && old !== stream) old.getTracks().forEach(t => { t.onended = null; t.stop(); });
}

// ---------- page events ----------
function onVisible() {
  if (!V || document.hidden) return;
  audioCtx();
  for (const p of V.peers.values()) play(p);
  V.pinged = 0; watch();
  if (V.stream && !liveTrack() && !V.micLost) VOICE.mute(false);   // iPhone can stop the mic in the background
}
function onTap() {
  if (!V) return;
  audioCtx();
  const was = V.needTap; V.needTap = false;
  for (const p of V.peers.values()) play(p);
  if (was) changed();
}
function onOnline() {
  if (!V) return;
  V.pinged = 0; watch();
  for (const [id, p] of V.peers) if (connState(p.pc) !== 'connected') { p.lastFix = 0; fix(id, p); }
}
// The phone moved between Wi-Fi and mobile data: the old route is dead even if it still says
// "connected", so restart every connection (an ICE restart keeps the call, only the route changes).
let netTimer = 0;
function onNetChange() {
  if (!V || V.joining) return;
  clearTimeout(netTimer);
  netTimer = setTimeout(() => {
    if (!V) return;
    if (!hasRelay()) refreshIce();
    V.pinged = 0; watch();
    for (const [id, p] of V.peers) { p.lastFix = 0; p.tries = Math.min(p.tries, 1); fix(id, p); }
  }, 1500);
}
const netInfo = () => navigator.connection || null;

function leave(reason) {
  if (!V) return;
  const v = V;
  if (!v.joining) send('bye');
  for (const id of [...v.peers.keys()]) drop(id, true);
  v.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
  clearInterval(v.timer); clearInterval(v.meterTimer);
  document.removeEventListener('visibilitychange', onVisible);
  document.removeEventListener('pointerdown', onTap, true);
  window.removeEventListener('online', onOnline);
  try { netInfo()?.removeEventListener('change', onNetChange); } catch (e) {}
  clearTimeout(netTimer);
  try { const r = v.ac?.close(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
  paintTalk(v.me, false);
  V = null;
  const st = {...state(), reason: reason || 'left'};
  if (v.onChange) v.onChange(st); else if (onChangeIdle) onChangeIdle(st);
}

window.VOICE = {
  supported: () => !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
  // opts: {channel (the room's Supabase channel, or a function returning it), me, name,
  //        getIce (async, returns iceServers), onChange(state)}. When voice ends, state.reason says why:
  //        'left', 'closed', 'full' (voice already has MAX people) or 'elsewhere' (joined on another tab or phone).
  async join(opts) {
    if (V) return state();
    V = {ch: opts.channel, me: opts.me, name: opts.name, sid: rid(), at: now(), peers: new Map(), levels: new Map(),
      muted: false, deaf: false, micLost: false, needTap: false, onChange: opts.onChange, getIce: opts.getIce,
      stream: null, ice: STUN, iceAt: now(), pinged: 0, joining: true};
    const mine = V;
    changed();
    const [mic, ice] = await Promise.allSettled([getMic(), timeout(Promise.resolve().then(opts.getIce), ICE_WAIT)]);
    if (V !== mine) {   // they left while we were still setting up
      if (mic.status === 'fulfilled') mic.value.getTracks().forEach(t => t.stop());
      return state();
    }
    if (mic.status === 'fulfilled') useMic(mic.value); else { V.muted = true; V.micError = String(mic.reason && (mic.reason.name || mic.reason.message) || ''); }
    if (ice.status === 'fulfilled' && Array.isArray(ice.value) && ice.value.length) V.ice = ice.value;
    V.joining = false;
    V.timer = setInterval(watch, 1000);
    V.meterTimer = setInterval(() => { if (V) levels(); }, 120);
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('pointerdown', onTap, true);
    window.addEventListener('online', onOnline);
    try { netInfo()?.addEventListener('change', onNetChange); } catch (e) {}
    send('hello', {muted: V.muted}); V.pinged = now();
    changed();
    return {...state(), micError: V.micError};
  },
  leave,
  // Call when the room channel (re)connects: says hello again so everyone finds each other.
  resync() { if (V && !V.joining) { send('hello', {muted: V.muted}); V.pinged = now(); } },
  mute(on) {
    if (!V || V.joining) return state();
    const want = on === undefined ? !V.muted : !!on;
    if (!want && !liveTrack()) {   // unmuting with no working mic: ask for it again
      const mine = V;
      if (mine.askingMic) return state();
      mine.askingMic = true;
      getMic().then(s => {
        if (V !== mine) return s.getTracks().forEach(t => t.stop());
        V.muted = false; useMic(s); send('mute', {muted: false}); changed();
      }).catch(() => { if (V === mine) { V.micLost = true; changed(); } })
        .finally(() => { mine.askingMic = false; });
      return {...state(), asking: true};
    }
    V.muted = want;
    V.stream?.getAudioTracks().forEach(t => { t.enabled = !V.muted; });
    send('mute', {muted: V.muted}); changed(); return state();
  },
  speaker(on) {
    if (!V) return state();
    V.deaf = on === undefined ? !V.deaf : !on;
    for (const p of V.peers.values()) if (p.audio) { p.audio.muted = V.deaf; play(p); }
    changed(); return state();
  },
  signal,
  state,
  MAX,
  // Repaint the talking rings after the page redraws its avatars.
  repaint() { if (V) for (const [id, m] of V.levels) if (m.on) paintTalk(id, true); },
  set onIdle(f) { onChangeIdle = f; }
};
window.addEventListener('pagehide', () => leave('closed'));
}
