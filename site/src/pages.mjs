// Every page of the website. Only say what the game really does (see the README); no made-up numbers or reviews.
import {esc, playBtn, shot, abs} from '../lib/layout.mjs';
import {gameLink, GAME_URL, BRAND} from '../lib/config.mjs';

const sec = (inner, cls = '') => `<section class="sec ${cls}"><div class="wrap">${inner}</div></section>`;
const split = (h, p, img, flip = false, cta = '') => sec(`<div class="split${flip ? ' flip' : ''}"><div class="copy">${h}${p}${cta}</div><div class="shots">${img}</div></div>`);
const list = items => `<ul class="ticks">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
const cards = items => `<div class="cards">${items.map(c => `<a class="card" href="${c.href}">${c.img ? `<img src="/assets/img/shots/${c.img}.webp" alt="" width="520" height="1125" loading="lazy">` : ''}<div><h3>${esc(c.t)}</h3><p>${esc(c.d)}</p><span class="more">${esc(c.more || 'Learn more')} →</span></div></a>`).join('')}</div>`;
const feats = items => `<div class="feats">${items.map(f => `<div class="feat"><span class="fi" aria-hidden="true">${f.i}</span><h3>${esc(f.t)}</h3><p>${f.d}</p>${f.href ? `<a href="${f.href}">${esc(f.more || 'More')} →</a>` : ''}</div>`).join('')}</div>`;
const hero = (h1, lead, ctas, img, kicker = '') => `<section class="hero"><div class="wrap heroin"><div class="copy">${kicker ? `<p class="kicker">${kicker}</p>` : ''}<h1>${h1}</h1><p class="lead">${lead}</p><div class="ctas">${ctas}</div></div><div class="shots">${img}</div></div></section>`;
const soft = (label, to) => `<a class="btn soft" href="${esc(to)}">${esc(label)}</a>`;
const faqBlock = qs => `<div class="faq">${qs.map(([q, a]) => `<details><summary><h3>${esc(q)}</h3></summary><div>${a}</div></details>`).join('')}</div>`;
const faqLd = qs => ({'@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: qs.map(([q, a]) => ({'@type': 'Question', name: q, acceptedAnswer: {'@type': 'Answer', text: a.replace(/<[^>]+>/g, '')}}))});

const GAMES = [
  {href: '/games/double-six/', t: 'Double six', d: 'A dice chase like cricket: set a target, chase it, and settle ties in a super over.', img: 'rl6-double-six-your-turn', more: 'How to play'},
  {href: '/games/snakes-and-ladders/', t: 'Snakes and ladders', d: 'The classic race to 100 on a wooden board with 8 snakes and 7 ladders.', img: 's3-board', more: 'How to play'},
  {href: '/games/carrom/', t: 'Carrom (beta)', d: 'Aim the striker, pull back and let go. Pocket discs and the red queen for points.', img: 'cr3-board', more: 'How to play'}
];

export const FAQ = [
  ['Is Game Night free?', 'Yes. Game Night is free to play, and nothing in it costs real money. Coins and gems are play money you earn by playing.'],
  ['Do I need to download anything?', 'No. Game Night runs in your phone or computer browser. You can add it to your home screen to open it like an app.'],
  ['Do I need an account?', 'You can start as a guest and play the computer, join friends\' rooms and play free quick matches. Save your progress with your email (or Google) to unlock ranked, tournaments, clubs, coin tables and friends. Everything you earned as a guest stays.'],
  ['How do I play with friends?', `Make a room, pick the game and rules, then share the invite link on WhatsApp or anywhere. Your friends open it and join on their own phones. <a href="/play-with-friends/">More about playing with friends</a>.`],
  ['Is the dice fair?', `Every roll in an online game is made on the server, not on anyone's phone, so nobody can fake a roll or roll out of turn. The Fair dice page in the game shows how often each face has come up. <a href="/fair-play/">How fair play works</a>.`],
  ['Is this gambling?', 'No. Coins and gems can\'t be bought with money and can\'t be cashed out. Coin tables only use play coins you earned in the game.'],
  ['Can I play without internet?', 'The offline mode lets everyone take turns on one phone passed around the table, and you can practise against the computer.'],
  ['Is there voice chat?', 'Yes. Rooms have text chat, emotes, stickers and live voice for up to 8 people. Voice goes phone to phone and Game Night doesn\'t record it.'],
  ['Can I play in Urdu?', 'Yes. Pick اردو under Language in your profile, and the menus and buttons switch to Urdu.'],
  ['Which games can I play?', 'Double six (a dice chase), Snakes and ladders, and Carrom, which is in beta.'],
  ['Who makes Game Night?', `Game Night is made by ${BRAND.by}.`]
];

