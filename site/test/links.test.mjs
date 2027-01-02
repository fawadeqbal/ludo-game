// What a shared link says about each game.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {describe} from '../lib/links.mjs';

const ID = '11111111-0000-4000-8000-000000000001';
const card = (game, scores) => describe('game', ID, {game, name: 'Friday', winners: ['Ali'], top: Math.max(...scores), players: scores.map((score, i) => ({rank: i + 1, name: 'Ali Sara Omar'.split(' ')[i], score}))});

test('the card games go by their names', () => {
  for (const [game, name] of [['rung', 'Rung'], ['call_break', 'Call break'], ['bluff', 'Bluff']]) {
    assert.match(describe('room', 'ABC234', {game, host: 'Ali', name: 'Friday', players: 1, max: 4, status: 'lobby'}).title, new RegExp(`play ${name}$`));
  }
});
test('Call break counts in tenths', () => {
  const d = card('call_break', [113, 41, -20]);
  assert.match(d.sub, /top score 11\.3$/);
  assert.deepEqual(d.rows.map(r => r[1]), ['11.3', '4.1', '-2.0']);
});
test('in Bluff the score is the cards that are left', () => {
  const d = card('bluff', [0, 1, 6]);
  assert.equal(d.sub, '3 players');
  assert.deepEqual(d.rows.map(r => r[1]), ['0 cards', '1 card', '6 cards']);
});
test('other games keep their scores', () => assert.deepEqual(card('ludo', [100, 52]).rows[0], ['1. Ali', 100]));
