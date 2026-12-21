// How a finished game ended, worked out in one place for every results screen, scorecard, history row and message.
// A side is one player, or a team of two in 4-player Carrom (partners share the score, so both have first place).
// A tie is only a tie when two sides are level.
(() => {
  const TEAM_GAMES = ['carrom'];
  // Three players can only be a doubles game someone has left: Carrom starts with 2 or 4.
  const isTeams = (game, n) => TEAM_GAMES.includes(game) && n >= 3;

  // Partners sit opposite: first and third in seat order against second and fourth.
  function teamsOf(players) {
    if (players.length === 4) {
      const bySeat = [...players].sort((a, b) => a.seat - b.seat);
      return [0, 1].map(t => players.filter(p => bySeat.indexOf(p) % 2 === t));
    }
    const first = players.filter(p => p.rk === 1 && !p.forfeit);
    return first.length === players.length ? players.map(p => [p]) : [first, players.filter(p => !first.includes(p))];
  }

  // players: [{user_id, name, seat, score, rk, forfeit}] with rk their place, best first.
  // Returns {teams, sides, ranked, winners, tie, mine, result}. result is how it went for `me`:
  // 'win', 'tie', 'lose', 'left', or 'watch' for someone who didn't play.
  function of(game, players, me) {
    const teams = isTeams(game, players.length);
    let sides = (teams ? teamsOf(players) : players.map(p => [p])).filter(ps => ps.length).map(ps => ({
      players: ps, rk: ps[0].rk, score: Math.max(...ps.map(p => p.score || 0)), left: ps.every(p => p.forfeit)}));
    if (teams) {
      const beats = (a, b) => a.left !== b.left ? !a.left : a.score > b.score;
      sides.forEach(s => { s.rk = 1 + sides.filter(o => o !== s && beats(o, s)).length; });
      sides.sort((a, b) => a.rk - b.rk);
    }
    const ranked = teams ? sides.flatMap(s => s.players.map(p => ({...p, rk: s.rk}))) : players;
    if (teams) sides = sides.map(s => ({...s, players: s.players.map(p => ranked.find(x => x.user_id === p.user_id))}));
    const won = sides.filter(s => s.rk === 1 && !s.left), tie = won.length > 1;
    const mine = sides.find(s => s.players.some(p => p.user_id === me)) || null;
    const left = !!mine && !!mine.players.find(p => p.user_id === me).forfeit;
    return {teams, sides, ranked, winners: won.flatMap(s => s.players), tie, mine,
      result: !mine ? 'watch' : left ? 'left' : mine.rk > 1 ? 'lose' : tie ? 'tie' : 'win'};
  }
  window.OUTCOME = {of, isTeams};
})();