const ICON = {
  dice: '🎲', friends: '👥', trophy: '🏆', club: '🛡️', chat: '💬', eye: '👀', replay: '🎬', gift: '🎁', shield: '✅', globe: '🌐', bot: '🤖', phone: '📱', bolt: '⚡', star: '⭐', cal: '📅'
};

const home = {
  path: '/', fullTitle: 'Game Night: play dice and board games with friends online, free',
  title: 'Play dice and board games with friends online',
  description: 'Play Double six, Snakes and ladders and Carrom with friends in your browser. Make a room, share the link on WhatsApp and play live on every phone. Free, no download.',
  og: {title: 'Game Night', sub: 'Dice and board games with friends, live on every phone'},
  ld: [
    {'@context': 'https://schema.org', '@type': 'WebSite', name: BRAND.name, url: abs('/')},
    {'@context': 'https://schema.org', '@type': 'SoftwareApplication', name: BRAND.name, applicationCategory: 'GameApplication', operatingSystem: 'Web browser, Android, iOS',
      url: abs('/'), description: 'Free online dice and board games with friends: Double six, Snakes and ladders and Carrom.', author: {'@type': 'Person', name: BRAND.by},
      offers: {'@type': 'Offer', price: '0', priceCurrency: 'USD'}}
  ],
  body: () => hero('Game night with friends, on every phone',
    'Play Double six, Snakes and ladders and Carrom together online. Make a room, send the link on WhatsApp, and everyone plays live on their own phone.',
    playBtn('Play now') + soft('See the games', '/games/'),
    shot('e1-home', 'The Game Night main menu with Play, Quick match, Ranked and Tournament buttons', 'tilt'),
    'Free · No download · Works on any phone')
  + `<div class="strip"><div class="wrap"><span>${ICON.dice} Rolls made on the server</span><span>${ICON.globe} English and اردو</span><span>${ICON.phone} Install it like an app</span><span>${ICON.gift} No real money, ever</span></div></div>`
  + sec(`<h2 class="center">Pick your game</h2><p class="sub center">Three games, one place, the same friends.</p>${cards(GAMES)}`)
  + sec(`<h2 class="center">Playing takes a minute</h2><ol class="steps">
      <li><b>Open Game Night</b><span>Play as a guest, or sign in with a code we email you. No passwords.</span></li>
      <li><b>Make a room</b><span>Pick the game and the rules, like how many rolls or the roll timer.</span></li>
      <li><b>Share the link</b><span>Send it on WhatsApp or anywhere. Friends tap it and they're in.</span></li>
      <li><b>Play live</b><span>Everyone sees every roll as it happens, and chats or talks while they play.</span></li></ol>
      <div class="center">${playBtn('Make a room', gameLink('play'))}</div>`, 'tint')
  + sec(`<h2 class="center">Everything a game night needs</h2>${feats([
      {i: ICON.friends, t: 'Rooms with friends', d: 'Public or invite-only rooms, invite links and open rooms anyone can join with one tap.', href: '/play-with-friends/'},
      {i: ICON.bolt, t: 'Quick match and ranked', d: 'Get matched with a player in seconds, or climb Bronze to Diamond in monthly seasons.', href: '/ranked/'},
      {i: ICON.trophy, t: 'Tournaments', d: 'Knockout cups up to 32 players, round robins and leagues, with live brackets.', href: '/tournaments/'},
      {i: ICON.club, t: 'Clubs', d: 'Team up with up to 30 players, earn club points and challenge other clubs.', href: '/clubs/'},
      {i: ICON.chat, t: 'Chat, emotes and voice', d: 'Text chat, stickers, quick emotes and live voice in every room.', href: '/play-with-friends/'},
      {i: ICON.eye, t: 'Watch live', d: 'Watch friends and tournament matches roll by roll, and send cheers.', href: '/tournaments/'},
      {i: ICON.replay, t: 'Replays and scorecards', d: 'Every game is saved with a full scorecard. Play it back or share a clip.'},
      {i: ICON.gift, t: 'Daily rewards', d: 'A daily reward, a monthly rewards calendar, missions, lucky boxes and a shop of looks.', href: '/rewards/'},
      {i: ICON.bot, t: 'Vs computer and offline', d: 'Practise against the computer, or pass one phone around the table.'}
    ])}`)
  + split('<h2>Fair by design</h2>', `<p>In online games every roll is made on the server, and the game checks whose turn it is. Nobody can fake a roll, roll for someone else or roll out of turn.</p><p>Want proof? The Fair dice page in the game shows how often each face has come up, for everyone and for you.</p>`,
      shot('w5-watching-double-six', 'Watching a live Double six game, with a double six landing'), true, `<a class="btn soft" href="/fair-play/">How fair play works</a>`)
  + sec(`<h2 class="center">Questions</h2>${faqBlock(FAQ.slice(0, 5))}<p class="center"><a href="/faq/">All questions →</a></p>`, 'tint')
};

