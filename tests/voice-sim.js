// Simulates voice chat between several phones, with a fake clock, a fake room channel and fake
// WebRTC connections, to check how js/voice.js handles joins, leaves, drops, rejoins and bad networks.
// Run: node tests/voice-sim.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ONLY = process.env.ONLY || '';
const SRC = fs.readFileSync(path.join(__dirname, '../js/voice.js'), 'utf8');

// ---------- a seeded random, so a failure can be repeated (SEED=n node tests/voice-sim.js) ----------
let SEED = +(process.env.SEED || 7);
const rnd = () => { SEED = (SEED * 1103515245 + 12345) % 2147483648; return SEED / 2147483648; };

// ---------- virtual time ----------
let NOW = 1e12, TID = 0;
const timers = new Map();
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
function addTimer(fn, ms, every, owner) { const id = ++TID; timers.set(id, {fn, at: NOW + Math.max(0, ms || 0), every: every ? Math.max(1, ms || 0) : 0, owner}); return id; }
async function run(ms) {
  const end = NOW + ms;
  for (;;) {
    await flush();
    let next = null;
    for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at || (t.at === next[1].at && id < next[0]))) next = [id, t];
    if (!next) break;
    const [id, t] = next;
    NOW = Math.max(NOW, t.at);
    if (t.every) t.at = NOW + t.every; else timers.delete(id);
    try { t.fn(); } catch (e) { console.error('timer error', e); }
  }
  NOW = end; await flush();
}

// ---------- fake network ----------
// mobile: phones on mobile data (behind carrier NAT). A pair with one of them connects only through a relay.
const net = {down: new Set(), chanDown: new Set(), mobile: new Set(), lossy: null, latency: 40};
const linkOk = (a, b) => !net.down.has(a) && !net.down.has(b);
const clients = new Map();   // key -> client
let PCN = 0; const PCS = new Map();

