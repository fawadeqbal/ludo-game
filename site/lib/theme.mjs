// The website's colours. Staff pick a board of the game and light or dark in the admin panel (Website > Theme); it comes from
// site_config() (supabase/migrations/0088_site_theme.sql). /theme.css (api/theme.js) gives the choice to every page.
// src/assets/site.css has the same tokens for the first look, so the site is whole without an answer too.
import {SUPABASE_URL, SUPABASE_KEY} from './config.mjs';

// The game's boards, as in the app's board_palette.dart: [name, felt, felt2, tint, felt in the dark, felt2 in the dark].
export const BOARDS = {
  classic: ['Classic red', '#9b1b2e', '#c42a40', '#b0283c', '#5c0d1a', '#7d1426'],
  midnight: ['Midnight', '#12121f', '#2a2a4a', '#4a4a8a', '#0c0c16', '#1e1e36'],
  emerald: ['Emerald', '#0f5a33', '#1a7946'],
  ocean: ['Ocean', '#0d3f6b', '#1a6aa8'],
  royal: ['Royal purple', '#3d145e', '#6a2a9a'],
  wood: ['Wood', '#6b4220', '#916333'],
  sunset: ['Sunset', '#6e1f3a', '#b5483e'],
  sakura: ['Sakura', '#6a1f45', '#a8406e'],
  desert: ['Desert', '#6e3c14', '#95581f'],
  arctic: ['Arctic', '#0f4458', '#1e6c8b'],
  galaxy: ['Galaxy', '#140c30', '#3a2780', '#5a40b0', '#0e0822', '#2a1c60'],
  arcade: ['Arcade', '#080818', '#1c1c48', '#5a2a9a', '#05050f', '#141436'],
  onyx: ['Royal Onyx', '#0f0e13', '#2b2832', '#6b5a3a', '#0a090d', '#1e1b24'],
  mughal: ['Mughal Garden', '#0b4232', '#16684b'],
  truck: ['Truck Art', '#6f0b32', '#a81249']
};
export const MODES = ['light', 'dark', 'auto'];
export const FIRST = {board: 'classic', mode: 'light'};

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lin = v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
const unlin = v => Math.round(255 * Math.min(1, Math.max(0, v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055)));
const lab = h => {
  const [r, g, b] = rgb(h).map(lin);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s];
};
/** `part` of a (0 to 1) in b, mixed in OKLab like the app does. */
export const mix = (a, b, part) => {
  const x = lab(a), y = lab(b), [L, A, B] = x.map((v, i) => v * part + y[i] * (1 - part));
  const l = (L + .3963377774 * A + .2158037573 * B) ** 3, m = (L - .1055613458 * A - .0638541728 * B) ** 3, s = (L - .0894841775 * A - 1.291485548 * B) ** 3;
  return '#' + [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s].map(v => unlin(v).toString(16).padStart(2, '0')).join('');
};
const light = h => { const [r, g, b] = rgb(h).map(lin); return .2126 * r + .7152 * g + .0722 * b; };
/** How well text can be read, 1 to 21. 4.5 is what small text needs. */
export const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
// The board's colour, moved toward `to` only as far as it takes to be read well on every one of `on`.
const readable = (color, to, on) => { for (let p = 1; p >= 0; p -= .04) { const c = mix(color, to, p); if (on.every(b => contrast(c, b) >= 5)) return c; } return to; };

/** Every colour token of site.css for a board, in light or dark. */
export function tokens(board, dark = false) {
  const [, felt, felt2, tint = felt2, darkFelt = mix(felt, '#000000', .74), darkFelt2 = mix(felt2, '#000000', .74)] = BOARDS[board] || BOARDS[FIRST.board];
  let t;
  if (dark) {
    const cream = mix(tint, '#0b0a0e', .1), paper = mix(tint, '#100e14', .18), card = mix(tint, '#141118', .26);
    t = {red: darkFelt, red2: darkFelt2, deep: mix(darkFelt, '#000000', .72), ink: mix(tint, '#f8f1ec', .06), muted: mix(tint, '#c8bcbe', .16), cream, paper, card, line: mix(tint, '#262129', .38), link: readable(tint, '#ffffff', [cream, paper, card])};
  } else if (board === 'classic') {
    t = {red: felt, red2: felt2, deep: '#5c0d1a', ink: '#2b1414', muted: '#6f5552', cream: '#fffaf0', paper: '#fff3e2', card: '#ffffff', line: '#ecd9c3', link: felt};
  } else {
    const paper = mix(tint, '#ffffff', .09);
    t = {red: felt, red2: felt2, deep: mix(felt, '#000000', .72), ink: mix(tint, '#1c1315', .16), muted: mix(tint, '#5f5458', .3), cream: mix(tint, '#ffffff', .03), paper, card: '#ffffff', line: mix(tint, '#ffffff', .2), link: readable(tint, '#000000', [paper])};
  }
  return {...t, 'red-rgb': rgb(t.red).join(' '), 'deep-rgb': rgb(t.deep).join(' '), shade: rgb(dark ? '#000000' : t.deep).join(' ')};
}

const rule = (board, dark) => `:root{color-scheme:${dark ? 'dark' : 'light'};${Object.entries(tokens(board, dark)).map(([k, v]) => `--${k}:${v}`).join(';')}}`;
export const themeCss = ({board, mode}) => mode === 'auto' ? `${rule(board, false)}\n@media (prefers-color-scheme:dark){${rule(board, true)}}\n` : rule(board, mode === 'dark') + '\n';

/** {board, mode} from anything, with what isn't known left as `other`. */
export const cleanTheme = (t, other = FIRST) => ({board: t && Object.hasOwn(BOARDS, t.board) ? t.board : other.board, mode: t && MODES.includes(t.mode) ? t.mode : other.mode});

let kept = null;   // the last good answer, for when the database is slow
/** The theme staff chose. Throws only when there has never been an answer. */
export async function getTheme() {
  if (kept && Date.now() - kept.at < 30e3) return kept.theme;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/site_config`, {method: 'POST', body: '{}', signal: AbortSignal.timeout(2000),
      headers: {apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json'}});
    if (!r.ok) throw new Error(`${r.status} from site_config`);
    kept = {at: Date.now(), theme: cleanTheme((await r.json())?.theme)};
  } catch (e) { if (!kept) throw e; }
  return kept.theme;
}