const gamesIndex = {
  path: '/games/', title: 'Games: Double six, Snakes and ladders and Carrom',
  description: 'The games in Game Night: Double six, a dice chase like cricket; classic Snakes and ladders; and Carrom in beta. Play with friends, against the computer or in tournaments.',
  crumbs: [{name: 'Games', path: '/games/'}],
  og: {title: 'The games', sub: 'Double six · Snakes and ladders · Carrom'},
  body: () => hero('The games', 'Every game works with rooms, invite links, watching live, history and the leaderboard. Pick one and play.', playBtn('Play now'), shot('s1-choose-game', 'Choosing a game in Game Night'))
    + sec(cards(GAMES))
};

const doubleSix = {
  path: '/games/double-six/', title: 'Double six: the online dice chase game',
  description: 'Double six is a dice game played like a cricket chase: the first player sets a target, the next chases it, a double six rolls again and ties go to a super over. Play free with friends.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Double six', path: '/games/double-six/'}],
  og: {title: 'Double six', sub: 'The dice chase: set a target, chase it, win the super over'},
  body: () => hero('Double six', 'A dice game that plays like a cricket chase. Set a target, chase it down, and keep rolling every time a double six lands.',
      playBtn('Play Double six', gameLink('play')) + soft('Practise vs computer', gameLink('cpu')), shot('rl6-double-six-your-turn', 'Your turn in Double six with two dice'), 'Dice game · 2 or more players')
    + split('<h2>How to play</h2>', list([
        'The host picks <b>1 or 2 dice</b>, how many rolls each player gets, and the time for each roll.',
        'Players take turns in the order they joined. Your score is the sum of your rolls.',
        'With 2 dice, a <b>double six</b> rolls again and adds to the same roll. Example: 6+6, 6+6, 6+3 = 33.',
        'A <b>third double six in a row cancels</b> that roll: it scores 0. With 1 die, three 6s in a row do the same.'
      ]), shot('c2-chasing-need', 'Chasing a target: need 12 from 2 rolls'))
    + split('<h2>It\'s a chase</h2>', `<p>The first player rolls all their rolls and sets the target. Each next player chases the highest total so far and sees what they need, like "Target 22 · Need 12 from 2 rolls". Pass it and your turn ends there.</p><p>A tie at the top goes to a <b>super over</b>: one more roll each, until one player is ahead. Every game has one winner.</p>`,
      shot('c4-super-over', 'A super over to settle a tie'), true)
    + split('<h2>No waiting on anyone</h2>', `<p>Every roll has its own countdown. When it runs out, the server rolls for that player, so a game never gets stuck. Rolls are made on the server, so nobody can fake one.</p>`,
      shot('15-scorecard', 'A Double six scorecard, roll by roll'), false, playBtn('Start a game', gameLink('play')))
};

