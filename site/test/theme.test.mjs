import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BOARDS, FIRST, MODES, cleanTheme, contrast, mix, themeCss, tokens} from '../lib/theme.mjs';

const css = await readFile(new URL('../src/assets/site.css', import.meta.url), 'utf8');
const sql = await readFile(new URL('../../supabase/migrations/0088_site_theme.sql', import.meta.url), 'utf8');
const inCss = Object.fromEntries([...css.slice(css.indexOf(':root{'), css.indexOf('}', css.indexOf(':root{'))).matchAll(/--([\w-]+):([^;}]+)/g)].map(m => [m[1], m[2] === '#fff' ? '#ffffff' : m[2].trim()]));

test('the first look is the same in site.css and here', () => {
  for (const [k, v] of Object.entries(tokens(FIRST.board))) assert.equal(inCss[k], v, k);
});
test('every board can be read, in light and dark', () => {
  for (const board of Object.keys(BOARDS)) for (const dark of [false, true]) {
    const t = tokens(board, dark), is = (a, b, least, what) => assert.ok(contrast(a, b) >= least, `${board} ${dark ? 'dark' : 'light'}: ${what} ${contrast(a, b).toFixed(2)}`);
    for (const on of ['cream', 'paper', 'card']) { is(t.ink, t[on], 7, 'text on ' + on); is(t.muted, t[on], 4.5, 'quiet text on ' + on); is(t.link, t[on], 4.5, 'links on ' + on); }
    for (const on of ['red', 'red2', 'deep']) { is('#ffffff', t[on], 4.5, 'white on ' + on); is('#ffd35c', t[on], 3, 'gold on ' + on); }
    is('#ffe9c9', t.deep, 7, 'the footer');
  }
});
test('the database takes the same boards and modes', () => {
  const named = sql.match(/theme_board in\s*\(([^)]+)\)/)[1].match(/\w+/g);
  assert.deepEqual(named.sort(), Object.keys(BOARDS).sort());
  assert.deepEqual(sql.match(/theme_mode in \(([^)]+)\)/)[1].match(/\w+/g), MODES);
});
test('colours mix in OKLab as in the app', () => {
  assert.equal(mix('#336699', '#ffffff', 1), '#336699'); assert.equal(mix('#336699', '#ffffff', 0), '#ffffff');
});
test('only known themes get through', () => {
  assert.deepEqual(cleanTheme({board: 'midnight', mode: 'auto'}), {board: 'midnight', mode: 'auto'});
  for (const bad of [null, undefined, {}, {board: '}body{display:none', mode: 'x'}, {board: 'constructor', mode: 'toString'}]) assert.deepEqual(cleanTheme(bad), FIRST);
  assert.match(themeCss({board: 'ocean', mode: 'auto'}), /prefers-color-scheme:dark/);
  assert.doesNotMatch(themeCss({board: 'ocean', mode: 'dark'}), /@media/);
});
