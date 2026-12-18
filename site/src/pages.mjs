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
  + split('<h2>Feels like a real game</h2>', list([
        '<b>Big, clear buttons:</b> Play, Quick match, Ranked and Tournament right on the home screen.',
        '<b>One menu for everything:</b> seasons, rewards, the shop, friends, clubs and settings, in tidy groups.',
        '<b>Red dots and counts:</b> you see at a glance when a reward is ready or something is new.',
        '<b>Your board, everywhere:</b> pick a board theme and light or dark mode, and every screen takes its colours.'
      ]), shot('m1-menu', 'The Game Night menu with every option in groups'), true)
  + sec(`<h2 class="center">Everything a game night needs</h2>${feats([
      {i: ICON.friends, t: 'Rooms with friends', d: 'Public or invite-only rooms, invite links and open rooms anyone can join with one tap.', href: '/play-with-friends/'},
      {i: ICON.bolt, t: 'Quick match and ranked', d: 'Get matched with a player in seconds, or climb Bronze to Diamond in monthly seasons.', href: '/ranked/'},
      {i: ICON.trophy, t: 'Tournaments', d: 'Knockout cups up to 32 players, round robins and leagues, with live brackets.', href: '/tournaments/'},
      {i: ICON.club, t: 'Clubs', d: 'Team up with up to 30 players, earn club points and challenge other clubs.', href: '/clubs/'},
      {i: ICON.chat, t: 'Chat, emotes and voice', d: 'Text chat, stickers, quick emotes and live voice in every room.', href: '/play-with-friends/'},
      {i: ICON.eye, t: 'Watch live', d: 'Watch friends and tournament matches roll by roll, and send cheers.', href: '/tournaments/'},
      {i: ICON.replay, t: 'Results and replays', d: 'Every game ends on a results screen with your place, a podium and every roll. Play it back or share a clip.'},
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
      shot('15-scorecard', 'A Double six results screen with the podium and scores'), false, playBtn('Start a game', gameLink('play')))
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
        'Your games list shows each result at a glance: win or loss, who you played and the score.',
        'Every finished game opens on a results screen with a podium, then every roll for each player.',
        'Play any game back, or make a short clip to share.'
      ]), shot('g1-your-games', 'Your games list with each win or loss, who you played and the score'), false, playBtn('Play with friends', gameLink('play')))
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

// Legal pages, written from what the game and its servers actually do (see the repo's js/ and supabase/).
// CONTACT is the address players write to for privacy questions and account deletion.
const updated = 'December 16, 2026';
const CONTACT = BRAND.contact;
const contactLink = CONTACT ? `<a href="mailto:${CONTACT}">${CONTACT}</a>` : `${BRAND.by}`;

const privacy = {
  path: '/privacy/', title: 'Privacy policy',
  description: 'What Game Night collects, why, who helps run it, how long it is kept, and how to see or delete your data.',
  crumbs: [{name: 'Privacy', path: '/privacy/'}],
  og: {title: 'Privacy policy', sub: 'What Game Night keeps, and why'},
  body: () => sec(`<article class="prose"><h1>Privacy policy</h1><p class="small">Last updated ${updated}</p>
    <p>Game Night is a free game made and run by ${BRAND.by} ("we"). This policy explains what we collect when you use the game at gamenight.fawadiqbal.dev and this website, why we collect it, who helps us run the game, and the choices you have. We collect only what the game needs to work.</p>

    <h2>What we collect</h2>
    <h3>When you create an account</h3><ul>
      <li><b>Email address</b>, if you sign in with an email code or with Google. We use it to sign you in and to keep your account safe. Other players never see it.</li>
      <li><b>Google sign-in:</b> if you choose it, Google tells us your email address and confirms it's yours. We don't get your Google password or contacts.</li>
      <li><b>Guest play:</b> a guest account has no email. It lives on your device until you save it to an email.</li></ul>
    <h3>What you add or do in the game</h3><ul>
      <li><b>Your profile:</b> player name, profile photo (if you upload one), friend code, level, titles and looks. Other players can see these.</li>
      <li><b>Your games:</b> rooms you join, every roll and score, results, scorecards, rankings, tournaments, clubs and friends.</li>
      <li><b>Play money:</b> your coins, gems, items and their history.</li>
      <li><b>Room chat:</b> messages, emotes and stickers you send in a room. Players in that room can see them.</li>
      <li><b>Reports:</b> if you report a player, we keep your report and who it is about so staff can review it.</li>
      <li><b>Settings:</b> such as language, sound and whether friends may watch your games.</li></ul>
    <h3>Collected automatically</h3><ul>
      <li><b>Crash reports:</b> if the game hits an error, it sends the error message, the page and your browser's name and version.</li>
      <li><b>Activity:</b> when you were last online, so friends can see who's around and inactive guest accounts can be cleared.</li>
      <li><b>Notifications:</b> if you turn them on, your browser gives us an address to send them to.</li>
      <li><b>Technical data:</b> like every website, the services that deliver the game see your IP address and browser details when you connect.</li></ul>
    <h3>Visits to this website</h3>
    <p>This website (not the game) counts its own visits, so we can see which pages help and where visitors come from. For each visit we keep: the pages you open, whether you press a Play button, roughly how long you stay, the site or link that sent you (such as Google or a shared invite), your country, region and city as worked out from your network, your device type, system, browser and language. Your browser keeps a random visitor number in its local storage so a return visit isn't counted as a new person. We don't use cookies for this, we don't store your IP address, we don't link visits to your game account, and no outside analytics or advertising company is involved. Known bots aren't counted.</p>
    <p>To stop this browser being counted, open the website once with <code>?notrack=1</code> at the end of the address (for example play.fawadiqbal.dev/?notrack=1). Add <code>?notrack=0</code> to turn it back on. Clearing this site's data in your browser also removes the visitor number.</p>
    <p>We don't use advertising or ad tracking, and we don't use cookies to track you. The game stores your sign-in and settings in your browser's local storage so you stay signed in.</p>

    <h2>Voice chat</h2>
    <p>Voice goes directly between players' devices when it can. When a network blocks that, it passes through a relay server, which forwards it without storing it. We never record voice chat.</p>

    <h2>Why we use it</h2><ul>
      <li>To run the game: sign you in, save your progress, match you with players and show results.</li>
      <li>To keep it fair and safe: check every roll on our servers, review reports, and stop cheating and abuse.</li>
      <li>To fix problems, using crash reports.</li>
      <li>To improve this website, using the visit counts above.</li>
      <li>To send notifications you turned on, such as a friend's invite or a tournament starting.</li></ul>
    <p>We rely on the agreement between us to provide the game, and on our legitimate interest in keeping it working, fair and safe. For notifications we rely on your consent, which you can withdraw at any time. For counting website visits we rely on our legitimate interest in knowing how the website is used; you can opt out as described above.</p>

    <h2>Who can see it</h2><ul>
      <li><b>Other players</b> see your public profile, your games and results, and messages you send in their rooms.</li>
      <li><b>Shared links:</b> when you share an invite, room, tournament, club, profile or scorecard link, its preview shows your player name, photo and the game, so friends know what they are opening.</li>
      <li><b>Game staff</b> can see account and game data to answer reports, fix problems and enforce the rules.</li>
      <li><b>Service providers</b> who run parts of the game for us, and only for that:
        <ul><li><b>Supabase</b> hosts the database, sign-in, file storage and sends sign-in emails.</li>
        <li><b>Vercel</b> hosts this website and its link previews, and tells our website which country, region and city a visit comes from. <b>GitHub</b> hosts the game's files.</li>
        <li><b>Google</b> provides Google sign-in, if you use it, and the game's fonts. <b>jsDelivr</b> delivers a code library the game loads.</li>
        <li><b>Your browser's push service</b> (from Google, Apple or Mozilla) delivers notifications you turned on.</li>
        <li>A <b>voice relay</b>, such as Cloudflare's, forwards voice when a direct connection isn't possible.</li></ul></li></ul>
    <p>We don't sell or rent your personal data, and we don't share it for advertising. We may share data if the law requires it, or to protect players and the game from harm. Some of these providers process data outside your country, under their own safeguards.</p>

    <h2>How long we keep it</h2><ul>
      <li>Your account and game history: until you delete your account.</li>
      <li>Guest accounts: deleted after 30 days without opening the game.</li>
      <li>Room chat: deleted after about 7 days.</li>
      <li>Crash reports: deleted after 30 days.</li>
      <li>Website visits: each page view and click is deleted after about 90 days, and visit totals after about 13 months.</li>
      <li>Reports about players: kept while needed to keep the game safe.</li></ul>

    <h2>Your choices and rights</h2><ul>
      <li>Change your name and photo, turn notifications off, and stop friends watching your games, in the game's Settings.</li>
      <li>Ask for a copy of your data, ask us to correct it, or ask us to delete your account. See <a href="/delete-account/">Delete your account</a>.</li>
      <li>Depending on where you live, you may also have the right to object to or limit how we use your data, and to complain to your data protection authority.</li></ul>
    <p>Write to ${contactLink} for any of these. We'll reply within 30 days.</p>

    <h2>Children</h2>
    <p>Game Night is for players aged 13 and over. We don't knowingly collect data from children under 13. If you think a child under 13 has an account, contact us and we'll delete it.</p>

    <h2>Security</h2>
    <p>Data travels over encrypted connections. The database only lets each player read and change what the game allows, and every move is checked on our servers. No system is perfectly secure, so keep the email you sign in with safe.</p>

    <h2>Changes</h2>
    <p>If we change this policy, we'll update the date at the top, and tell you in the game when a change matters.</p>

    <h2>Contact</h2>
    <p>Game Night is run by ${BRAND.by}. Questions about privacy: ${contactLink}.</p>
  </article>`)
};

const terms = {
  path: '/terms/', title: 'Terms of use',
  description: 'The terms for playing Game Night: your account, fair play, community rules, play money, moderation and the limits of the service.',
  crumbs: [{name: 'Terms', path: '/terms/'}],
  og: {title: 'Terms of use', sub: 'Play fair, be kind, have fun'},
  body: () => sec(`<article class="prose"><h1>Terms of use</h1><p class="small">Last updated ${updated}</p>
    <p>These terms are an agreement between you and ${BRAND.by}, who makes and runs Game Night ("we"). By playing Game Night or using this website, you agree to them. If you don't agree, please don't use the game.</p>

    <h2>Who can play</h2>
    <p>You must be at least 13 years old to play. If you are under the age of adulthood where you live, a parent or guardian must agree to these terms for you.</p>

    <h2>Your account</h2><ul>
      <li>Give an email address that is yours, and keep it safe, because your sign-in codes go there. You are responsible for what happens on your account.</li>
      <li>One person, one account. Don't share, sell or transfer accounts, or use someone else's.</li>
      <li>Guest accounts live on your device. If you clear your browser or don't open the game for 30 days, a guest account and its progress are lost. Save it to an email to keep it.</li></ul>

    <h2>Community rules</h2>
    <p>Names, photos, chat, voice and everything else you share must not:</p><ul>
      <li>harass, threaten, bully or hate on anyone, or be sexual, violent or shocking;</li>
      <li>share anyone's personal information, including your own, such as phone numbers or addresses;</li>
      <li>spam, advertise, scam, or pretend to be staff or another player;</li>
      <li>break the law or someone else's rights, including copyright.</li></ul>

    <h2>Fair play</h2><p>Don't cheat. That includes using bots, scripts or modified apps, working with others to fix results, using bugs on purpose, or trying to get into other accounts or the game's servers. Report bugs instead of using them.</p>

    <h2>Play money and items</h2><ul>
      <li>Coins, gems, boxes, items and looks are play money for use inside the game only. They have no real-money value.</li>
      <li>They can't be bought with real money, sold, traded for money or anything outside the game, or cashed out.</li>
      <li>We license them to you to use in the game; you don't own them. We can change their amounts, prices, odds and rewards, and we can remove play money or items gained by cheating or by mistake.</li>
      <li>Lucky boxes and other random rewards only ever give play money and items.</li></ul>

    <h2>Moderation</h2>
    <p>We may remove content, mute chat, take back play money, or suspend or ban accounts that break these terms, with or without warning, depending on how serious it is. If you think we got it wrong, contact us.</p>

    <h2>Your content</h2>
    <p>You keep ownership of what you post, such as your name, photo and messages. You give us permission to store it and show it in the game and in link previews, as needed to run the game. We can remove it at any time.</p>

    <h2>Our content</h2>
    <p>The game, its name, art, sounds and code belong to ${BRAND.by}. You may use the game for your own play, but not copy, sell or build on it without permission.</p>

    <h2>The game can change</h2>
    <p>Game Night is free and offered "as is" and "as available". We work to keep it running and fair, but we can't promise it will always be available or free of bugs. We may change, pause or end features, or the whole game, at any time.</p>

    <h2>Limits on our responsibility</h2>
    <p>As far as the law allows, we aren't responsible for indirect losses, or for loss of play money, items or progress. Nothing in these terms limits rights you have by law that can't be limited.</p>

    <h2>Ending your account</h2>
    <p>You can stop playing and ask us to delete your account at any time; see <a href="/delete-account/">Delete your account</a>. We may close accounts that break these terms.</p>

    <h2>Changes to these terms</h2>
    <p>We may update these terms. We'll change the date at the top and tell you in the game when a change matters. If you keep playing after that, the new terms apply.</p>

    <h2>Governing law</h2>
    <p>These terms are governed by the laws of Pakistan, without stopping you from relying on the laws of the country you live in where they protect you.</p>

    <h2>Contact</h2>
    <p>Game Night is run by ${BRAND.by}. Questions about these terms: ${contactLink}. See also the <a href="/privacy/">Privacy policy</a>.</p>
  </article>`)
};

const deleteAccount = {
  path: '/delete-account/', title: 'Delete your Game Night account',
  description: 'How to delete your Game Night account and what happens to your data.',
  crumbs: [{name: 'Delete your account', path: '/delete-account/'}],
  og: {title: 'Delete your account', sub: 'How it works and what is removed'},
  body: () => sec(`<article class="prose"><h1>Delete your Game Night account</h1><p class="small">Last updated ${updated}</p>
    <h2>How to ask</h2><ol>
      <li>Write to ${contactLink} from the email address you sign in with.</li>
      <li>Say "Delete my Game Night account" and include your player name or friend code.</li>
      <li>We'll confirm it's your account, delete it within 30 days, and reply when it's done.</li></ol>
    <p><b>Guest accounts</b> have no email, so you can't ask from one. A guest account is deleted on its own after 30 days without opening the game, or you can clear the game from your browser.</p>
    <h2>What is deleted</h2>
    <p>Your sign-in, email, profile, photo, friends, play money, items, chat messages and settings.</p>
    <h2>What may stay</h2>
    <p>Results of games you played with others stay on their scorecards and leaderboards, without your name. Reports made about you may be kept while needed for safety. Crash reports are deleted after 30 days anyway.</p>
    <p>Deleting an account can't be undone, and its play money and items can't be restored.</p>
  </article>`)
};

const about = {
  path: '/about/', title: 'About Game Night',
  description: 'Game Night is a free set of dice and board games you play live with friends in your browser. Made by Fawad Iqbal, with no ads, no real money and fair rolls.',
  crumbs: [{name: 'About us', path: '/about/'}],
  og: {title: 'About Game Night', sub: 'Dice and board games with friends, made by ' + BRAND.by},
  ld: [{'@context': 'https://schema.org', '@type': 'AboutPage', name: 'About Game Night', url: abs('/about/')}],
  body: () => sec(`<h1>About Game Night</h1><p class="lead">Game Night brings the board games you play at home to every phone, so friends and family can play together wherever they are.</p>`, 'pagehead')
    + sec(`<article class="prose">
    <h2>What it is</h2>
    <p>Game Night is a free set of dice and board games: Double six, Snakes and ladders, and Carrom, which is in beta. One person makes a room, shares the link, and everyone plays live on their own phone, with chat and voice.</p>
    <h2>Who makes it</h2>
    <p>Game Night is made and run by ${BRAND.by}, an independent developer in Pakistan. It is built to be quick to open on any phone, with no download needed, and it works in English and Urdu.</p>
    <h2>What we care about</h2></article>`)
    + sec(feats([
        {i: ICON.shield, t: 'Fair rolls', d: 'In online games every roll is made on the server, so nobody can fake one.', href: '/fair-play/', more: 'How fair play works'},
        {i: ICON.gift, t: 'No real money', d: 'Coins and gems are play money. They can\'t be bought or cashed out.'},
        {i: '🚫', t: 'No ads or tracking', d: 'There are no adverts and no ad tracking. The website counts its own visits, without cookies or outside analytics.', href: '/privacy/', more: 'Privacy policy'},
        {i: ICON.friends, t: 'Friendly tables', d: 'Signed-in players can report anyone from their profile, and the team looks at every report.', href: '/terms/', more: 'Community rules'}
      ]))
    + sec(`<div class="center"><p class="lead">Questions or ideas? <a href="/contact/">Contact us</a>.</p>${playBtn('Play Game Night')}</div>`)
};

const contact = {
  path: '/contact/', title: 'Contact Game Night',
  description: 'How to reach the Game Night team: email for help, feedback, bug reports, account and privacy questions.',
  crumbs: [{name: 'Contact us', path: '/contact/'}],
  og: {title: 'Contact us', sub: 'Help, feedback and account questions'},
  ld: [{'@context': 'https://schema.org', '@type': 'ContactPage', name: 'Contact Game Night', url: abs('/contact/')}],
  body: () => sec(`<article class="prose"><h1>Contact us</h1>
    <p class="lead">Write to ${contactLink}. We read every message and reply as soon as we can.</p>
    <p class="ctas">${CONTACT ? `<a class="btn gold" href="mailto:${CONTACT}?subject=${encodeURIComponent('Game Night')}">Email us</a>` : ''}<a class="btn soft" href="/faq/">Read the FAQ</a></p>
    <h2>What to include</h2>
    <ul class="ticks"><li>Your player name or friend code (in your profile).</li><li>The game and room code, if it's about a game.</li><li>Your phone and browser, and a screenshot, if something went wrong.</li></ul>
    <h2>Quick answers</h2>
    <ul>
      <li><b>A player broke the rules:</b> open their profile in the game and tap Report. The team looks at every report, and the player isn't told who sent it.</li>
      <li><b>Delete your account:</b> see <a href="/delete-account/">Delete your account</a>.</li>
      <li><b>Your data and privacy:</b> see the <a href="/privacy/">Privacy policy</a>.</li>
      <li><b>Lost coins or a game that froze:</b> email us with the room code and the time it happened.</li>
    </ul>
    <p class="small">Please don't send passwords or sign-in codes. We will never ask for them.</p>
  </article>`)
};

const notFound = {
  path: '/404', title: 'Page not found', noindex: true, out: '404.html',
  description: 'This page doesn\'t exist.',
  body: () => sec(`<div class="center pad"><h1>That page isn't here</h1><p class="lead">The link may be old. The game is one tap away.</p><div class="ctas center">${playBtn('Play now')}<a class="btn soft" href="/">Home</a></div></div>`)
};

export const PAGES = [home, gamesIndex, doubleSix, snakes, carrom, friends, rewards, ranked, tournaments, clubs, fair, faq, about, contact, privacy, terms, deleteAccount, notFound];
export {GAME_URL};