const snakes = {
  path: '/games/snakes-and-ladders/', title: 'Snakes and ladders online with friends',
  description: 'Play Snakes and ladders online with friends: a wooden board with 8 snakes and 7 ladders, live on every phone. Free, in your browser, with invite links and voice chat.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Snakes and ladders', path: '/games/snakes-and-ladders/'}],
  og: {title: 'Snakes and ladders', sub: 'The classic race to 100, live with friends'},
  body: () => hero('Snakes and ladders', 'The classic race to square 100, on a wooden board with 8 snakes and 7 ladders. Play live with friends on every phone.',
      playBtn('Play Snakes and ladders', gameLink('play')) + soft('Practise vs computer', gameLink('cpu')), shot('s3-board', 'The Snakes and ladders board'), 'Board game · 2 or more players')
    + split('<h2>How to play</h2>', list([
        'Everyone rolls one die in turn and races their pawn to square 100.',
        'Land at the foot of a ladder and climb it. Land on a snake\'s head and slide down to its tail.',
        '<b>Rolling a 6</b> rolls again (a room rule, on by default). Three 6s in a row end your turn.',
        '<b>Finishing:</b> the host picks exact roll (overshoot and you stay put) or any roll that reaches 100.'
      ]), shot('s4-ladder-climb', 'Climbing a ladder'))
    + split('<h2>Fair moves, live</h2>', `<p>The die is rolled and the pawns are moved on the server, so nobody can fake a roll or a position. The roll timer keeps the game moving: when time runs out, the server rolls for you.</p><p>Rooms, invite links, tournaments, watching live, history and the leaderboard all work for Snakes and ladders too.</p>`,
      shot('s5-snake-bite', 'Sliding down a snake'), true, playBtn('Make a room', gameLink('play')))
};

const carrom = {
  path: '/games/carrom/', title: 'Carrom online with friends (beta)',
  description: 'Play Carrom online with friends in your browser: aim the striker, pull back and shoot. Pocket white, black and the red queen. Friendly rooms, tournaments and practice vs computer.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Carrom', path: '/games/carrom/'}],
  og: {title: 'Carrom (beta)', sub: 'Aim, pull back, pocket the queen'},
  body: () => hero('Carrom', 'Slide the striker along your line, pull back on the board and let go. Carrom is in beta: friendly rooms, invites, tournaments and practice are all ready.',
      playBtn('Play Carrom', gameLink('play')) + soft('Practise vs computer', gameLink('cpu')), shot('cr3-board', 'The Carrom board'), 'Board game · Beta')
    + split('<h2>How to play</h2>', list([
        'White discs are 20 points, black 10, and the red queen 50.',
        'Pocket anything and you shoot again.',
        'Pocket the striker and it\'s a foul: −10, and that shot\'s discs go back to the middle.',
        'After 5, 8, 12 or 15 turns each, or once the board is clear, the most points wins.'
      ]), shot('cr4-aiming', 'Aiming the striker'))
    + split('<h2>Watch every shot</h2>', `<p>When you play with friends, the others see your striker and aim move live. Your phone works out each shot and the server checks it and keeps the score.</p><p>During the beta, Carrom is in friendly rooms, invites, tournaments and practice, but not yet in quick match, ranked, clubs or coin tables.</p>`,
      shot('cr6-pocketed', 'A disc pocketed, shoot again'), true, playBtn('Make a Carrom room', gameLink('play')))
};