class FakePC {
  constructor(cfg, owner) {
    this.id = ++PCN; this.owner = owner; PCS.set(this.id, this);
    this.connectionState = 'new'; this.signalingState = 'stable'; this.iceConnectionState = 'new';
    this.localDescription = null; this.remoteDescription = null; this.tx = []; this.closed = false; this.cfg = cfg; this.gen = 0; this.tracked = false;
  }
  _set(s) { if (this.closed || this.connectionState === s) return; if (process.env.DEBUG) console.log('   ', (NOW / 1000 % 1000).toFixed(1), 'pc', this.id, this.owner, s); this.connectionState = s; this.onconnectionstatechange && this.onconnectionstatechange(); }
  addTransceiver(kind, o) { const t = {direction: o.direction, sender: {track: null, replaceTrack(tr) { this.track = tr; return Promise.resolve(); }}, receiver: {track: {kind: 'audio'}}}; this.tx.push(t); return t; }
  getTransceivers() { return this.tx; }
  getConfiguration() { return this.cfg; }
  setConfiguration(c) { this.cfg = c; }
  async getStats() { return new Map(); }
  async createOffer() { if (this.closed) throw new Error('closed'); return {type: 'offer', sdp: JSON.stringify({pc: this.id, gen: ++this.gen})}; }
  async createAnswer() { if (this.closed || this.signalingState !== 'have-remote-offer') throw new Error('InvalidStateError'); return {type: 'answer', sdp: JSON.stringify({pc: this.id})}; }
  async setLocalDescription(d) {
    if (this.closed) throw new Error('closed');
    if (d.type === 'rollback') { if (this.signalingState === 'stable') throw new Error('InvalidStateError'); this.signalingState = 'stable'; return; }
    if (d.type === 'offer') { if (this.signalingState !== 'stable') throw new Error('InvalidStateError'); this.signalingState = 'have-local-offer'; this.localDescription = d; }
    else { if (this.signalingState !== 'have-remote-offer') throw new Error('InvalidStateError'); this.signalingState = 'stable'; this.localDescription = d; this._try(); }
    addTimer(() => this.onicecandidate && !this.closed && this.onicecandidate({candidate: {candidate: 'c' + this.id}}), 5, 0, this.owner);
  }
  async setRemoteDescription(d) {
    if (this.closed) throw new Error('closed');
    if (d.type === 'offer') {
      if (this.signalingState !== 'stable' && this.signalingState !== 'have-remote-offer') throw new Error('InvalidStateError');
      this.signalingState = 'have-remote-offer'; this.remoteDescription = d;
      if (!this.tx.length) this.addTransceiver('audio', {direction: 'recvonly'});
    } else {
      if (this.signalingState !== 'have-local-offer') throw new Error('InvalidStateError');
      this.signalingState = 'stable'; this.remoteDescription = d; this._try();
    }
  }
  async addIceCandidate() { if (this.closed) throw new Error('closed'); }
  get partner() { if (!this.remoteDescription) return null; const p = PCS.get(JSON.parse(this.remoteDescription.sdp).pc); return p && !p.closed ? p : null; }
  hasRelay() { return (this.cfg.iceServers || []).some(s => s.username && [].concat(s.urls).some(u => /^turns?:/.test(u))); }
  routeOk(p) { return !(net.mobile.has(this.owner) || net.mobile.has(p.owner)) || this.hasRelay() || p.hasRelay(); }
  paired() { const p = this.partner; return !!(p && p.partner === this && this.signalingState === 'stable' && p.signalingState === 'stable' && linkOk(this.owner, p.owner) && this.routeOk(p)); }
  _try() {
    if (this.connectionState === 'connected' && this.paired()) return;
    const p = this.partner; if (!p) return;
    if (this.connectionState !== 'connected') this._set('connecting');
    addTimer(() => {
      if (!this.paired()) return;
      for (const x of [this, p]) { if (!x.tracked && x.ontrack) { x.tracked = true; x.ontrack({streams: [{id: 's' + x.partner.id}], track: {kind: 'audio'}}); } x._set('connected'); }
    }, 300, 0, this.owner);
  }
  _lose() {   // the other end went away or the network broke
    if (this.closed || this.connectionState === 'failed') return;
    this._set('disconnected');
    addTimer(() => { if (!this.paired() && this.connectionState === 'disconnected') this._set('failed'); }, 10000, 0, this.owner);
  }
  close() { this.closed = true; this.connectionState = 'closed'; const pointsHere = q => q.remoteDescription && JSON.parse(q.remoteDescription.sdp).pc === this.id; for (const q of PCS.values()) if (!q.closed && pointsHere(q)) addTimer(() => { if (pointsHere(q)) q._lose(); }, 5000, 0, q.owner); }
}
// Every few hundred ms, connections whose link broke start failing.
addTimer(() => { for (const pc of PCS.values()) if (!pc.closed && pc.connectionState === 'connected' && !pc.paired()) pc._lose(); }, 500, true, 'net');

