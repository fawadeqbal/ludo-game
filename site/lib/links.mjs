// Shared game links: /join/CODE, /t/CODE, /club/CODE, /add/CODE, /invite/CODE, /game/ID, /u/ID, /watch/ID.
// Each one gets a preview naming the player, game and room (from link_preview(), migration 0050),
// a landing page with one button into the game, and its own share picture.
import {SUPABASE_URL, SUPABASE_KEY, gameLink} from './config.mjs';

export const GAME_NAMES = {ludo: 'Ludo', double_six: 'Double six dice', snakes: 'Snakes and ladders', carrom: 'Carrom', kat: 'Kat', tic_tac_toe: 'Tic tac toe', rung: 'Rung', call_break: 'Call break', bluff: 'Bluff'};
// A score as the game shows it: Call break is kept in tenths, and in Bluff it is the cards someone was left with.
const points = (g, s) => g === 'call_break' ? (s / 10).toFixed(1) : g === 'bluff' ? n(s, 'card', 'cards') : s;
const gname = g => GAME_NAMES[g] || 'a game';
const FORMATS = {knockout: 'Knockout cup', round_robin: 'Round robin', league: 'League', clubs: 'Club match'};

// URL path -> kind, and where the code opens in the game.
export const KINDS = {
  room: {path: 'join', hash: c => 'join/' + c},
  tournament: {path: 't', hash: c => 't/' + c},
  club: {path: 'club', hash: c => 'cj/' + c},
  friend: {path: 'add', hash: c => 'add/' + c},
  invite: {path: 'invite', hash: c => 'r/' + c},
  game: {path: 'game', hash: c => 'game/' + c},
  profile: {path: 'u', hash: c => 'u/' + c},
  watch: {path: 'watch', hash: c => 'watch/' + c}
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function cleanCode(kind, code) {
  const c = String(code || '').trim();
  if (!KINDS[kind]) return null;
  if (['game', 'profile', 'watch'].includes(kind)) return UUID.test(c) ? c.toLowerCase() : null;
  return /^[A-Za-z0-9]{6}$/.test(c) ? c.toUpperCase() : null;
}

export const avatarUrl = path => path ? `${SUPABASE_URL}/storage/v1/object/public/avatars/${String(path).split('/').map(encodeURIComponent).join('/')}` : null;

// Reads the preview. Any failure gives null, and the page falls back to a plain preview for that kind of link.
export async function fetchPreview(kind, code, ms = 2500) {
  if (kind === 'watch') return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/link_preview`, {
      method: 'POST', signal: ctl.signal,
      headers: {apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_kind: kind, p_code: code})
    });
    if (!r.ok) return null;
    const v = await r.json();
    return v && typeof v === 'object' ? v : null;
  } catch { return null; } finally { clearTimeout(t); }
}

const initial = n => (String(n || '').trim()[0] || '?').toUpperCase();
const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;

/** Turns a preview (or null) into the words for the page, the share card and the button. */
export function describe(kind, code, v) {
  const to = gameLink(KINDS[kind].hash(code));
  const base = {to, kind, code};
  if (kind === 'room') {
    if (!v) return {...base, title: 'You\'re invited to a Game Night room', sub: `Room code ${code}. Tap to join and play live with friends.`, cta: 'Join the room', chips: [`Code ${code}`]};
    if (v.status === 'finished') return {...base, title: `${v.host}'s room has finished`, sub: `"${v.name}" · ${gname(v.game)}. Start your own game in a tap.`, cta: 'Open Game Night', to: gameLink('play'), avatar: v.avatar, initial: initial(v.host)};
    return {...base, title: `${v.host} invited you to play ${gname(v.game)}`, sub: `Room "${v.name}" · ${v.players} of ${v.max} players${v.status === 'playing' ? ' · playing now' : ''}`,
      cta: 'Join the room', chips: [gname(v.game), `Code ${code}`], avatar: v.avatar, initial: initial(v.host)};
  }
  if (kind === 'tournament') {
    if (!v) return {...base, title: 'You\'re invited to a Game Night tournament', sub: `Tournament code ${code}.`, cta: 'Open the tournament', chips: [`Code ${code}`]};
    const kicker = `${gname(v.game)} ${v.format === 'clubs' ? 'club match' : 'tournament'}`;
    if (v.status === 'finished') return {...base, kicker, title: v.name, sub: v.champion ? `Champion: ${v.champion}` : 'This tournament has finished.', cta: 'See the results', chips: [FORMATS[v.format] || 'Tournament']};
    return {...base, kicker, title: `Join ${v.name}`, sub: `${FORMATS[v.format] || 'Tournament'} by ${v.host} · ${v.players} of ${v.max} players${v.status === 'playing' ? ' · under way' : ''}`,
      cta: v.status === 'registration' ? 'Join the tournament' : 'Watch the tournament', chips: [gname(v.game), `Code ${code}`]};
  }
  if (kind === 'club') {
    if (!v) return {...base, title: 'Join a Game Night club', sub: `Club code ${code}.`, cta: 'Join the club', chips: [`Code ${code}`]};
    return {...base, kicker: 'Game Night club', title: `Join ${v.name} [${v.tag}]`, sub: `${n(v.members, 'member', 'members')} · led by ${v.owner}`, cta: 'Join the club', chips: [v.tag, `Code ${code}`], initial: v.tag};
  }
  if (kind === 'friend') {
    if (!v) return {...base, title: 'Add a friend on Game Night', sub: `Friend code ${code}.`, cta: 'Add friend'};
    return {...base, title: `Add ${v.name} on Game Night`, sub: `Play Ludo, Carrom, Rung, Call break, Bluff and more together.${v.games ? ` ${v.name} has played ${n(v.games, 'game', 'games')}.` : ''}`, cta: 'Add friend', avatar: v.avatar, initial: initial(v.name)};
  }
  if (kind === 'invite') {
    if (!v) return {...base, title: 'You\'re invited to Game Night', sub: `Use invite code ${code} when you join, and you both get rewards.`, cta: 'Accept the invite', chips: [`Code ${code}`]};
    return {...base, title: `${v.name} invited you to Game Night`, sub: 'Join with their invite code, and you both get coins, gems and a Lucky box.', cta: 'Accept the invite', chips: [`Code ${code}`], avatar: v.avatar, initial: initial(v.name)};
  }
  if (kind === 'game') {
    if (!v) return {...base, title: 'A Game Night scorecard', sub: 'See every roll of this game.', cta: 'See the scorecard'};
    const w = (v.winners || []).join(' and ') || 'Someone';
    return {...base, kicker: gname(v.game), title: `${w} won "${v.name}"`, sub: `${n((v.players || []).length, 'player', 'players')}${v.game === 'bluff' ? '' : ` · top score ${points(v.game, v.top)}`}`, cta: 'See the scorecard',
      rows: (v.players || []).slice(0, 4).map(p => [`${p.rank}. ${p.name}`, points(v.game, p.score)]), initial: '🏆'};
  }
  if (kind === 'profile') {
    if (!v) return {...base, title: 'A Game Night player', sub: 'See their games, wins and trophies.', cta: 'View profile'};
    return {...base, title: `${v.name} on Game Night`, sub: `${n(v.games, 'game', 'games')} · ${n(v.wins, 'win', 'wins')}`, cta: 'View profile', avatar: v.avatar, initial: initial(v.name)};
  }
  return {...base, title: 'Watch a live Game Night match', sub: 'Every roll, live, with cheers from the crowd.', cta: 'Watch live'};
}