const friends = {
  path: '/play-with-friends/', title: 'Play games with friends online: rooms, invite links and voice',
  description: 'Make a room, share the invite link on WhatsApp and play live with friends on every phone. Public or invite-only rooms, chat, emotes, stickers, voice chat, rematches and replays.',
  crumbs: [{name: 'Play with friends', path: '/play-with-friends/'}],
  og: {title: 'Play with friends', sub: 'One link, everyone in, live on every phone'},
  body: () => hero('Play with friends', 'One link and everyone is in. Each player uses their own phone, and every roll shows up for everyone the moment it lands.',
      playBtn('Make a room', gameLink('play')) + soft('Browse open rooms', gameLink('open')), shot('lv6-lobby-public', 'A room lobby with an invite link'))
    + split('<h2>Rooms your way</h2>', list([
        '<b>Invite link:</b> share it on WhatsApp, copy it, or send the room code.',
        '<b>Public or invite only:</b> public rooms show under Open rooms, so anyone can join with one tap.',
        '<b>Bots for empty seats:</b> the host can add computer players to a friendly room, and a bot takes the seat of anyone who leaves.',
        '<b>Rematch:</b> after a game, one tap starts the next with the same players.',
        '<b>Rejoin:</b> if your phone locks mid-game, you land back in your match.'
      ]), shot('lv3-open-rooms', 'Open rooms anyone can join'))
    + split('<h2>Talk while you play</h2>', `<p>Every room has text chat, quick emotes and stickers that float up from the sender's avatar. Tap Voice for live voice chat with up to 8 people. Voice goes phone to phone, and Game Night doesn't record it.</p>`,
      shot('r2-strip-in-voice', 'Voice chat in a Snakes and ladders room'), true)
    + split('<h2>Friends, history and replays</h2>', list([
        'Add friends by name or friend code, see who\'s online, and invite them to a game.',
        'Watch a friend\'s game live from their profile (they can turn this off).',
        'Every finished game is saved with a roll-by-roll scorecard.',
        'Play any game back, or make a short clip to share.'
      ]), shot('f5-friends-list', 'The friends list'), false, playBtn('Play with friends', gameLink('play')))
};

const rewards = {
  path: '/rewards/', title: 'Rewards: daily reward, monthly calendar, missions and lucky boxes',
  description: 'Earn coins, gems and looks in Game Night: a daily reward, a monthly rewards calendar with rare days, daily and weekly missions, lucky boxes, and a shop of dice, boards and frames. No real money.',
  crumbs: [{name: 'Rewards', path: '/rewards/'}],
  og: {title: 'Rewards', sub: 'Daily reward · Monthly calendar · Missions · Lucky boxes'},
  body: () => hero('Rewards every day', 'Play, claim and collect. Everything is earned in the game: coins and gems are play money, and nothing costs real money.',
      playBtn('Claim today\'s reward'), shot('e6-activities-daily', 'Daily activities and missions'))
    + sec(feats([
        {i: ICON.gift, t: 'Daily reward', d: 'Claim it once a day. It grows over a 7-day streak, and day 7 is the big one.'},
        {i: ICON.cal, t: 'Monthly rewards calendar', d: 'A reward for each day you play this month. Missed days aren\'t lost, and days 7, 14, 21, 28 and the last day are rare days with looks, gems and boxes.'},
        {i: ICON.star, t: 'Missions and milestones', d: 'New daily challenges, weekly missions, and milestones for games, wins, double sixes, levels and friends.'},
        {i: '🎁', t: 'Lucky boxes', d: 'Lucky, Golden and Diamond boxes hold coins, gems, re-rolls and looks. "What\'s inside" shows every prize and its chance.'},
        {i: '🛍️', t: 'The shop', d: 'A free gift every few hours, daily deals on looks, and packs and bundles, all paid with coins or gems.'},
        {i: '🎨', t: 'Your looks', d: 'Dice skins, board themes, profile frames and titles, shown to everyone you play.'},
        {i: '⬆️', t: 'Levels and XP', d: 'Every game earns XP, wins earn more, and new levels unlock looks and gems.'},
        {i: ICON.friends, t: 'Invite friends', d: 'Share your invite code. When a new friend joins and plays, you both get rewards, in three steps.'}
      ]))
    + split('<h2>A stash for everything you win</h2>', `<p>Season rewards, tournament prizes, level-ups and finished missions all land in your stash. Claim them one by one, or all at once.</p><p class="small">The exact amounts can change from time to time. The game always shows the current ones.</p>`,
      shot('e13-shop', 'The shop with daily deals'), true, playBtn('Open Game Night'))
};