// ---------- a phone ----------
function makeClient(key, uid, opts = {}) {
  const c = {key, uid, log: [], reasons: [], micStopped: 0, micStarted: 0, alive: true};
  const own = fn => (...a) => { if (c.alive) return fn(...a); };
  const listeners = {};
  const doc = {hidden: false, body: {append() {}}, createElement: () => ({play: () => Promise.resolve(), remove() {}, set srcObject(v) {}}),
    querySelectorAll: () => [], addEventListener: (e, f) => { (listeners[e] = listeners[e] || new Set()).add(f); }, removeEventListener: (e, f) => listeners[e] && listeners[e].delete(f)};
  const win = {addEventListener: (e, f) => { (listeners['w' + e] = listeners['w' + e] || new Set()).add(f); }, removeEventListener: (e, f) => listeners['w' + e] && listeners['w' + e].delete(f)};
  const mkTrack = () => { const t = {kind: 'audio', readyState: 'live', enabled: true, onended: null, stop() { if (t.readyState === 'live') { t.readyState = 'ended'; c.micStopped++; } }}; return t; };
  c.mic = {delay: opts.micDelay || 50, fail: opts.micFail || null, hang: !!opts.micHang};
  const netL = new Set();
  const nav = {connection: {addEventListener: (e, f) => netL.add(f), removeEventListener: (e, f) => netL.delete(f)}, mediaDevices: {getUserMedia: () => new Promise((ok, no) => {
    if (c.mic.hang) return;
    addTimer(own(() => { if (c.mic.fail) return no(Object.assign(new Error(c.mic.fail), {name: c.mic.fail})); c.micStarted++; const t = mkTrack(); c.track = t; ok({getAudioTracks: () => [t], getTracks: () => [t]}); }), c.mic.delay, 0, key);
  })}};
  const ctx = {console, Promise, Math, JSON, Map, Set, Array, Object, String, Error, Uint8Array, Number,
    Date: {now: () => NOW}, setTimeout: (f, ms) => addTimer(own(f), ms, 0, key), clearTimeout: id => timers.delete(id),
    setInterval: (f, ms) => addTimer(own(f), ms, 1, key), clearInterval: id => timers.delete(id),
    RTCPeerConnection: function (cfg) { return new FakePC(cfg, key); }, MediaStream: function () {},
    navigator: nav, document: doc, CSS: {escape: s => s}};
  ctx.window = Object.assign(ctx, win);
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  c.V = ctx.VOICE; c.doc = doc; c.netChange = () => [...netL].forEach(f => f({})); c.fire = (e, w) => [...(listeners[(w ? 'w' : '') + e] || [])].forEach(f => f({}));
  c.channel = {send: own(msg => {
    if (net.chanDown.has(key)) return Promise.resolve('error');
    for (const o of clients.values()) {
      if (o === c || !o.alive || net.chanDown.has(o.key)) continue;
      if (net.lossy && net.lossy(msg.payload, c, o)) continue;
      const copy = JSON.parse(JSON.stringify(msg.payload));
      addTimer(() => { if (process.env.DEBUG && copy.t !== 'ping' && copy.t !== 'ice') console.log('   ', (NOW / 1000 % 1000).toFixed(1), c.key, '->', o.key, copy.t, copy.from, copy.to || '', copy.sid, copy.toSid || ''); if (o.alive && !net.chanDown.has(o.key)) o.V.signal(copy); }, net.latency + Math.floor(rnd() * 30), 0, o.key);
    }
    return Promise.resolve('ok');
  })};
  c.join = () => c.V.join({channel: () => c.channel, me: uid, name: key, getIce: () => (opts.getIce ? opts.getIce() : Promise.resolve([{urls: 'stun:x'}])), onChange: st => { if (st.reason) c.reasons.push(st.reason); }});
  c.kill = () => { c.alive = false; for (const [id, t] of timers) if (t.owner === key) timers.delete(id); for (const pc of PCS.values()) if (pc.owner === key && !pc.closed) { pc.closed = true; pc.connectionState = 'closed'; for (const q of PCS.values()) if (q.partner === null && q.remoteDescription && JSON.parse(q.remoteDescription.sdp).pc === pc.id) q._lose(); } clients.delete(key); };
  clients.set(key, c);
  return c;
}

// ---------- checks ----------
let fails = 0, passes = 0;
function ok(cond, msg) { if (cond) { passes++; } else { fails++; console.log('  FAIL: ' + msg); } }
// Everyone in `group` hears everyone else, over a matching pair of live connections, and knows nobody else.
function mesh(group, label) {
  const ids = new Set(group.map(c => c.uid));
  for (const a of group) {
    const st = a.V.state();
    ok(st.on && !st.joining, `${label}: ${a.key} is in voice`);
    const peers = new Map(st.peers.map(p => [p.id, p]));
    for (const b of group) {
      if (a === b) continue;
      const p = peers.get(b.uid);
      ok(p && p.live, `${label}: ${a.key} hears ${b.key} (${p ? p.state : 'no peer'})`);
    }
    for (const id of peers.keys()) ok(ids.has(id), `${label}: ${a.key} still lists ${id}`);
  }
  // the live connections really point at each other
  for (const pc of PCS.values()) if (!pc.closed && pc.connectionState === 'connected') ok(pc.paired(), `${label}: connection ${pc.id} is connected to a live partner`);
}
function reset() { for (const c of [...clients.values()]) { try { c.V.leave(); } catch (e) {} c.kill(); } net.down.clear(); net.chanDown.clear(); net.mobile.clear(); net.lossy = null; }

