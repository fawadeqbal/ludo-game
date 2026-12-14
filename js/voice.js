// Live voice chat in a room: phone to phone audio (WebRTC), set up through the room's live channel.
// Everyone who joins voice connects to everyone else in voice (fine for a table of up to about 6).
// The connection servers come from public.voice_ice(): STUN to find a direct route, and a relay (TURN)
// with a short-lived password for when phones can't reach each other directly, as often on mobile data.
{
let V = null;   // {ch, me, name, stream, peers, muted, deaf, ice, onChange, ac, levels, timer}
const send = (t, extra) => { if (V) V.ch.send({type: 'broadcast', event: 'rtc', payload: {t, from: V.me, name: V.name, ...extra}}); };
const changed = () => { if (V && V.onChange) V.onChange(state()); else if (onChangeIdle) onChangeIdle(state()); };
let onChangeIdle = null;

function state() {
  if (!V) return {on: false, peers: []};
  return {on: true, muted: V.muted, deaf: V.deaf, listenOnly: !V.stream, me: V.me,
    peers: [...V.peers.entries()].map(([id, p]) => ({id, name: p.name, muted: p.muted, live: p.pc.connectionState === 'connected', state: p.pc.connectionState, relay: p.relay}))};
}

// Who is talking: a level meter on each voice, used for the glowing ring on avatars.
function meter(id, stream) {
  try {
    V.ac = V.ac || new (window.AudioContext || window.webkitAudioContext)();
    if (V.ac.state === 'suspended') V.ac.resume();
    const src = V.ac.createMediaStreamSource(stream), an = V.ac.createAnalyser();
    an.fftSize = 512; src.connect(an);
    V.levels.set(id, {an, buf: new Uint8Array(an.fftSize), on: false, last: 0});
  } catch (e) {}
}
function tick() {
  if (!V) return;
  const now = Date.now();
  for (const [id, m] of V.levels) {
    m.an.getByteTimeDomainData(m.buf);
    let sum = 0; for (const v of m.buf) { const x = (v - 128) / 128; sum += x * x; }
    const loud = Math.sqrt(sum / m.buf.length) > 0.045 && !(id === V.me && V.muted) && !(id !== V.me && V.peers.get(id)?.muted);
    if (loud) m.last = now;
    const on = now - m.last < 350;
    if (on !== m.on) { m.on = on; paintTalk(id, on); }
  }
}
function paintTalk(id, on) {
  document.querySelectorAll(`.av[data-uid="${CSS.escape(id)}"], [data-vid="${CSS.escape(id)}"]`).forEach(el => el.classList.toggle('talking', on));
}

function peer(id, name) {
  let p = V.peers.get(id);
  if (p) { if (name) p.name = name; return p; }
  const pc = new RTCPeerConnection({iceServers: V.ice, iceCandidatePoolSize: 2});
  p = {pc, name: name || 'Player', muted: false, queue: [], audio: null, relay: false};
  V.peers.set(id, p);
  if (V.stream) V.stream.getTracks().forEach(t => pc.addTrack(t, V.stream));
  else pc.addTransceiver('audio', {direction: 'recvonly'});
  pc.onicecandidate = e => { if (e.candidate) send('ice', {to: id, d: e.candidate.toJSON()}); };
  pc.ontrack = e => {
    const s = e.streams[0] || new MediaStream([e.track]);
    if (!p.audio) { p.audio = document.createElement('audio'); p.audio.autoplay = true; p.audio.playsInline = true; p.audio.hidden = true; document.body.append(p.audio); }
    p.audio.srcObject = s; p.audio.muted = V.deaf; p.audio.play().catch(() => {});
    meter(id, s);
  };
  pc.onconnectionstatechange = async () => {
    if (!V || V.peers.get(id) !== p) return;
    if (pc.connectionState === 'connected') {
      // Note whether this voice goes through the relay.
      try { const st = await pc.getStats(); st.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') { const l = st.get(r.localCandidateId); p.relay = !!l && l.candidateType === 'relay'; } }); } catch (e) {}
    }
    if (pc.connectionState === 'failed' && V.me < id) offer(id, true);
    changed();
  };
  return p;
}
async function offer(id, restart) {
  const p = V.peers.get(id); if (!p) return;
  try {
    const o = await p.pc.createOffer(restart ? {iceRestart: true} : {});
    await p.pc.setLocalDescription(o);
    send('offer', {to: id, d: p.pc.localDescription.toJSON()});
  } catch (e) {}
}
function drop(id) {
  const p = V && V.peers.get(id); if (!p) return;
  try { p.pc.close(); } catch (e) {}
  p.audio?.remove(); V.peers.delete(id); V.levels.delete(id); paintTalk(id, false); changed();
}

// Every set-up message comes through here (the room channel's "rtc" broadcast).
async function signal(m) {
  if (!V || !m || m.from === V.me || (m.to && m.to !== V.me)) return;
  if (m.t === 'hello' || m.t === 're') {
    const fresh = !V.peers.has(m.from), p = peer(m.from, m.name);
    p.muted = !!m.muted;
    if (m.t === 'hello') send('re', {to: m.from, muted: V.muted});
    if (fresh && V.me < m.from) offer(m.from);
    changed();
  } else if (m.t === 'bye') drop(m.from);
  else if (m.t === 'mute') { const p = V.peers.get(m.from); if (p) { p.muted = !!m.muted; changed(); } }
  else if (m.t === 'offer') {
    const p = peer(m.from, m.name);
    try {
      await p.pc.setRemoteDescription(m.d);
      for (const c of p.queue.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      send('answer', {to: m.from, d: p.pc.localDescription.toJSON()});
    } catch (e) {}
    changed();
  } else if (m.t === 'answer') {
    const p = V.peers.get(m.from); if (!p) return;
    try { await p.pc.setRemoteDescription(m.d); for (const c of p.queue.splice(0)) await p.pc.addIceCandidate(c).catch(() => {}); } catch (e) {}
  } else if (m.t === 'ice') {
    const p = peer(m.from, m.name);
    if (p.pc.remoteDescription) p.pc.addIceCandidate(m.d).catch(() => {}); else p.queue.push(m.d);
  }
}

window.VOICE = {
  supported: () => !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
  // opts: {channel (the room's Supabase channel), me, name, getIce (async, returns iceServers), onChange}
  async join(opts) {
    if (V) return state();
    V = {ch: opts.channel, me: opts.me, name: opts.name, peers: new Map(), levels: new Map(), muted: false, deaf: false, onChange: opts.onChange, stream: null, ice: []};
    const mine = V;
    try { mine.stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}, video: false}); }
    catch (e) { mine.muted = true; }
    try { mine.ice = await opts.getIce(); } catch (e) { mine.ice = [{urls: 'stun:stun.l.google.com:19302'}]; }
    if (V !== mine) { mine.stream?.getTracks().forEach(t => t.stop()); return state(); }
    if (V.stream) meter(V.me, V.stream);
    V.timer = setInterval(tick, 120);
    send('hello', {muted: V.muted});
    changed();
    return state();
  },
  leave() {
    if (!V) return;
    send('bye');
    for (const id of [...V.peers.keys()]) drop(id);
    V.stream?.getTracks().forEach(t => t.stop());
    clearInterval(V.timer); try { V.ac?.close(); } catch (e) {}
    paintTalk(V.me, false);
    const cb = V.onChange; V = null; cb && cb(state());
  },
  mute(on) {
    if (!V || !V.stream) return state();
    V.muted = on === undefined ? !V.muted : !!on;
    V.stream.getAudioTracks().forEach(t => { t.enabled = !V.muted; });
    send('mute', {muted: V.muted}); changed(); return state();
  },
  speaker(on) {
    if (!V) return state();
    V.deaf = on === undefined ? !V.deaf : !on;
    for (const p of V.peers.values()) if (p.audio) p.audio.muted = V.deaf;
    changed(); return state();
  },
  signal,
  state,
  // Repaint the talking rings after the page redraws its avatars.
  repaint() { if (V) for (const [id, m] of V.levels) if (m.on) paintTalk(id, true); },
  set onIdle(f) { onChangeIdle = f; }
};
window.addEventListener('pagehide', () => window.VOICE.leave());
}