const ranked = {
  path: '/ranked/', title: 'Ranked and monthly seasons: climb from Bronze to Diamond',
  description: 'Quick match finds you a player in seconds. Ranked earns points toward Bronze, Silver, Gold and Diamond tiers, with a fresh leaderboard and tier rewards every month.',
  crumbs: [{name: 'Ranked', path: '/ranked/'}],
  og: {title: 'Ranked seasons', sub: 'Bronze · Silver · Gold · Diamond, every month'},
  body: () => hero('Ranked and seasons', 'Get matched in seconds, win ranked points and climb the tiers. Every month starts a new season.',
      playBtn('Play ranked', gameLink('quick/ranked')) + soft('Quick match', gameLink('quick')), shot('e5-quick-match', 'Quick match'))
    + split('<h2>How ranked works</h2>', list([
        '<b>Quick match</b> pairs you with a random player who\'s also looking. No one free? Keep looking or play the computer.',
        '<b>Ranked</b> uses the same matchmaking for points: win to climb, lose a few back.',
        '<b>Tiers:</b> Bronze, Silver, Gold and Diamond.',
        'Only your first few ranked games a day against the same player count, so points are earned fairly.'
      ]), shot('16-leaderboard', 'The leaderboard'))
    + split('<h2>A new season every month</h2>', `<p>Each month (Pakistan time) starts a fresh ranked leaderboard. When it ends, every tier earns coins and gems, and the top 3 keep a season badge on their profile.</p><p>The leaderboard ranks everyone by games, wins, win rate, best game and more, for all time or the last 7 or 30 days, and can show just your friends.</p>`,
      shot('p2-player-profile', 'A player profile with tier and trophies'), true, playBtn('Climb the tiers', gameLink('quick/ranked')))
};

const tournaments = {
  path: '/tournaments/', title: 'Online dice tournaments: knockout cups, round robins and leagues',
  description: 'Run your own Game Night tournament: knockout cups up to 32 players, round robins and leagues up to 12, live brackets, watch every match live and crown a champion.',
  crumbs: [{name: 'Tournaments', path: '/tournaments/'}],
  og: {title: 'Tournaments', sub: 'Knockout cups · Round robins · Leagues'},
  body: () => hero('Tournaments', 'Make a cup for your friends, family or office. Invite with one link, draw the bracket and play every match live.',
      playBtn('Create a tournament', gameLink('tournaments')), shot('t6b-bracket', 'A knockout bracket'))
    + split('<h2>Three formats</h2>', list([
        '<b>Knockout:</b> up to 32 players, from Round 1 to the Final. Byes are handed out when numbers aren\'t even.',
        '<b>Round robin:</b> everyone plays everyone once, up to 12 players.',
        '<b>League:</b> everyone plays everyone twice, home and away, up to 12 players.',
        'Wins are 3 points and draws 1, and the table sorts itself as results come in.'
      ]), shot('t5b-registration', 'The sign-up lobby'))
    + split('<h2>Every match, live</h2>', list([
        'Each match has its own room, and starts when both players press Start.',
        'A tie in Double six goes to a super over, so every match has a winner.',
        'Everyone in the tournament can watch any match live and send cheers.',
        'Set a start time and players get a reminder before it begins.',
        'The champion gets a banner, confetti and a title on their profile.'
      ]), shot('w3-live-now', 'A live match on the tournament page'), true, playBtn('Start a tournament', gameLink('tournaments')))
};