async function scenario(name, fn) {
  if (ONLY && !name.includes(ONLY)) return; console.log('- ' + name); const f0 = fails; try { await fn(); } catch (e) { fails++; console.log('  FAIL (threw): ' + e.stack); } reset(); await run(1000); if (fails === f0) console.log('  ok'); }

(async () => {
  await scenario('three join and all hear each other', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2'), c = makeClient('C', 'u3');
    a.join(); await run(300); b.join(); c.join(); await run(3000);
    mesh([a, b, c], 'after join');
  });
  await scenario('a player leaves with the hang-up button', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2'), c = makeClient('C', 'u3');
    a.join(); b.join(); c.join(); await run(3000);
    b.V.leave(); await run(500);
    mesh([a, c], 'after B left');
    ok(b.micStopped === 1, 'B mic stopped');
    ok([...PCS.values()].filter(p => p.owner === 'B' && !p.closed).length === 0, 'B closed every connection');
  });
  for (const who of ['u1', 'u3']) await scenario(`a phone vanishes without goodbye (${who === 'u1' ? 'lowest' : 'highest'} id), the others drop it`, async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2'), c = makeClient('C', 'u3');
    a.join(); b.join(); c.join(); await run(3000);
    const gone = who === 'u1' ? a : c, rest = who === 'u1' ? [b, c] : [a, b];
    gone.kill(); await run(10000);
    ok(rest.every(x => x.V.state().peers.some(p => p.id === who)), 'still listed after 10s (reconnecting)');
    await run(25000);
    mesh(rest, 'after vanish');
  });
  for (const who of ['u1', 'u3']) await scenario(`a phone vanishes and comes back within seconds (${who === 'u1' ? 'lowest' : 'highest'} id)`, async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2'), c = makeClient('C', 'u3');
    a.join(); b.join(); c.join(); await run(3000);
    const key = who === 'u1' ? 'A' : 'C';
    clients.get(key).kill(); await run(4000);
    const back = makeClient(key, who); back.join(); await run(4000);
    mesh(who === 'u1' ? [back, b, c] : [a, b, back], 'after rejoin');
  });
  await scenario('the first hello is lost: pings heal it', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    a.join(); await run(1000);
    net.lossy = (m, from) => from.key === 'B' && m.t === 'hello';
    b.join(); await run(1500);
    ok(!a.V.state().peers.length, 'A has not heard B yet');
    await run(8000);
    mesh([a, b], 'after pings');
  });
  await scenario('the room channel drops for 30s, then reconnects', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2'), c = makeClient('C', 'u3');
    a.join(); b.join(); c.join(); await run(3000);
    net.chanDown.add('B'); await run(30000);
    mesh([a, b, c], 'audio keeps flowing while the channel is down');
    net.chanDown.delete('B'); b.V.resync(); await run(5000);
    mesh([a, b, c], 'after reconnect');
  });
  await scenario('the room channel drops for 2 minutes: B is dropped, then joins back by itself', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    a.join(); b.join(); await run(3000);
    net.chanDown.add('B'); await run(120000);
    ok(!a.V.state().peers.length, 'A dropped B after the long silence');
    net.chanDown.delete('B'); b.V.resync(); await run(6000);
    mesh([a, b], 'after channel back');
  });
  await scenario("B's network dies for 20s (connections fail), then comes back", async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2'), c = makeClient('C', 'u3');
    a.join(); b.join(); c.join(); await run(3000);
    net.down.add('B'); net.chanDown.add('B'); await run(18000);
    net.down.delete('B'); net.chanDown.delete('B'); b.V.resync(); b.fire('online', true); await run(20000);
    mesh([a, b, c], 'after network back');
  });
  await scenario('half the set-up messages are lost for a while', async () => {
    let n = 0;
    net.lossy = m => ['offer', 'answer', 're', 'hello'].includes(m.t) && (n++ % 2 === 0);
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2'), c = makeClient('C', 'u3'), d = makeClient('D', 'u4');
    a.join(); b.join(); c.join(); d.join(); await run(30000);
    net.lossy = null; await run(40000);
    mesh([a, b, c, d], 'after lossy start');
  });
  await scenario('leaving while voice is still starting (slow mic prompt)', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2', {micDelay: 5000});
    a.join(); await run(500);
    const pr = b.join(); await run(1000);
    ok(b.V.state().joining, 'B shows as joining');
    b.V.leave(); await run(6000); await pr;
    ok(!b.V.state().on, 'B is out of voice');
    ok(b.micStarted === 1 && b.micStopped === 1, 'the late mic was switched off');
    ok(!a.V.state().peers.length, 'A never saw B');
  });
  await scenario('the mic prompt never answers: B joins listen-only after 20s', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2', {micHang: true});
    a.join(); const pr = b.join(); await run(21000); const st = await pr;
    ok(st.on && st.listenOnly && st.muted, 'B is in voice, listening only');
    await run(3000);
    mesh([a, b], 'listen-only');
  });
  await scenario('microphone not allowed: listen-only, then allowed and unmuted', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2', {micFail: 'NotAllowedError'});
    a.join(); const pr = b.join(); await run(3000); const st = await pr;
    ok(st.listenOnly && st.micError === 'NotAllowedError', 'B listen-only with the reason');
    mesh([a, b], 'listen-only');
    b.mic.fail = null; b.V.mute(false); await run(500);
    const s2 = b.V.state();
    ok(!s2.muted && !s2.listenOnly, 'B can talk now');
    const sent = [...PCS.values()].filter(p => p.owner === 'B' && !p.closed).every(p => p.tx[0] && p.tx[0].sender.track === b.track);
    ok(sent, 'the new mic is on every connection without reconnecting');
    mesh([a, b], 'after unmute');
  });
  await scenario('the mic stops mid-game (unplugged), then comes back on unmute', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    a.join(); b.join(); await run(3000);
    b.track.readyState = 'ended'; b.track.onended(); await run(500);
    const st = b.V.state();
    ok(st.micLost && st.muted && st.listenOnly, 'B is listen-only after the mic stopped');
    ok(a.V.state().peers[0].muted, 'A sees B as muted');
    mesh([a, b], 'still connected');
    b.V.mute(false); await run(500);
    ok(!b.V.state().muted && !b.V.state().micLost, 'B talks again');
    ok(!a.V.state().peers[0].muted, 'A sees B unmuted');
  });
  await scenario('joining twice from the same account: the older one steps out', async () => {
    const a = makeClient('A', 'u1'), b1 = makeClient('B1', 'u2');
    a.join(); b1.join(); await run(3000);
    const b2 = makeClient('B2', 'u2'); b2.join(); await run(5000);
    ok(!b1.V.state().on && b1.reasons.includes('elsewhere'), 'the first tab left with "elsewhere"');
    mesh([a, b2], 'after the second tab');
  });
  await scenario('voice is full', async () => {
    const cs = []; for (let i = 0; i < 9; i++) cs.push(makeClient('P' + i, 'u' + i));
    for (const c of cs.slice(0, 8)) c.join();
    await run(5000);
    mesh(cs.slice(0, 8), 'eight in voice');
    cs[8].join(); await run(3000);
    ok(!cs[8].V.state().on && cs[8].reasons.includes('full'), 'the ninth is told voice is full');
    mesh(cs.slice(0, 8), 'the eight are untouched');
  });
  await scenario('a connection stuck in connecting is rebuilt', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    net.lossy = m => m.t === 'answer';    // answers never arrive
    a.join(); b.join(); await run(20000);
    ok(!a.V.state().peers[0]?.live, 'not connected while answers are lost');
    net.lossy = null; await run(30000);
    mesh([a, b], 'after answers flow again');
  });
  await scenario('both leave and join again several times', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    for (let i = 0; i < 4; i++) { a.join(); b.join(); await run(2500); mesh([a, b], 'round ' + i); a.V.leave(); b.V.leave(); await run(300); }
    ok(a.micStarted === a.micStopped && b.micStarted === b.micStopped, 'every mic was switched off');
    ok([...PCS.values()].every(p => p.closed), 'no connection left open');
  });
  await scenario('tapping join and leave quickly over and over', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    a.join(); await run(1000);
    for (let i = 0; i < 6; i++) { b.join(); await run(30 + i * 40); b.V.leave(); await run(20); }
    b.join(); await run(4000);
    mesh([a, b], 'after the tapping');
    ok(b.micStarted - b.micStopped === 1, 'only one mic left on');
    ok([...PCS.values()].filter(p => !p.closed).length === 2, 'exactly one connection each way');
    await run(30000);
    mesh([a, b], 'still fine later');
  });
  await scenario('one side sees the connection fail while the other thinks it is fine', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    a.join(); b.join(); await run(3000);
    const pb = [...PCS.values()].find(p => p.owner === 'B' && !p.closed);
    pb._set('failed'); await run(25000);
    mesh([a, b], 'after B asked A to restart');
  });
  const RELAY = [{urls: 'stun:x'}, {urls: ['turn:relay:3478?transport=udp', 'turns:relay:443?transport=tcp'], username: 'u', credential: 'p'}];
  await scenario('mobile data without a relay never connects (the bug)', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    net.mobile.add('B');
    a.join(); b.join(); await run(30000);
    ok(!a.V.state().peers[0]?.live && !b.V.state().peers[0]?.live, 'no audio without a relay');
  });
  await scenario('Wi-Fi to mobile data connects through the relay', async () => {
    const a = makeClient('A', 'u1', {getIce: () => Promise.resolve(RELAY)}), b = makeClient('B', 'u2', {getIce: () => Promise.resolve(RELAY)});
    net.mobile.add('B');
    a.join(); b.join(); await run(3000);
    mesh([a, b], 'with relay');
  });
  await scenario('the relay fetch fails at join, then works: voice connects once it is fetched again', async () => {
    let up = false;
    const gi = () => up ? Promise.resolve(RELAY) : Promise.reject(new Error('offline'));
    const a = makeClient('A', 'u1', {getIce: gi}), b = makeClient('B', 'u2', {getIce: gi});
    net.mobile.add('B');
    a.join(); b.join(); await run(5000);
    ok(!a.V.state().peers[0]?.live, 'not connected without the relay');
    up = true; await run(40000);
    mesh([a, b], 'after the relay came');
  });
  await scenario('a phone switches from Wi-Fi to mobile data mid-call', async () => {
    const a = makeClient('A', 'u1', {getIce: () => Promise.resolve(RELAY)}), b = makeClient('B', 'u2', {getIce: () => Promise.resolve(RELAY)});
    a.join(); b.join(); await run(3000);
    mesh([a, b], 'on Wi-Fi');
    net.down.add('B'); await run(800); net.down.delete('B'); net.mobile.add('B'); b.netChange();
    await run(8000);
    mesh([a, b], 'on mobile data, 8s after the switch');
  });
  await scenario('closing the tab says goodbye', async () => {
    const a = makeClient('A', 'u1'), b = makeClient('B', 'u2');
    a.join(); b.join(); await run(3000);
    b.fire('pagehide', true); await run(500);
    ok(!a.V.state().peers.length, 'A dropped B at once');
  });
  console.log(`\n${passes} checks passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})();