const clubs = {
  path: '/clubs/', title: 'Clubs: team up, earn points and challenge other clubs',
  description: 'Start or join a Game Night club of up to 30 players. Earn club points every game, top the monthly club board and challenge other clubs to club matches.',
  crumbs: [{name: 'Clubs', path: '/clubs/'}],
  og: {title: 'Clubs', sub: 'Team up · Earn points · Challenge other clubs'},
  body: () => hero('Clubs', 'Team up with up to 30 players under one name, tag and emblem. Play, earn points for your club and climb the monthly club board.',
      playBtn('Find a club', gameLink('clubs')), shot('t14b-champion', 'A champion banner'))
    + sec(feats([
        {i: ICON.club, t: 'Your club, your tag', d: 'Pick a name, a 2 to 4 letter tag and an emblem. The tag shows next to members\' names everywhere.'},
        {i: ICON.star, t: 'Club points', d: 'Every game a member plays with others earns points: more for a win, some just for playing.'},
        {i: ICON.trophy, t: 'Monthly club board', d: 'Clubs are ranked by points each month, and the board starts again on the 1st.'},
        {i: '⚔️', t: 'Club matches', d: 'Owners can challenge another club. Up to 6 a side, every player meets every player of the other club.'}
      ]))
    + sec(`<div class="center">${playBtn('Start or join a club', gameLink('clubs'))}</div>`)
};

const fair = {
  path: '/fair-play/', title: 'Fair play: how Game Night keeps every roll honest',
  description: 'In Game Night online games, every roll is made on the server, turns are checked, and the Fair dice page shows how often each face came up. Coins are play money and can\'t be bought or cashed out.',
  crumbs: [{name: 'Fair play', path: '/fair-play/'}],
  og: {title: 'Fair play', sub: 'Every roll made on the server'},
  body: () => sec(`<h1>Fair play</h1><p class="lead">A game night is only fun when everyone trusts the dice. Here is how Game Night keeps it honest.</p>`, 'pagehead')
    + sec(feats([
        {i: ICON.dice, t: 'Rolls on the server', d: 'In online games your phone only asks to roll. The roll itself is made on the server, so nobody can fake one.'},
        {i: ICON.shield, t: 'Turns are checked', d: 'The server checks whose turn it is and locks the room while it rolls, so nobody can roll out of turn or for someone else.'},
        {i: '📊', t: 'Fair dice check', d: 'In the game, Settings > Fair play shows how often each face 1 to 6 has come up, for everyone and for you, with a plain verdict.'},
        {i: '🎯', t: 'Carrom shots checked', d: 'In Carrom, the shooter\'s phone works out the shot and the server checks it and keeps the score.'},
        {i: '⏱️', t: 'No stalling', d: 'When a roll timer runs out, the server rolls for that player, so nobody can hold a game hostage.'},
        {i: ICON.gift, t: 'Play money only', d: 'Coins and gems can\'t be bought with money or cashed out, and practice games against the computer never use coins.'}
      ]))
    + sec(`<div class="center">${playBtn('Play a fair game')}</div>`)
};

const faq = {
  path: '/faq/', title: 'Frequently asked questions',
  description: 'Answers about Game Night: is it free, do you need to download it, how to play with friends, guest play, fair dice, voice chat, Urdu and offline play.',
  crumbs: [{name: 'FAQ', path: '/faq/'}],
  og: {title: 'Questions and answers', sub: 'Everything about Game Night'},
  ld: [faqLd(FAQ)],
  body: () => sec(`<h1>Questions and answers</h1>${faqBlock(FAQ)}<div class="center">${playBtn('Play now')}</div>`, 'pagehead')
};

// Plain drafts written from what the app does today. Fawad should check them before relying on them.
const updated = 'December 16, 2026';
const privacy = {
  path: '/privacy/', title: 'Privacy policy',
  description: 'What Game Night collects, why, and how long it keeps it: your email for sign-in, your player name and photo, your games, chat and crash reports.',
  crumbs: [{name: 'Privacy', path: '/privacy/'}],
  og: {title: 'Privacy policy', sub: 'What Game Night keeps, and why'},
  body: () => sec(`<article class="prose"><h1>Privacy policy</h1><p class="small">Last updated ${updated}</p>
    <p>Game Night is made by ${BRAND.by}. This page explains what the game keeps about you and why. It collects only what it needs to run the game.</p>
    <h2>What we keep</h2><ul>
      <li><b>Your email address</b>, if you sign in with email or Google, so we can send your sign-in code. It is never shown to other players.</li>
      <li><b>Guest play:</b> a guest account has no email. Guests who stay away for 30 days are removed.</li>
      <li><b>Your player name, profile photo and friend code</b>, which other players see in lobbies, games, profiles and the leaderboard.</li>
      <li><b>Your games and progress:</b> results, scorecards, levels, coins, gems, looks, friends, clubs and tournaments.</li>
      <li><b>Room chat</b> messages, which are cleared after about 7 days. Staff can remove messages that break the rules.</li>
      <li><b>Reports</b> you make about other players, so staff can review them.</li>
      <li><b>Crash reports</b> from the app: the error, the page and your browser name, kept for 30 days.</li>
      <li><b>Notifications</b>, if you turn them on: the address your browser gives us to send them.</li></ul>
    <h2>Voice chat</h2><p>Voice goes directly between players' phones. Game Night does not record it.</p>
    <h2>Where it's stored</h2><p>The game's data is stored with Supabase, which hosts the database and sign-in. Sign-in emails are sent through Supabase too.</p>
    <h2>What we don't do</h2><p>We don't sell your data, and the game has no real-money purchases.</p>
    <h2>Shared links</h2><p>When you share a Game Night link, the preview shows things like your player name, the game and the room or tournament name, so your friends know what they are opening.</p>
    <h2>Your choices</h2><p>You can change your name and photo, turn notifications off, and stop friends from watching your games in Settings. To ask for your data or for your account to be deleted, contact ${BRAND.by}.</p>
  </article>`)
};
const terms = {
  path: '/terms/', title: 'Terms of use',
  description: 'The rules for playing Game Night: play fair, be kind in chat, and know that coins and gems are play money.',
  crumbs: [{name: 'Terms', path: '/terms/'}],
  og: {title: 'Terms of use', sub: 'Play fair, be kind, have fun'},
  body: () => sec(`<article class="prose"><h1>Terms of use</h1><p class="small">Last updated ${updated}</p>
    <p>By playing Game Night you agree to these simple rules.</p>
    <h2>Play fair</h2><p>Don't cheat, use bugs on purpose, or try to get into other players' accounts or the game's systems.</p>
    <h2>Be kind</h2><p>No abuse, hate or spam in names, chat or voice. Staff can remove messages, mute or ban players who break these rules.</p>
    <h2>Play money</h2><p>Coins, gems, boxes and looks are play money. They can't be bought with real money, sold, traded for money or cashed out, and their amounts and prices can change.</p>
    <h2>Your account</h2><p>Keep your email account safe, because your sign-in codes go there. Guest accounts that stay unused for 30 days are removed.</p>
    <h2>The game can change</h2><p>Game Night is offered as it is. Features, rules and rewards can change, and the game may sometimes be down for maintenance.</p>
    <h2>Questions</h2><p>Game Night is made by ${BRAND.by}.</p>
  </article>`)
};

const notFound = {
  path: '/404', title: 'Page not found', noindex: true, out: '404.html',
  description: 'This page doesn\'t exist.',
  body: () => sec(`<div class="center pad"><h1>That page isn't here</h1><p class="lead">The link may be old. The game is one tap away.</p><div class="ctas center">${playBtn('Play now')}<a class="btn soft" href="/">Home</a></div></div>`)
};

export const PAGES = [home, gamesIndex, doubleSix, snakes, carrom, friends, rewards, ranked, tournaments, clubs, fair, faq, privacy, terms, notFound];
export {GAME_URL};
