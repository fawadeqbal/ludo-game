// Every page of the website. Only say what the game really does (see the README); no made-up numbers or reviews.
import QRCode from 'qrcode';
import {esc, playBtn, appBtn, shot, shotSrc, abs, icon} from '../lib/layout.mjs';
import {gameLink, GAME_URL, BRAND} from '../lib/config.mjs';

// The day the words or photos last changed, for the sitemap. Bump it when you edit a page.
export const UPDATED = '2027-01-02';

const sec = (inner, cls = '') => `<section class="sec ${cls}"><div class="wrap">${inner}</div></section>`;
const split = (h, p, img, flip = false, cta = '') => sec(`<div class="split${flip ? ' flip' : ''}"><div class="copy">${h}${p}${cta}</div><div class="shots">${img}</div></div>`);
const list = items => `<ul class="ticks">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
const cards = items => `<div class="cards">${items.map(c => `<a class="card" href="${c.href}">${c.img ? `<img src="${shotSrc(c.img)}" alt="" width="520" height="1125" loading="lazy">` : ''}<div><h3>${esc(c.t)}</h3><p>${esc(c.d)}</p><span class="more">${esc(c.more || 'Learn more')} →</span></div></a>`).join('')}</div>`;
const feats = items => `<div class="feats">${items.map(f => `<div class="feat"><span class="fi" aria-hidden="true">${f.i}</span><h3>${esc(f.t)}</h3><p>${f.d}</p>${f.href ? `<a href="${f.href}">${esc(f.more || 'More')} →</a>` : ''}</div>`).join('')}</div>`;
const hero = (h1, lead, ctas, img, kicker = '') => `<section class="hero"><div class="wrap heroin"><div class="copy">${kicker ? `<p class="kicker">${kicker}</p>` : ''}<h1>${h1}</h1><p class="lead">${lead}</p><div class="ctas">${ctas}</div></div><div class="shots">${img}</div></div></section>`;
const soft = (label, to) => `<a class="btn soft" href="${esc(to)}">${esc(label)}</a>`;
const faqBlock = qs => `<div class="faq">${qs.map(([q, a]) => `<details><summary><h3>${esc(q)}</h3></summary><div>${a}</div></details>`).join('')}</div>`;
const faqLd = qs => ({'@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: qs.map(([q, a]) => ({'@type': 'Question', name: q, acceptedAnswer: {'@type': 'Answer', text: a.replace(/<[^>]+>/g, '')}}))});

const GAMES = [
  {href: '/games/ludo/', t: 'Ludo', d: 'Roll a 6 to come out, race round the board and send others back. For 2 to 4, or two against two.', img: 'ludo', more: 'How to play'},
  {href: '/games/carrom/', t: 'Carrom', d: 'Drag to aim, pull the power bar and shoot. Singles, or doubles with teams you choose.', img: 'carrom', more: 'How to play'},
  {href: '/games/snakes-and-ladders/', t: 'Snakes and ladders', d: 'The race to 100 on a wooden board. Pick Easy, Medium or Hard for more snakes.', img: 'snakes', more: 'How to play'},
  {href: '/games/double-six/', t: 'Double six dice', d: 'A dice chase like cricket: set a target, chase it, and settle ties in a super over.', img: 'double-six-hit', more: 'How to play'},
  {href: '/games/kat/', t: 'Kat', d: 'Nine Men\'s Morris. Three in a row is a kat, and takes one of their pieces.', img: 'kat', more: 'How to play'},
  {href: '/games/tic-tac-toe/', t: 'Tic tac toe', d: 'Noughts and crosses. Take turns to mark a square, and the first with three in a row wins.', img: 'tic-tac-toe', more: 'How to play'},
  {href: '/games/rung/', t: 'Rung', d: 'Two against two with cards. One player picks the rung, the suit that beats the rest, and seven tricks win the hand.', img: 'rung', more: 'How to play'},
  {href: '/games/call-break/', t: 'Call break', d: 'Four players, everyone for themselves. Say how many tricks you will take, then go and take them.', img: 'call-break', more: 'How to play'},
  {href: '/games/bluff/', t: 'Bluff', d: 'Put your cards face down and say what they are. Lie if you have to, just don\'t get caught. For 3 to 6.', img: 'bluff', more: 'How to play'}
];

// Tells search engines what each game is.
const gameLd = (name, path, description, img, players, extra = {}) => ({'@context': 'https://schema.org', '@type': 'VideoGame', name: `${name} on ${BRAND.name}`, url: abs(path), description,
  image: abs(`/assets/img/shots/${img}.webp`), genre: 'Board game', gamePlatform: ['Web browser', 'Android', 'iOS'], applicationCategory: 'GameApplication', operatingSystem: 'Any', playMode: ['MultiPlayer', 'SinglePlayer'], inLanguage: ['en', 'ur'],
  numberOfPlayers: {'@type': 'QuantitativeValue', minValue: players[0], maxValue: players[1]}, author: {'@type': 'Person', name: BRAND.by}, offers: {'@type': 'Offer', price: '0', priceCurrency: 'USD'}, ...extra});

// "Take it with you", near the end of the main pages.
const appBand = cta => sec(`<div class="appband"><div class="copy"><h2>Keep Game Night on your phone</h2><p>Open it from your home screen, full screen, and jump back into your match in one tap.</p><div class="ctas">${appBtn(cta, 'gold')}${soft('Play in the browser', GAME_URL)}</div></div><div class="shots duo">${shot('home', 'The Game Night home screen')}${shot('ludo', 'A game of Ludo for four')}</div></div>`, 'app');

export const FAQ = [
  ['Is Game Night free?', 'Yes. Game Night is free to play, and nothing in it costs real money. Coins and gems are play money you earn by playing.'],
  ['Do I need to download anything?', 'No. Game Night runs in your phone or computer browser. If you like, keep it on your home screen and open it like an app. <a href="/download/">How to get it on your phone</a>.'],
  ['Do I need an account?', 'You can start as a guest, play the computer and join friends\' rooms. Save your progress with your email (or Google) to unlock Quick play, ranked, tournaments, clubs and friends. Everything you earned as a guest stays.'],
  ['How do I play with friends?', `Make a room, pick the game and rules, then share the invite link on WhatsApp or anywhere. Your friends open it and join on their own phones. <a href="/play-with-friends/">More about playing with friends</a>.`],
  ['Is the dice fair?', `Every roll in an online game is made on the server, not on anyone's phone, so nobody can fake a roll or roll out of turn. The Fair dice page in the game shows how often each face has come up. <a href="/fair-play/">How fair play works</a>.`],
  ['Is this gambling?', 'No. Coins and gems can\'t be bought with money and can\'t be cashed out. Coin tables only use play coins you earned in the game.'],
  ['Can I play without internet?', 'Yes. Play offline lets everyone take turns on one phone, and you can practise against the computer. In the Android app, Play nearby also joins phones in the same room over Wi-Fi, a hotspot or Bluetooth, with no internet. Ludo and the card games aren\'t in Play nearby yet.'],
  ['Is there voice chat?', 'Yes. Rooms have text chat, emotes, stickers and live voice for up to 8 people. Voice goes phone to phone and Game Night doesn\'t record it.'],
  ['Can I play in Urdu?', 'Yes. Pick اردو under Language in Settings, and the menus and buttons switch to Urdu.'],
  ['Which games can I play?', 'Ludo (solo or teams of two), Carrom (singles and doubles), Snakes and ladders, Double six dice (a dice chase), Kat (Nine Men\'s Morris), Tic tac toe (noughts and crosses), and three card games: Rung, Call break and Bluff.'],
  ['Can I play Ludo with friends?', 'Yes. Make a Ludo room for 2 to 4 players, or two against two, and send the link. A full game has 4 pieces each, and a quick one has 2. <a href="/games/ludo/">How Ludo works here</a>.'],
  ['Can I play card games with friends?', 'Yes. <a href="/games/rung/">Rung</a> and <a href="/games/call-break/">Call break</a> are for 4 players, and <a href="/games/bluff/">Bluff</a> is for 3 to 6. Make a room and send the link, play the computer, or pass one phone around. You can play them for fun or for play coins, and a coin room is by invitation only. They aren\'t in Quick play, ranked or tournaments.'],
  ['How do I get help?', 'In the game, open Settings or the menu and tap Write to support. You chat with the team right there and see when your question is being looked at, answered and solved. With a saved account you can add up to 3 pictures. You can also <a href="/contact/">email us</a>.'],
  ['Can I stop someone bothering me?', 'Yes. Open their profile to mute, block or report them. Muting hides their messages and voice on your phone. Blocking also stops friend requests and invites between you. They aren\'t told.'],
  ['Can I change how the game looks?', 'Yes. It starts on the Midnight board and follows your phone\'s light or dark mode. Pick light or dark in Settings, and put on other boards, dice and frames in the locker.'],
  ['Who makes Game Night?', `Game Night is made by ${BRAND.by}.`]
];

const ICON = {
  dice: '🎲', friends: '👥', trophy: '🏆', club: '🛡️', chat: '💬', eye: '👀', replay: '🎬', gift: '🎁', shield: '✅', globe: '🌐', bot: '🤖', phone: '📱', bolt: '⚡', star: '⭐', cal: '📅'
};

// The phone in the hero: tap a name to see that screen.
const TOUR = [
  ['home', 'Home', 'The Game Night home screen with Quick play, Create room, Ranked and Tournament buttons'],
  ['ludo', 'Ludo', 'A four-player game of Ludo, with a 5 rolled'],
  ['carrom', 'Carrom', 'Lining up a shot in Carrom'],
  ['snakes', 'Snakes', 'A three-player race in Snakes and ladders'],
  ['double-six-hit', 'Dice', 'A double six, so you roll again'],
  ['kat', 'Kat', 'A game of Kat, with eight pieces placed'],
  ['tic-tac-toe', 'Tic tac toe', 'A game of Tic tac toe, with X to play'],
  ['rung', 'Rung', 'A hand of Rung, with three cards on the table'],
  ['call-break', 'Call break', 'A hand of Call break, with your turn to beat the jack'],
  ['bluff', 'Bluff', 'A game of Bluff for five, with cards face down on the table']
];
const tour = () => `<div class="tour" data-tour><figure class="phone">${TOUR.map(([n, , alt], i) => `<img src="${shotSrc(n)}" alt="${esc(alt)}" width="520" height="1126" decoding="async" id="t-${n}" ${i ? 'loading="lazy" hidden' : 'fetchpriority="high"'}>`).join('')}</figure>
  <div class="tabs" role="group" aria-label="Look inside the game">${TOUR.map(([n, label], i) => `<button type="button" data-show="t-${n}" aria-pressed="${!i}">${label}</button>`).join('')}</div></div>`;

// Two dice to try on the page, with Double six's own rule. site.js rolls them.
const die = () => `<span class="die" data-n="6">${'<i></i>'.repeat(9)}</span>`;
const tryDice = () => `<div class="try" data-try><button type="button" class="dice" aria-label="Roll the dice">${die()}${die()}</button>
  <p class="trysay" role="status" aria-live="polite">Tap the dice.</p><p class="trysum" aria-hidden="true"></p></div>`;

// A strip of photos to swipe through.
const reel = items => `<div class="reel" tabindex="0" role="group" aria-label="Photos of new features. Scroll sideways.">${items.map(([n, t, d]) => `<article>${shot(n, t)}<h3>${esc(t)}</h3><p>${esc(d)}</p></article>`).join('')}</div>`;

const home = {
  path: '/', fullTitle: 'Game Night: play Ludo, Carrom and Snakes and ladders with friends',
  title: 'Ludo, Carrom, board and card games with friends',
  description: 'Play Ludo, Carrom, Snakes and ladders, dice, Kat, Tic tac toe, Rung, Call break and Bluff online with friends. Make a room, send the link and play live. Free.',
  og: {title: 'Game Night', sub: 'Ludo, Carrom, Snakes and ladders, dice, Kat, Tic tac toe, Rung, Call break and Bluff with friends, live', shot: 'home'},
  ld: [
    {'@context': 'https://schema.org', '@type': 'WebSite', name: BRAND.name, url: abs('/'), inLanguage: 'en'},
    {'@context': 'https://schema.org', '@type': 'Organization', name: BRAND.name, url: abs('/'), logo: abs('/assets/img/icon-512.png'), founder: {'@type': 'Person', name: BRAND.by}, contactPoint: {'@type': 'ContactPoint', contactType: 'customer support', url: abs('/contact/')}},
    {'@context': 'https://schema.org', '@type': 'SoftwareApplication', name: BRAND.name, applicationCategory: 'GameApplication', operatingSystem: 'Web browser, Android, iOS',
      url: abs('/'), description: 'Free online board, dice and card games with friends: Ludo, Carrom, Snakes and ladders, Double six dice, Kat, Tic tac toe, Rung, Call break and Bluff.', author: {'@type': 'Person', name: BRAND.by},
      screenshot: ['home', 'ludo', 'carrom', 'snakes', 'double-six-hit', 'kat', 'tic-tac-toe', 'rung', 'call-break', 'bluff'].map(n => abs(`/assets/img/shots/${n}.webp`)), offers: {'@type': 'Offer', price: '0', priceCurrency: 'USD'}}
  ],
  body: () => hero('Game night with friends, on every phone',
    'Play Ludo, Carrom, Snakes and ladders, Double six dice, Kat, Tic tac toe, Rung, Call break and Bluff together online. Make a room, send the link on WhatsApp, and everyone plays live on their own phone.',
    playBtn('Play now', GAME_URL, '', 'hero_play') + appBtn('hero'),
    tour(), 'Free · Works on any phone')
  + `<div class="strip"><div class="wrap"><span>${ICON.dice} Rolls made on the server</span><span>${ICON.globe} English and اردو</span><span>${ICON.phone} Opens like an app</span><span>${ICON.gift} No real money, ever</span></div></div>`
  + sec(`<h2 class="center">Pick your game</h2><p class="sub center">Nine games, one place, the same friends.</p>${cards(GAMES)}`)
  + sec(`<div class="split"><div class="copy"><h2>Go on, roll</h2><p>In Double six dice, a pair of sixes rolls again and adds to the same roll. Three in a row and you lose it all.</p><p class="small">These two dice roll here on the page, just for fun. In an online game, every roll is made on our server.</p><div class="ctas">${playBtn('Play it for real', gameLink('play'), '', 'dice_play')}</div></div>${tryDice()}</div>`, 'felt')
  + sec(`<h2 class="center">New in Game Night</h2><p class="sub center">Fresh from the last few updates.</p>${reel([
      ['rung-choose', 'Rung is here', 'Two against two. Look at your first five cards, pick the rung and take seven tricks.'],
      ['call-break-call', 'So is Call break', 'Say how many tricks you will take. Make your call for the points, or lose it all.'],
      ['bluff-caught', 'And Bluff', 'Cards face down, and anyone can call you out. Whoever is wrong takes the pile.'],
      ['pick-tic-tac-toe', 'Tic tac toe', 'Three in a row wins. Play a friend, meet someone in Quick play, or take on the computer.'],
      ['support', 'Help, right in the game', 'Write to our team from Settings and read the answer in the same chat, the moment it comes.'],
      ['home-dark', 'Midnight, the new look', 'The board every new player starts on. Light or dark, just like your phone.'],
      ['tables', 'New coin tables', 'Every table is a place of its own now, with the prize in the middle. Swipe to the one you like.'],
      ['match', 'Ready, both of you?', 'Quick play shows who you meet, what is in the pot and who goes first.'],
      ['ludo', 'Ludo is here', 'With friends, in Quick play, against the computer or on one phone. A full game, or a quick one with 2 pieces.'],
      ['ludo-teams', 'Two against two', 'Ludo in teams. Partners sit opposite, roll for each other at the end and win together.'],
      ['menu', 'Everything in one menu', 'Play, compete, rewards, shop, friends and you, with a number on whatever is waiting.'],
      ['ludo-mughal', 'Mughal Garden', 'One of three sets to collect: marble boards, painted borders and matching dice.'],
      ['carrom-onyx', 'Royal Onyx', 'Black and gold, on the Carrom board, the dice and the table around them.'],
      ['snakes-truck', 'Truck Art', 'Every colour of the road, for the board, the dice and your frame.']
    ])}`)
  + sec(`<h2 class="center">Playing takes a minute</h2><ol class="steps">
      <li><b>Open Game Night</b><span>Play as a guest, or sign in with a code we email you. No passwords.</span></li>
      <li><b>Make a room</b><span>Pick the game and the rules, like the board, the teams or the turn timer.</span></li>
      <li><b>Share the link</b><span>Send it on WhatsApp or anywhere. Friends tap it and they're in.</span></li>
      <li><b>Play live</b><span>Everyone sees every move as it happens, and chats or talks while they play.</span></li></ol>
      <div class="center">${playBtn('Make a room', gameLink('play'))}</div>`, 'tint')
  + split('<h2>One link, everyone in</h2>', list([
        '<b>Send it anywhere:</b> WhatsApp, a text or a room code read out loud.',
        '<b>Nobody left waiting:</b> the game starts when every player\'s board is up.',
        '<b>Chat and voice:</b> messages, stickers and live voice stay open while you play.',
        '<b>Rematch:</b> when everyone says yes, the next game starts with the same players.'
      ]), shot('lobby', 'A Ludo room with three players and its invite link'), true, soft('Play with friends', '/play-with-friends/'))
  + sec(`<h2 class="center">Everything a game night needs</h2>${feats([
      {i: ICON.friends, t: 'Rooms with friends', d: 'Public or invite-only rooms, invite links and open rooms anyone can join with one tap.', href: '/play-with-friends/'},
      {i: ICON.bolt, t: 'Quick play and ranked', d: 'Sit at a table, meet a player, and climb from Bronze to Diamond in monthly seasons.', href: '/ranked/'},
      {i: ICON.trophy, t: 'Tournaments', d: 'Knockout cups up to 32 players, round robins and leagues, with live brackets.', href: '/tournaments/'},
      {i: ICON.club, t: 'Clubs', d: 'Team up with up to 30 players, earn club points and challenge other clubs.', href: '/clubs/'},
      {i: ICON.eye, t: 'Watch live', d: 'Watch friends and tournament matches move by move, and send cheers.', href: '/tournaments/'},
      {i: ICON.replay, t: 'Results and replays', d: 'Every game ends on a podium. Play any board or dice game back, and film it with your phone to share.', href: '/play-with-friends/'},
      {i: ICON.gift, t: 'Daily rewards', d: 'A daily reward, a monthly calendar, Lucky dice, missions, lucky boxes and a shop of looks.', href: '/rewards/'},
      {i: ICON.bot, t: 'Vs computer and offline', d: 'Practise against the computer at three levels, or pass one phone around without internet.', href: '/games/'},
      {i: '📡', t: 'Phones side by side', d: 'The Android app finds phones in the same room, even without internet, and shows your streak and cups on your home screen.', href: '/download/'},
      {i: '🎨', t: 'Make it yours', d: 'Start on Midnight, then collect boards, dice, frames, titles and sounds. Light or dark, as you like.', href: '/rewards/'},
      {i: ICON.shield, t: 'Friendly tables', d: 'Mute, block or report anyone from their profile. They aren\'t told.', href: '/play-with-friends/#friendly'},
      {i: ICON.chat, t: 'Help when you need it', d: 'Write to support inside the game, add a picture and chat with the team that makes it.', href: '/contact/'}
    ])}`)
  + split('<h2>Fair by design</h2>', `<p>In online games every roll is made on the server, and the game checks whose turn it is. Nobody can fake a roll, roll for someone else or roll out of turn.</p><p>Want proof? The Fair dice page in the game shows how often each face has come up, for everyone and for you.</p>`,
      shot('chase', 'Chasing a target in Double six: need 15 from 2 rolls'), false, `<a class="btn soft" href="/fair-play/">How fair play works</a>`)
  + appBand('home_band')
  + sec(`<h2 class="center">Questions</h2>${faqBlock(FAQ.slice(0, 5))}<p class="center"><a href="/faq/">All questions →</a></p>`, 'tint')
};

const gamesIndex = {
  path: '/games/', title: 'Ludo, Carrom, dice, Rung, Bluff and more',
  description: 'Nine games to play with friends online: Ludo, Carrom, Snakes and ladders, Double six dice, Kat, Tic tac toe, and the card games Rung, Call break and Bluff.',
  crumbs: [{name: 'Games', path: '/games/'}],
  og: {title: 'The games', sub: 'Ludo · Carrom · Snakes and ladders · Double six dice · Kat · Tic tac toe · Rung · Call break · Bluff', shot: 'ludo'},
  body: () => hero('The games', 'Every game works with rooms, invite links, watching live and the leaderboard. Quick play and replays are for the board and dice games. Tournaments are for Carrom, Snakes and ladders, Double six dice and Kat, for now.', playBtn('Play now') + appBtn('games_hero'), shot('pick-game', 'Choosing a game in Game Night', '', true))
    + sec(cards(GAMES)) + appBand('games_band')
};

const ludo = {
  path: '/games/ludo/', title: 'Ludo online with friends: solo or in teams',
  description: 'Play Ludo online with friends, free. Make a room for 2 to 4, play two against two, or a quick game with 2 pieces. Fair dice, chat and voice, on any phone.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Ludo', path: '/games/ludo/'}],
  og: {title: 'Ludo', sub: 'Send them back, get home first. For 2 to 4, or two against two', shot: 'ludo'},
  ld: [gameLd('Ludo', '/games/ludo/', 'Ludo online with friends, for 2 to 4 players or two teams of two.', 'ludo', [2, 4])],
  body: () => hero('Ludo', 'Roll a 6 to come out, race round the board and send the others back. Play with friends on every phone, everyone for themselves or two against two.',
      playBtn('Play Ludo', gameLink('new/ludo')) + appBtn('ludo_hero'), shot('ludo', 'A four-player game of Ludo, with a 5 rolled', '', true), 'Board game · 2 to 4 players')
    + split('<h2>How to play</h2>', list([
        '<b>Come out:</b> only a 6 brings a piece onto the board.',
        '<b>Send them back:</b> land on someone else\'s piece and it starts again. The 8 star squares are safe, and nobody can block the way.',
        '<b>Roll again</b> after a 6, after sending someone back and when a piece gets home. A third 6 in a row doesn\'t count and ends your turn.',
        '<b>Get home:</b> the last roll must be exact. The first with every piece home wins.'
      ]), shot('ludo-win', 'The podium after a quick game of Ludo'))
    + split('<h2>Two against two</h2>', `<p>Pick Teams and partners sit opposite each other. Once your own pieces are home, you roll for your partner, and you win together.</p>`,
      shot('ludo-teams', 'Ludo in teams, with your partner across the board'), true, playBtn('Make a Ludo room', gameLink('new/ludo')))
    + split('<h2>A long game or a quick one</h2>', list([
        '<b>Full game:</b> 4 pieces each.',
        '<b>Quick game:</b> 2 pieces each, in about half the time.',
        '<b>Quick play:</b> meet another player at a table and play for ranked points.',
        '<b>No friends around?</b> Play the computer at three levels, or pass one phone around. Both work without an account.'
      ]), shot('tables-ludo', 'Picking a Ludo table in Quick play'), false, soft('Practise vs computer', gameLink('cpu/ludo')))
    + split('<h2>Dice you can trust</h2>', `<p>In online games every roll is made on the server, never on anyone\'s phone, and the server moves the pieces too. If a player walks away, their turn is played for them, so the game goes on.</p>`,
      shot('ludo-mughal', 'The Ludo board in the Mughal Garden look'), true, soft('How fair play works', '/fair-play/'))
    + appBand('ludo_band')
};

const doubleSix = {
  path: '/games/double-six/', title: 'Double six dice: the online dice chase game',
  description: 'A dice game played like a cricket chase: set a target, chase it, roll again on a double six and settle ties in a super over. Play free with friends.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Double six dice', path: '/games/double-six/'}],
  og: {title: 'Double six dice', sub: 'The dice chase: set a target, chase it, win the super over', shot: 'double-six-hit'},
  ld: [gameLd('Double six dice', '/games/double-six/', 'A dice game played like a cricket chase.', 'double-six-hit', [2, 8], {genre: 'Dice game'})],
  body: () => hero('Double six dice', 'A dice game that plays like a cricket chase. Set a target, chase it down, and keep rolling every time a double six lands.',
      playBtn('Play Double six dice', gameLink('new/double_six')) + soft('Practise vs computer', gameLink('cpu/double_six')), shot('double-six-hit', 'A double six, so you roll again', '', true), 'Dice game · 2 to 8 players')
    + split('<h2>How to play</h2>', list([
        'The host picks <b>1 or 2 dice</b>, how many rolls each player gets, and the time for each roll.',
        'Players take turns in the order they joined. Your score is the sum of your rolls.',
        'With 2 dice, a <b>double six</b> rolls again and adds to the same roll. Example: 6+6, 6+6, 6+3 = 33.',
        'A <b>third double six in a row cancels</b> that roll: it scores 0. With 1 die, three 6s in a row do the same.'
      ]), shot('chase', 'Chasing a target of 25: need 15 from 2 rolls'))
    + split('<h2>It\'s a chase</h2>', `<p>The first player rolls all their rolls and sets the target. Each next player chases the highest total so far and sees what they need, like "Target 25 · Need 15 from 2 rolls". The last player stops the moment they pass it.</p><p>A tie at the top goes to a <b>super over</b>: one more roll each, until one player is ahead. Every game has one winner.</p>`,
      shot('results', 'The results, with a podium and rewards'), true)
    + split('<h2>No waiting on anyone</h2>', `<p>Every roll has its own countdown. When it runs out, the server rolls for that player, so a game never gets stuck. Rolls are made on the server, so nobody can fake one.</p><p>Don\'t like a roll? If the room allows it, spend a few gems or a re-roll token to throw it away and roll again. Never in ranked.</p>`,
      shot('leaderboard', 'The Double six leaderboard'), false, playBtn('Start a game', gameLink('play'))) + appBand('double_six_band')
};

const snakes = {
  path: '/games/snakes-and-ladders/', title: 'Snakes and ladders online with friends',
  description: 'Play Snakes and ladders online with friends: a wooden board, three levels of snakes, live on every phone. Free, with invite links and voice chat.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Snakes and ladders', path: '/games/snakes-and-ladders/'}],
  og: {title: 'Snakes and ladders', sub: 'The classic race to 100, live with friends', shot: 'snakes'},
  ld: [gameLd('Snakes and ladders', '/games/snakes-and-ladders/', 'The classic race to square 100, live with friends.', 'snakes', [2, 8])],
  body: () => hero('Snakes and ladders', 'The classic race to square 100, on a wooden board with 7 ladders and as many snakes as you dare. Play live with friends on every phone.',
      playBtn('Play Snakes and ladders', gameLink('new/snakes')) + soft('Practise vs computer', gameLink('cpu/snakes')), shot('snakes', 'A three-player race in Snakes and ladders on the Hard board', '', true), 'Board game · 2 to 8 players')
    + split('<h2>How to play</h2>', list([
        'Everyone rolls one die in turn and races their pawn to square 100.',
        'Land at the foot of a ladder and climb it. Land on a snake\'s head and slide down to its tail.',
        '<b>Pick the board:</b> Easy has 3 short snakes, Medium has 5, and Hard is the classic with 8.',
        '<b>Rolling a 6</b> rolls again (a room rule, on by default). Three 6s in a row end your turn.',
        '<b>Finishing:</b> the host picks exact roll (overshoot and you stay put) or any roll that reaches 100. With three or more players, the rest play on for second.'
      ]), shot('snakes-ladder', 'Climbing a ladder from 8 to 34'))
    + split('<h2>Fair moves, live</h2>', `<p>The die is rolled and the pawns are moved on the server, so nobody can fake a roll or a position. Pawns on one square stand side by side, and a bitten pawn slides down the snake itself, from head to tail. The roll timer keeps the game moving: when time runs out, the server rolls for you.</p><p>Rooms, invite links, tournaments, watching live, history and the leaderboard all work for Snakes and ladders too.</p>`,
      shot('snake-bite', 'A snake bite, sliding from 17 down to 7'), true, playBtn('Make a room', gameLink('play'))) + appBand('snakes_band')
};

const carrom = {
  path: '/games/carrom/', title: 'Carrom online with friends: singles and doubles',
  description: 'Play Carrom online with friends in your browser. Drag to aim, pull the power bar and shoot. Singles, doubles, Quick play and tournaments.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Carrom', path: '/games/carrom/'}],
  og: {title: 'Carrom', sub: 'Drag to aim, pull the power bar, cover the queen', shot: 'carrom'},
  ld: [gameLd('Carrom', '/games/carrom/', 'Carrom online, singles or doubles.', 'carrom', [2, 4])],
  body: () => hero('Carrom', 'Drag on the board to line up your shot, pull the power bar and let go. Play one on one, or two against two.',
      playBtn('Play Carrom', gameLink('new/carrom')) + appBtn('carrom_hero'), shot('carrom', 'Lining up a shot in Carrom', '', true), 'Board game · 2 or 4 players')
    + split('<h2>How to play</h2>', list([
        'Whoever breaks plays white, and the other side plays black.',
        'Pocket one of yours and you shoot again.',
        '<b>The queen:</b> once one of yours is down, you may take her. Cover her with one of yours on the same shot or the next, or she goes back.',
        '<b>Fouls:</b> pocket the striker and your turn ends, and one of your pieces comes back out.',
        '<b>Winning a board:</b> clear all of yours. You get a point for each piece they have left, and 3 for the queen.'
      ]), shot('carrom-break', 'A Carrom board set up for the break'))
    + split('<h2>Doubles, your way</h2>', `<p>Set the room to four players and the lobby shows two teams. Tap a free place to join a friend. The host can swap players or shuffle everyone, and the teams stay together for the rematch.</p><p>Partners sit opposite each other and win together.</p>`,
      shot('teams', 'Choosing teams for Carrom doubles'), true, playBtn('Make a Carrom room', gameLink('new/carrom')))
    + split('<h2>Aim that stays put</h2>', list([
        '<b>One clear line</b> shows where the striker goes and which way the piece will leave.',
        '<b>A power bar</b> beside the board. Pull it down to shoot, or push it back up to call the shot off.',
        '<b>A fine-aim wheel</b> for the last hair of a degree.',
        '<b>Everyone sees it live:</b> friends watch your aim move and your power fill.'
      ]), shot('tables', 'Picking a Carrom table in Quick play'), false, soft('Practise vs computer', gameLink('cpu/carrom')))
    + appBand('carrom_band')
};

const kat = {
  path: '/games/kat/', title: 'Kat: play Nine Men\'s Morris online with friends',
  description: 'Play Kat, also called Nine Men\'s Morris or Mill, online with friends. Three in a row takes a piece. Boards with three, six, nine or twelve pieces.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Kat', path: '/games/kat/'}],
  og: {title: 'Kat', sub: 'Nine Men\'s Morris with friends. Three in a row takes a piece', shot: 'kat'},
  ld: [gameLd('Kat', '/games/kat/', 'Nine Men\'s Morris online with friends.', 'kat', [2, 2], {alternateName: ['Nine Men\'s Morris', 'Mill', 'Mühle', 'Merels', 'کاٹ']})],
  body: () => hero('Kat', 'You may know it as Nine Men\'s Morris, Mill or Mühle. Place your pieces, line up three, and take one of theirs.',
      playBtn('Play Kat', gameLink('new/kat')) + appBtn('kat_hero'), shot('kat', 'A game of Kat with eight pieces placed', '', true), 'Board game · 2 players')
    + split('<h2>How to play</h2>', list([
        '<b>Place:</b> light goes first. Take turns putting your nine pieces on empty points.',
        '<b>Make a kat:</b> three of your pieces in a row along a line takes one of theirs.',
        '<b>Move:</b> once every piece is down, slide one along a line to the next empty point.',
        '<b>Win:</b> bring them down to two pieces, or leave them with no move.'
      ]), shot('tables-kat', 'Picking a Kat table in Quick play'))
    + split('<h2>Four boards, your rules</h2>', list([
        '<b>Three, Six, Nine or Twelve:</b> from a two-minute game to a long think, with diagonal lines on Twelve.',
        '<b>Flying:</b> choose whether your last three pieces may jump anywhere.',
        '<b>Taking:</b> choose whether pieces in a kat are safe.',
        '<b>Practise:</b> play the computer at three levels, or a friend on the same phone.'
      ]), shot('history', 'Your games, with wins and losses'), true, playBtn('Make a Kat room', gameLink('new/kat')))
    + appBand('kat_band')
};

const ticTacToe = {
  path: '/games/tic-tac-toe/', title: 'Tic tac toe online with friends, free',
  description: 'Play Tic tac toe online with friends, also called noughts and crosses. Send a link, meet a player at a coin table, or play the computer at three levels.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Tic tac toe', path: '/games/tic-tac-toe/'}],
  og: {title: 'Tic tac toe', sub: 'Three in a row wins. Quick games with friends', shot: 'tic-tac-toe'},
  ld: [gameLd('Tic tac toe', '/games/tic-tac-toe/', 'Tic tac toe online with friends, on the classic 3 by 3 board.', 'tic-tac-toe', [2, 2], {alternateName: ['Noughts and crosses', 'Xs and Os']})],
  body: () => hero('Tic tac toe', 'You may know it as noughts and crosses. Take turns to mark a square, and get three in a row before they do. Games are quick, so there is always time for one more.',
      playBtn('Play Tic tac toe', gameLink('new/tic_tac_toe')) + appBtn('tic_tac_toe_hero'), shot('tic-tac-toe', 'A game of Tic tac toe on a chalkboard, with X to play', '', true), 'Board game · 2 players')
    + split('<h2>How to play</h2>', list([
        '<b>Take turns:</b> X goes first. Tap an empty square to put your mark there, and there it stays.',
        '<b>Three in a row wins:</b> across, down or corner to corner.',
        '<b>A full board is a draw</b> when nobody has three in a row.',
        '<b>Play again:</b> in the same room, the other player gets X and goes first.'
      ]), shot('tic-tac-toe-win', 'Three in a row, and the game is won'))
    + split('<h2>Pick who you play</h2>', list([
        '<b>A friend:</b> make a room and send the link. You choose 10, 15, 20 or 30 seconds for each move, or no timer.',
        '<b>Quick play:</b> meet another player at a coin table. The winner takes the pot, and a draw gives you both your entry back.',
        '<b>The computer:</b> three levels. On Hard it never loses, so a draw is a good result.',
        '<b>One phone:</b> pass it back and forth. No account needed.'
      ]), shot('tables-tic-tac-toe', 'Picking a Tic tac toe table in Quick play'), true, soft('Practise vs computer', gameLink('cpu/tic_tac_toe')))
    + split('<h2>Fair, and never stuck</h2>', `<p>In online games the server checks whose turn it is and places every mark, so nobody can play twice or change the board. If the move timer runs out, a move is made for that player and the game goes on.</p><p>Watching live, replays and the leaderboard all work for Tic tac toe too. It isn\'t in tournaments yet.</p>`,
      shot('pick-tic-tac-toe', 'Tic tac toe in the list of games'), false, playBtn('Make a Tic tac toe room', gameLink('new/tic_tac_toe')))
    + appBand('tic_tac_toe_band')
};

const rung = {
  path: '/games/rung/', title: 'Rung online with friends, free',
  description: 'Play Rung, also called Court Piece, online with friends. Two against two, single or double sir, one hand or up to 10 points. Send a link and play free.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Rung', path: '/games/rung/'}],
  og: {title: 'Rung', sub: 'Two against two, and one suit that beats the rest', shot: 'rung'},
  ld: [gameLd('Rung', '/games/rung/', 'Rung (Court Piece) online with friends, for two teams of two.', 'rung', [4, 4], {genre: 'Card game', alternateName: ['Rang', 'Court Piece', 'Coat Piece', 'رنگ']})],
  body: () => hero('Rung', 'You may know it as Court Piece. Two against two: one player picks the suit that beats the rest, and the first team to seven tricks wins the hand.',
      playBtn('Play Rung', gameLink('new/rung')) + appBtn('rung_hero'), shot('rung', 'A hand of Rung, with three cards on the table and your turn to play', '', true), 'Card game · 4 players')
    + split('<h2>How to play</h2>', list([
        '<b>Pick the rung:</b> one player looks at their first five cards and chooses a suit. It beats the other three. Then everyone gets 13 cards.',
        '<b>Follow the suit</b> that was led if you have it. If you don\'t, play the rung to take the trick, or throw any card.',
        '<b>Seven tricks win the hand.</b> Your partner sits across from you, and what either of you takes counts for both.',
        '<b>A kot</b> is a hand won without giving them a trick. When you play for points, it pays more.'
      ]), shot('rung-choose', 'Five cards in hand, and four suits to choose the rung from'))
    + split('<h2>Rules for your table</h2>', list([
        '<b>Single sir:</b> every trick counts at once.',
        '<b>Double sir:</b> tricks pile up in the middle until the same player takes two in a row.',
        '<b>Short or long:</b> play one hand, or play to 5 or 10 points. A hand you called is worth 1, and beating the callers is worth 2.',
        '<b>No rush, or some:</b> 15, 20 or 30 seconds for each card, or no timer.'
      ]), shot('rung-hand', 'The end of a hand of Rung, with the tricks and points'), true, playBtn('Make a Rung room', gameLink('new/rung')))
    + split('<h2>Pick who you play</h2>', list([
        '<b>Friends:</b> make a room and send the link. Short of four? The host can add computer players.',
        '<b>The computer:</b> three levels, with a computer partner on your side.',
        '<b>One phone:</b> pass it around. The cards stay covered until the right player has it. No account needed.',
        '<b>For coins:</b> a friends\' room can play for play coins, and the winning pair shares the pot. Coin rooms are by invitation only.'
      ]) + '<p class="small">Rung isn\'t in Quick play, ranked or tournaments.</p>', shot('cards-one-phone', 'Rung on one phone, with the cards covered until the next player has it'), false, soft('Practise vs computer', gameLink('cpu/rung')))
    + appBand('rung_band')
};

const callBreak = {
  path: '/games/call-break/', title: 'Call break online with friends, free',
  description: 'Play Call break online with friends. Say how many tricks you will take, spades beat everything, and the best total after 1, 3 or 5 hands wins. Free.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Call break', path: '/games/call-break/'}],
  og: {title: 'Call break', sub: 'Call your tricks, then take them. Spades beat everything', shot: 'call-break'},
  ld: [gameLd('Call break', '/games/call-break/', 'Call break online with friends, a trick-taking card game for four.', 'call-break', [4, 4], {genre: 'Card game', alternateName: ['Callbreak', 'Lakdi']})],
  body: () => hero('Call break', 'Everyone for themselves. Look at your 13 cards, say how many tricks you will take, and then go and take them. Spades beat everything.',
      playBtn('Play Call break', gameLink('new/call_break')) + appBtn('call_break_hero'), shot('call-break', 'A hand of Call break, with your turn to beat the jack', '', true), 'Card game · 4 players')
    + split('<h2>How to play</h2>', list([
        '<b>Make your call:</b> everyone gets 13 cards and calls from 1 to 13 tricks.',
        '<b>Follow the suit</b> that was led, and beat the best card if you can. The cards you may play stay bright, so you can\'t go wrong.',
        '<b>Out of that suit?</b> Play a spade that takes the trick, if you have one.'
      ]), shot('call-break-call', 'Thirteen cards in hand, and a call from 1 to 13 to make'))
    + split('<h2>Points you can count</h2>', list([
        '<b>Make your call</b> and you get it in points, with 0.1 for each extra trick. Call 4 and take 5, and that is 4.1.',
        '<b>Miss it</b> and you lose the whole call.',
        '<b>1, 3 or 5 hands:</b> you choose, and the best total at the end wins.'
      ]), shot('call-break-hand', 'The end of a hand of Call break, with everyone\'s call and points'), true, playBtn('Make a Call break room', gameLink('new/call_break')))
    + split('<h2>Pick who you play</h2>', list([
        '<b>Friends:</b> make a room and send the link. Short of four? The host can add computer players.',
        '<b>The computer:</b> three levels, against three computer players.',
        '<b>One phone:</b> pass it around. The cards stay covered until the right player has it. No account needed.',
        '<b>For coins:</b> a friends\' room can play for play coins. Coin rooms are by invitation only.'
      ]) + '<p class="small">Call break isn\'t in Quick play, ranked or tournaments.</p>', shot('pick-call-break', 'Call break in the list of games'), false, soft('Practise vs computer', gameLink('cpu/call_break')))
    + appBand('call_break_band')
};

const bluff = {
  path: '/games/bluff/', title: 'Bluff card game online with friends, free',
  description: 'Play the card game Bluff, also called Cheat, online with 3 to 6 friends. Put cards face down, say what they are and catch the liars. Free, on any phone.',
  crumbs: [{name: 'Games', path: '/games/'}, {name: 'Bluff', path: '/games/bluff/'}],
  og: {title: 'Bluff', sub: 'Say anything, just don\'t get caught. For 3 to 6 players', shot: 'bluff'},
  ld: [gameLd('Bluff', '/games/bluff/', 'The card game Bluff (Cheat) online with friends, for 3 to 6 players.', 'bluff', [3, 6], {genre: 'Card game', alternateName: ['Cheat', 'I Doubt It']})],
  body: () => hero('Bluff', 'You may know it as Cheat. Put your cards face down and say what they are. Lie if you have to. The first with no cards left wins.',
      playBtn('Play Bluff', gameLink('new/bluff')) + appBtn('bluff_hero'), shot('bluff', 'Bluff for five: cards face down, and a button to call the bluff', '', true), 'Card game · 3 to 6 players')
    + split('<h2>How to play</h2>', list([
        '<b>Start a round</b> with 1 to 4 cards face down, and say what they are, such as 2 kings.',
        '<b>The same all round:</b> in a round of kings everyone says kings, whatever they put down. Or pass, and play later.',
        '<b>Call a bluff</b> any time before the next cards go down. If it was a lie, the liar takes the pile. If it was true, you do.',
        '<b>Everyone passes?</b> The pile is put away unseen, and whoever played last starts again.',
        '<b>Win:</b> be the first with no cards, and don\'t get caught on your last ones.'
      ]), shot('bluff-caught', 'It was a bluff: the cards are turned over'), false, playBtn('Make a Bluff room', gameLink('new/bluff')))
    + split('<h2>Pick who you play</h2>', list([
        '<b>Friends:</b> make a room for 3 to 6 and send the link. The host can add computer players.',
        '<b>The computer:</b> 2 to 5 computer players, at three levels.',
        '<b>One phone:</b> pass it around. The cards stay covered until the right player has it. No account needed.',
        '<b>For coins:</b> a friends\' room can play for play coins. Coin rooms are by invitation only.'
      ]) + '<p class="small">Bluff isn\'t in Quick play, ranked or tournaments.</p>', shot('pick-bluff', 'Bluff in the list of games'), true, soft('Practise vs computer', gameLink('cpu/bluff')))
    + appBand('bluff_band')
};

const friends = {
  path: '/play-with-friends/', title: 'Play online with friends: rooms and voice chat',
  description: 'Make a room, share the invite link on WhatsApp and play live on every phone. Public or invite-only rooms, chat, stickers, voice, rematches and replays.',
  crumbs: [{name: 'Play with friends', path: '/play-with-friends/'}],
  og: {title: 'Play with friends', sub: 'One link, everyone in, live on every phone', shot: 'lobby'},
  body: () => hero('Play with friends', 'One link and everyone is in. Each player uses their own phone, and every move shows up for everyone the moment it lands.',
      playBtn('Make a room', gameLink('play')) + soft('Browse open rooms', gameLink('open')), shot('lobby', 'A Ludo room with three players and its invite link', '', true))
    + split('<h2>Rooms your way</h2>', list([
        '<b>Invite link:</b> share it on WhatsApp, copy it, show its QR code, or read out the room code.',
        '<b>Public or invite only:</b> public rooms show under Open rooms, so anyone can join with one tap. A card game for coins is always invite only.',
        '<b>Bots for empty seats:</b> the host can add computer players to a friendly room, and a bot takes the seat of anyone who leaves.',
        '<b>Rematch:</b> when everyone says yes, the next game starts with the same players.',
        '<b>Rejoin:</b> if your phone locks mid-game, you land back in your match.'
      ]), shot('teams', 'Four players choosing teams in a Carrom room'))
    + split('<h2>Talk while you play</h2>', `<p>Every room has text chat, quick emotes and stickers that float up from the sender's avatar. Tap Voice for live voice chat with up to 8 people. Voice goes phone to phone, and Game Night doesn't record it.</p>`,
      shot('chat', 'Chat open during a game of Snakes and ladders'), true)
    + split('<h2>Bring a friend, both win</h2>', `<p>Share your invite code. When a new friend joins and plays, you both get coins, gems and lucky boxes, in three steps.</p>`,
      shot('invite', 'Inviting friends with a code'), false, playBtn('Get your invite link', gameLink('invite')))
    + split('<h2>Friends, history and replays</h2>', list([
        'Add friends by name or friend code. Home shows who\'s online, and your friends list has a button to invite each one.',
        'Watch a friend\'s game live from their profile (they can turn this off).',
        'Your games list shows each result at a glance: win or loss, who you played and the score.',
        'Every finished game opens on a results screen with a podium.',
        'Play any board or dice game back on the real board, full screen, and film it with your phone\'s screen recorder to share.'
      ]), shot('friends', 'Your friends, with a button to invite each one'), true, playBtn('Play with friends', gameLink('play')))
    + split('<h2 id="friendly">Keep it friendly</h2>', list([
        '<b>Mute</b> someone, and you won\'t see their messages or hear them in voice.',
        '<b>Block</b> them, and you can\'t be friends or invite each other either.',
        '<b>Report</b> a player from their profile. The team looks at every report.',
        '<b>Write to support</b> from Settings or the menu, and chat with the team inside the game.',
        'Nobody is told that you muted, blocked or reported them.'
      ]), shot('support', 'A chat with Game Night support inside the game'), false, soft('More ways to reach us', '/contact/'))
    + split('<h2>In the same room, without internet</h2>', `<p>In the Android app, Play nearby finds the phones around you over Wi-Fi, a hotspot or Bluetooth. One of you opens a table and the others tap it and type its code. Or turn on Bump to play and knock two phones together.</p><p class="small">Everyone needs the Android app. Ludo and the card games aren\'t in Play nearby yet, but they play on one shared phone.</p>`,
      shot('ludo-win', 'The podium after a quick game of Ludo'), true, appBtn('friends_nearby', 'gold'))
    + appBand('friends_band')
};

const rewards = {
  path: '/rewards/', title: 'Daily rewards, missions and lucky boxes',
  description: 'Earn coins, gems and looks: a daily reward, a monthly calendar, Lucky dice, missions, lucky boxes, and a shop of dice, boards and frames. No real money.',
  crumbs: [{name: 'Rewards', path: '/rewards/'}],
  og: {title: 'Rewards', sub: 'Daily reward · Monthly calendar · Lucky dice · Lucky boxes'},
  body: () => hero('Rewards every day', 'Play, claim and collect. Everything is earned in the game: coins and gems are play money, and nothing costs real money.',
      playBtn('Claim today\'s reward'), shot('rewards', 'The daily reward, challenges and missions', '', true))
    + sec(feats([
        {i: ICON.gift, t: 'Daily reward', d: 'Claim it once a day. It grows over a 7-day streak, and day 7 is the big one. A streak freeze covers a day you miss.'},
        {i: ICON.cal, t: 'Monthly rewards calendar', d: 'A reward for each day you play this month. Missed days aren\'t lost, and days 7, 14, 21, 28 and the last day are rare days with looks, gems and boxes.'},
        {i: ICON.dice, t: 'Lucky dice', d: 'Free plays every day. Roll three dice, keep the ones you like, roll the rest up to twice more, then cash in.'},
        {i: ICON.star, t: 'Missions and milestones', d: 'New daily challenges, weekly missions, and milestones for games, wins, levels and friends.'},
        {i: '🎁', t: 'Lucky boxes', d: 'Lucky, Golden and Diamond boxes hold coins, gems, re-rolls and looks. "What\'s inside" shows every prize and its chance.'},
        {i: '🛍️', t: 'The shop', d: 'A free gift every few hours, daily deals on looks, and packs and bundles, all paid with coins or gems.'},
        {i: '🎨', t: 'Your looks', d: 'Dice, boards, frames, titles and sounds in your locker, from Ruby dice to the full Royal Onyx, Mughal Garden and Truck Art sets.'},
        {i: '⬆️', t: 'Levels and XP', d: 'Every game earns XP, wins earn more, and new levels unlock looks and gems.'}
      ]))
    + split('<h2>A calendar that waits for you</h2>', `<p>Claim one reward each day you play. Miss a day and nothing is lost: you simply get the next one. A new calendar starts on the 1st of every month.</p>`,
      shot('calendar', 'The December rewards calendar, with 16 days claimed'), false, playBtn('Open the calendar', gameLink('calendar')))
    + split('<h2>Three lucky dice</h2>', `<p>Roll three dice, keep the ones you like and roll the rest again, up to twice. Three sixes pay the most, and you get free plays every day.</p>`,
      shot('lucky', 'Lucky dice, with three dice to roll'), true, playBtn('Roll Lucky dice', gameLink('lucky')))
    + split('<h2>The shop and your stash</h2>', `<p>Spend your coins and gems on looks, boxes and daily deals, and pick up a free gift every few hours.</p><p>Season rewards, tournament prizes, level-ups and finished missions all land in your stash. Claim them one by one, or all at once.</p><p class="small">The exact amounts can change from time to time. The game always shows the current ones.</p>`,
      shot('shop', 'The shop with a free gift and daily deals'), false, playBtn('Open the shop', gameLink('store')))
    + split('<h2>Your locker</h2>', `<p>Everything you own hangs here: boards, dice, frames, titles, stickers and sounds. Try a look on before you buy it, and the players you meet see your new dice and frame right away.</p>`,
      shot('locker', 'The locker, trying on a look'), true, playBtn('Open the locker', gameLink('shop')))
    + split('<h2>Boxes and boosts</h2>', `<p>Your inventory keeps every lucky box, coin boost, streak freeze and dice re-roll until you want it. Look inside a box before you open it: each prize shows its chance.</p>`,
      shot('inventory', 'An inventory with two kinds of lucky box, a coin boost and a streak freeze')) + appBand('rewards_band')
};

const ranked = {
  path: '/ranked/', title: 'Ranked seasons: climb from Bronze to Diamond',
  description: 'Sit at a table, meet a player and win ranked points toward Bronze, Silver, Gold and Diamond tiers, with new standings and tier rewards every month.',
  crumbs: [{name: 'Ranked', path: '/ranked/'}],
  og: {title: 'Ranked seasons', sub: 'Bronze · Silver · Gold · Diamond, every month'},
  body: () => hero('Ranked and seasons', 'Pick a table, meet another player, win ranked points and climb the tiers. Every month starts a new season.',
      playBtn('Play ranked', gameLink('ranked')) + soft('Quick play', gameLink('quick')), shot('tables', 'Picking a table in Quick play', '', true))
    + split('<h2>How ranked works</h2>', list([
        '<b>Quick play</b> pairs you with a player at the same coin table. No one free? Keep looking or play the computer.',
        '<b>Every table is ranked:</b> a win is +25 points, a tie +5 and a loss −15. That goes for all six board and dice games. Rung, Call break and Bluff aren\'t ranked.',
        '<b>Coins are play money:</b> each player puts in the same amount and the winner takes the pot.',
        '<b>Tiers:</b> Bronze, Silver at 300 points, Gold at 700 and Diamond at 1200.',
        'Only your first few ranked games a day against the same player count, so points are earned fairly.'
      ]), shot('season', 'Your tier this season, with the points to the next one'))
    + split('<h2>From a tap to the first roll</h2>', list([
        '<b>Pick a table:</b> each one shows its entry and its prize.',
        '<b>Meet your opponent:</b> you see who sat down across from you.',
        '<b>The pot fills:</b> both entries go in, and the winner takes it. A tie splits it.',
        '<b>Get ready:</b> the game starts when both boards are up, so nobody loses the first turn.'
      ]), shot('match', 'Get ready: two players, the pot and who goes first'), true, playBtn('Find a match', gameLink('quick')))
    + split('<h2>A new season every month</h2>', `<p>A season lasts a month (Pakistan time). When it ends, everyone who played enough ranked games gets the coins and gems of the best tier they reached, and the top 3 get extra gems and a badge. The next season starts you with part of your points, not from zero.</p><p>The leaderboard ranks everyone by games, wins, win rate, best game and more, for all time or the last 7 or 30 days, and can show just your friends.</p>`,
      shot('standings', 'The standings for this month\'s season'), false, playBtn('Climb the tiers', gameLink('ranked'))) + appBand('ranked_band')
};

const tournaments = {
  path: '/tournaments/', title: 'Online Carrom, dice and board game tournaments',
  description: 'Run your own Carrom, dice, Kat or Snakes and ladders tournament: cups up to 32 players, round robins and leagues, live brackets, and a champion at the end.',
  crumbs: [{name: 'Tournaments', path: '/tournaments/'}],
  og: {title: 'Tournaments', sub: 'Knockout cups · Round robins · Leagues', shot: 'champion'},
  body: () => hero('Tournaments', 'Make a cup for your friends, family or office. Invite with one link, draw the bracket and play every match live.',
      playBtn('Create a tournament', gameLink('tournaments')), shot('bracket', 'A knockout cup with the final ready to play', '', true))
    + split('<h2>Three formats</h2>', list([
        '<b>Knockout:</b> up to 32 players, from Round 1 to the Final. Byes are handed out when numbers aren\'t even.',
        '<b>Round robin:</b> everyone plays everyone once, up to 12 players.',
        '<b>League:</b> everyone plays everyone twice, home and away, up to 12 players.',
        'Wins are 3 points and draws 1, and the table sorts itself as results come in.'
      ]), shot('league', 'A Kat league on matchday 4, with its table'))
    + split('<h2>Every match, live</h2>', list([
        '<b>Public or invite only:</b> let anyone join, or keep it to people with the link.',
        'Each match has its own room, and starts when both players press Start.',
        'A tie in Double six dice goes to a super over, so every match has a winner.',
        'Everyone in the tournament can watch any match live and send cheers.',
        'Set a start time, and players with notifications on get a reminder 10 minutes before.',
        '<b>Every week:</b> turn a cup into a weekly one and it opens again by itself.',
        '<b>For play coins:</b> add an entry fee and the pot is shared out as prizes.',
        'Pick from Carrom, Snakes and ladders, Double six dice and Kat. Ludo, Tic tac toe and the card games aren\'t in tournaments yet.',
        'Win the final for the champion moment: the cup, the score and every prize, plus a title on your profile.'
      ]), shot('champion', 'The champion moment, with the cup and prizes'), true, playBtn('Start a tournament', gameLink('tournaments'))) + appBand('tournaments_band')
};

const clubs = {
  path: '/clubs/', title: 'Clubs: team up and challenge other clubs',
  description: 'Start or join a Game Night club of up to 30 players. Earn club points every game, top the monthly club board and challenge other clubs to club matches.',
  crumbs: [{name: 'Clubs', path: '/clubs/'}],
  og: {title: 'Clubs', sub: 'Team up · Earn points · Challenge other clubs'},
  body: () => hero('Clubs', 'Team up with up to 30 players under one name, tag and emblem. Play, earn points for your club and climb the monthly club board.',
      playBtn('Find a club', gameLink('clubs')), shot('club', 'A club with its members and the points each one earned this month', '', true))
    + sec(feats([
        {i: ICON.club, t: 'Your club, your tag', d: 'Pick a name, a 2 to 4 letter tag and an emblem. The tag shows next to members\' names everywhere.'},
        {i: ICON.star, t: 'Club points', d: 'Every game a member plays with others earns points: 3 for a win and 1 for playing.'},
        {i: ICON.trophy, t: 'Monthly club board', d: 'Clubs are ranked by points each month, and the board starts again on the 1st.'},
        {i: '⚔️', t: 'Club matches', d: 'Owners can challenge another club. Up to 6 a side, every player meets every player of the other club.'}
      ]))
    + sec(`<div class="center">${playBtn('Start or join a club', gameLink('clubs'))}</div>`)
};

const fair = {
  path: '/fair-play/', title: 'Fair play: how every roll stays honest',
  description: 'Every online roll is made on the server, turns are checked, and the Fair dice page shows how often each face came up. Coins are play money only.',
  crumbs: [{name: 'Fair play', path: '/fair-play/'}],
  og: {title: 'Fair play', sub: 'Every roll made on the server'},
  body: () => sec(`<h1>Fair play</h1><p class="lead">A game night is only fun when everyone trusts the dice. Here is how Game Night keeps it honest.</p>`, 'pagehead')
    + sec(feats([
        {i: ICON.dice, t: 'Rolls on the server', d: 'In online games your phone only asks to roll. The roll itself is made on the server, so nobody can fake one.'},
        {i: ICON.shield, t: 'Turns are checked', d: 'The server checks whose turn it is and locks the room while it rolls, so nobody can roll out of turn or for someone else.'},
        {i: '📊', t: 'Fair dice check', d: 'In the game, Menu > Fair dice shows how often each face 1 to 6 has come up, for everyone and for you, with a plain verdict.'},
        {i: '🃏', t: 'Hidden cards stay hidden', d: 'In online card games the server shuffles and deals. Your phone gets your own cards and nobody else\'s, so there is nothing to peek at.'},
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
  body: () => sec(`<h1>Questions and answers</h1>${faqBlock(FAQ)}<div class="center">${playBtn('Play now')}</div>`, 'pagehead') + appBand('faq_band')
};

// Legal pages, written from what the game and its servers actually do (see the repo's js/ and supabase/).
// CONTACT is the address players write to for privacy questions and account deletion.
const updated = 'December 25, 2026';
const CONTACT = BRAND.contact;
const contactLink = CONTACT ? `<a href="mailto:${CONTACT}">${CONTACT}</a>` : `${BRAND.by}`;

const privacy = {
  path: '/privacy/', title: 'Privacy policy',
  description: 'What Game Night collects, why, who helps run it, how long it is kept, and how to see or delete your data.',
  crumbs: [{name: 'Privacy', path: '/privacy/'}],
  og: {title: 'Privacy policy', sub: 'What Game Night keeps, and why'},
  body: () => sec(`<article class="prose"><h1>Privacy policy</h1><p class="small">Last updated ${updated}</p>
    <p>Game Night is a free game made and run by ${BRAND.by} ("we"). This policy explains what we collect when you use the game at gamenight.fawadiqbal.dev, the Game Night app for Android and this website, why we collect it, who helps us run the game, and the choices you have. We collect only what the game needs to work.</p>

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
      <li><b>Support tickets:</b> what you write to our support team, the pictures you add, our answers, and the app version and phone model you wrote from. Only you and the people who answer players can see them.</li>
      <li><b>Reports:</b> if you report a player, we keep your report and who it is about so staff can review it.</li>
      <li><b>Blocked players:</b> if you block someone, in versions of the app that have it, we keep who you blocked so the game can keep them away from you.</li>
      <li><b>Settings:</b> such as language, sound and whether friends may watch your games.</li></ul>
    <h3>Collected automatically</h3><ul>
      <li><b>Crash reports:</b> the game in your browser no longer sends any. The Android app does, see <a href="#app">below</a>.</li>
      <li><b>Activity:</b> when you were last online, so friends can see who's around and inactive guest accounts can be cleared.</li>
      <li><b>Your devices:</b> when you open the app signed in, in versions that have it, it sends your phone's maker and model, its Android or iOS version, the app's version, your language and time zone, the screen size, the memory, whether it's a tablet or an emulator, and a random number the app made for this installation. We keep when each device was first and last used. We don't take your phone's name, phone number, serial number, advertising ID or location for this.</li>
      <li><b>Where you're signed in:</b> for each sign-in, the sign-in system keeps the browser or app, the times and the IP address, until that sign-in ends.</li>
      <li><b>Notifications:</b> they're off until you turn them on, and your browser asks you first. The game then loads Firebase Cloud Messaging, a Google service, which registers your browser and gives it a random number. We keep that number with your account, to send your notifications. Their title and text pass through Google and your browser's push service. We delete the number when you sign out, turn notifications off or delete your account. If your device is offline at that moment, we delete it later, when a notification can't be delivered.</li>
      <li><b>Technical data:</b> like every website, the services that deliver the game see your IP address and browser details when you connect.</li></ul>
    <h3 id="browser">Kept in your browser</h3>
    <p>When you play at gamenight.fawadiqbal.dev, your browser keeps these for the game. Other websites can't read them:</p><ul>
      <li><b>Your sign-in</b>, in local storage, so you stay signed in.</li>
      <li><b>A copy of your game data</b>, such as recent games, coins history and notifications, and your settings, in a small database. It lets the game open quickly and work with a weak connection.</li>
      <li><b>The game's own files, pictures and sounds</b>, so they load once.</li>
      <li><b>The notification number</b> described above, if you turned notifications on.</li></ul>
    <p>Signing out removes your sign-in, the copy of your game data and the notification number. Your settings and the game's files stay. Clearing this site's data in your browser removes everything. If you play as a guest, that also means losing the account.</p>
    <h3 id="app">In the Android app</h3>
    <p>The app uses the same account and collects the same things as the game in your browser, listed above. These parts are different:</p><ul>
      <li><b>Crash reports:</b> if the app crashes or hits an error, it can send a report through Firebase Crashlytics, a Google service. A report has the error and where in the app it happened, your phone's model and Android version, the time, a random number for this installation, and your Game Night account number, so we can find and fix the problem. We don't add your name, email or chat messages to it.</li>
      <li><b>Kept on your phone:</b> your sign-in is stored encrypted. Your settings and a copy of your recent games, coins history and notifications are stored too, so the app opens quickly and works with a weak connection. Newer versions also keep the photos of players you've seen, so faces show without a connection. Signing out removes everything except your settings and those photos, and uninstalling the app removes it all. None of it goes into your phone's cloud backup.</li>
      <li><b>Permissions:</b> the app needs the internet, and can see whether you're on Wi-Fi. For playing with phones around you, it also declares Nearby devices (Android 12 and newer) and Location (Android 12 and older, where Android counts finding nearby phones as location). Your phone asks you before the app can use these, only when you open Play nearby or turn on Bump to play, and you can say no and still play online. We never read, store or share where you are.</li>
      <li><b>Play nearby</b>, in versions of the app that have it: phones find each other over Wi-Fi, a hotspot or Bluetooth. While your table is open, phones close by can see your player name and which game it is. The players at the table get your player name and number, your moves and your chat straight from your phone. The game isn't sent to our servers. Without a shared Wi-Fi, this uses Nearby Connections, part of Google Play services on your phone.</li>
      <li><b>Bump to play</b>, in versions of the app that have it: two phones held together find each other over Bluetooth. It's off until you turn it on. Your phone shows others only a random code, which changes every ten minutes. Your player name and account number go straight to a phone that is held close, and to no other. To show that player's photo, the app asks our server for it by account number, as on any other screen. We don't keep a list of who you were close to. If you both choose to play online, the game is an online room like any other. The app reads the motion sensor only to notice the two phones touching, and doesn't keep or send what it reads.</li>
      <li><b>Scanning a friend's QR code</b>, in versions of the app that have it: Google Play services on your phone opens the camera and gives the app only what the code says. The app gets no picture.</li>
      <li><b>Voice chat</b>, in versions of the app that have it: your phone asks for the microphone the first time you join voice, never before. You can say no and still listen and play. The app uses the microphone only while you're in voice, and never records it. In Play nearby, your voice stays on the local network between the phones. See <a href="#voice">Voice chat</a> below for online rooms.</li>
      <li><b>Weekly cups</b>, in versions of the app that have them: if you set one up, we keep your phone's time zone with it, so it starts at the right hour.</li>
      <li><b>Notifications</b>, in versions of the app that have them: they're off until you turn them on, and your phone may ask you first. The app then registers with Firebase Cloud Messaging, a Google service, which gives it a random number for this installation. We keep that number with your account, to send your notifications. Their title and text pass through Google. Signing out or turning them off removes the number from our list and from Firebase. Without a connection, that happens the next time the app opens with one.</li>
      <li><b>Not used:</b> the app doesn't ask for your contacts, and it has no camera permission. If you choose a profile photo or a picture for support, your phone's photo picker gives the app only that one. If a later version needs another permission for a feature, we'll update this policy first, and your phone will ask you before the app can use it.</li>
      <li><b>Downloading the app:</b> the file comes from GitHub, which sees your IP address and browser details, as for any download.</li></ul>
    <p>The app has no advertising and no outside analytics.</p>
    <h3>Visits to this website</h3>
    <p>This website (not the game) counts its own visits, so we can see which pages help and where visitors come from. For each visit we keep: the pages you open, whether you press a Play or download button, roughly how long you stay, the site or link that sent you (such as Google or a shared invite), your country, region and city as worked out from your network, your device type, system, browser and language. Your browser keeps a random visitor number in its local storage so a return visit isn't counted as a new person. We don't use cookies for this, we don't store your IP address, we don't link visits to your game account, and no outside analytics or advertising company is involved. Known bots aren't counted.</p>
    <p>To stop this browser being counted, open the website once with <code>?notrack=1</code> at the end of the address (for example play.fawadiqbal.dev/?notrack=1). Add <code>?notrack=0</code> to turn it back on. Clearing this site's data in your browser also removes the visitor number.</p>
    <p>We don't use advertising or ad tracking, and we don't use cookies to track you. What the game keeps in your browser is listed <a href="#browser">above</a>.</p>

    <h2 id="voice">Voice chat</h2>
    <p>In online rooms, voice goes directly between players' devices when it can, so those devices see each other's network address. When a network blocks that, it passes through a relay server, which forwards it without storing it. We never record voice chat.</p>

    <h2>Why we use it</h2><ul>
      <li>To run the game: sign you in, save your progress, match you with players and show results.</li>
      <li>To keep it fair and safe: check every roll on our servers, review reports, and stop cheating and abuse, such as one person using many accounts on one phone.</li>
      <li>To fix problems, using crash reports and the devices players really have.</li>
      <li>To improve this website, using the visit counts above.</li>
      <li>To send notifications you turned on, such as your turn, a friend's invite or a tournament starting.</li></ul>
    <p>We rely on the agreement between us to provide the game, and on our legitimate interest in keeping it working, fair and safe. For notifications we rely on your consent, which you can withdraw at any time. For counting website visits we rely on our legitimate interest in knowing how the website is used; you can opt out as described above.</p>

    <h2>Who can see it</h2><ul>
      <li><b>Other players</b> see your public profile, your games and results, and messages you send in their rooms.</li>
      <li><b>Shared links:</b> when you share an invite, room, tournament, club, profile or scorecard link, its preview shows your player name, photo and the game, so friends know what they are opening.</li>
      <li><b>Game staff</b> can see account and game data, and the devices and browsers you use, to answer reports, fix problems and enforce the rules.</li>
      <li><b>Service providers</b> who run parts of the game for us, and only for that:
        <ul><li><b>Supabase</b> hosts the database, sign-in, file storage and sends sign-in emails.</li>
        <li><b>Vercel</b> hosts the game in your browser, this website and its link previews, and tells our website which country, region and city a visit comes from. <b>GitHub</b> hosts the Android app's download.</li>
        <li><b>Google</b> provides Google sign-in, if you use it, crash reports from the Android app and notifications for the app and browsers (Firebase), and the connection between nearby Android phones and the QR code scanner (Google Play services).</li>
        <li><b>Your browser's push service</b> (from Google, Apple or Mozilla) passes on the notifications you turned on in a browser.</li>
        <li>A <b>voice relay</b>, such as Cloudflare's, forwards voice when a direct connection isn't possible.</li></ul></li></ul>
    <p>We don't sell or rent your personal data, and we don't share it for advertising. We may share data if the law requires it, or to protect players and the game from harm. Some of these providers process data outside your country, under their own safeguards.</p>

    <h2>How long we keep it</h2><ul>
      <li>Your account and game history: until you delete your account.</li>
      <li>Guest accounts: deleted after 30 days without opening the game.</li>
      <li>Room chat: deleted after about 7 days.</li>
      <li>Support tickets and their pictures: until you delete your account.</li>
      <li>Crash reports: from the Android app, Google starts deleting them after 90 days. Older ones from the game in a browser are deleted after 30 days.</li>
      <li>Website visits: each page view and click is deleted after about 90 days, and visit totals after about 13 months.</li>
      <li>Your devices: deleted 12 months after you last used them, or with your account. We keep at most 10 for each player.</li>
      <li>Reports about players: kept while needed to keep the game safe.</li></ul>

    <h2>Your choices and rights</h2><ul>
      <li>Change your name and photo, turn notifications off, and stop friends watching your games, in the game's Settings.</li>
      <li>Ask for a copy of your data, or ask us to correct it.</li>
      <li>Delete your account, in the game's Settings or by writing to us. See <a href="/delete-account/">Delete your account</a>.</li>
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
    <p>You can stop playing and delete your account at any time; see <a href="/delete-account/">Delete your account</a>. We may close accounts that break these terms.</p>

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
    <h2>In the game</h2>
    <p>You can delete your account yourself, in your browser and in the Android app from version 1.4.0. It happens right away. This works for guest accounts too.</p><ol>
      <li>Open <b>Settings</b> and tap <b>Delete account</b>.</li>
      <li>Read what goes and what stays, then tap <b>Delete my account</b>.</li>
      <li>Tap it again to confirm.</li></ol>
    <p>If you're still playing in a tournament, finish your matches first. If you run a club, a room or a tournament, it passes to another player.</p>
    <h2>By email</h2>
    <p>If you can't open the game or have an older version of the app, ask us.</p><ol>
      <li>Write to ${contactLink} from the email address you sign in with.</li>
      <li>Say "Delete my Game Night account" and include your player name or friend code.</li>
      <li>We'll confirm it's your account, delete it within 30 days, and reply when it's done.</li></ol>
    <p><b>Guest accounts</b> have no email, so you can't ask by email from one. You can delete the account in the game, or leave it: a guest account is deleted on its own after 30 days without opening the game, or you can clear the game from your browser or uninstall the app.</p>
    <h2>What is deleted</h2>
    <p>Your sign-in, email, profile, photo, friends, play money, items, chat messages, support tickets, settings and the list of your devices.</p>
    <h2>What may stay</h2>
    <p>Results of games you played with others stay on their scorecards and leaderboards, without your name. They show "Deleted player" instead. Reports made about you may be kept while needed for safety. Crash reports are deleted on their own: from 90 days for the Android app, and after 30 days for older ones from the game in a browser.</p>
    <p>Deleting an account can't be undone, and its play money and items can't be restored.</p>
  </article>`)
};

const about = {
  path: '/about/', title: 'About Game Night',
  description: 'Game Night is a free set of board, dice and card games you play live with friends on any phone. Made by Fawad Iqbal, with no ads and no real money.',
  crumbs: [{name: 'About us', path: '/about/'}],
  og: {title: 'About Game Night', sub: 'Board, dice and card games with friends, made by ' + BRAND.by},
  ld: [{'@context': 'https://schema.org', '@type': 'AboutPage', name: 'About Game Night', url: abs('/about/')}],
  body: () => sec(`<h1>About Game Night</h1><p class="lead">Game Night brings the board and card games you play at home to every phone, so friends and family can play together wherever they are.</p>`, 'pagehead')
    + sec(`<article class="prose">
    <h2>What it is</h2>
    <p>Game Night is a free set of board, dice and card games: Ludo, Carrom, Snakes and ladders, Double six dice, Kat, Tic tac toe, Rung, Call break and Bluff. One person makes a room, shares the link, and everyone plays live on their own phone, with chat and voice.</p>
    <h2>Who makes it</h2>
    <p>Game Night is made and run by ${BRAND.by}, an independent developer in Pakistan. It is built to be quick to open on any phone, in the browser or as an Android app, and it works in English and Urdu.</p>
    <p><a href="/team/">Meet the team</a> behind it.</p>
    <h2>What we care about</h2></article>`)
    + sec(feats([
        {i: ICON.shield, t: 'Fair rolls', d: 'In online games every roll is made on the server, so nobody can fake one.', href: '/fair-play/', more: 'How fair play works'},
        {i: ICON.gift, t: 'No real money', d: 'Coins and gems are play money. They can\'t be bought or cashed out.'},
        {i: '🚫', t: 'No ads or tracking', d: 'There are no adverts and no ad tracking. The website counts its own visits, without cookies or outside analytics.', href: '/privacy/', more: 'Privacy policy'},
        {i: ICON.friends, t: 'Friendly tables', d: 'Signed-in players can report anyone from their profile, and the team looks at every report.', href: '/terms/', more: 'Community rules'}
      ]))
    + sec(`<div class="center"><p class="lead">Questions or ideas? <a href="/contact/">Contact us</a>.</p>${playBtn('Play Game Night')}</div>`)
};

// The page behind every "Get the app" button. site.js shows the download when there is one (api/app.js),
// and "coming soon" until then. Everything else on the page works today.
const APK = abs('/get/android/');
const qr = await QRCode.toString(APK, {type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: {dark: '#2b1414', light: '#ffffff'}});
const download = {
  path: '/download/', title: 'Get Game Night on your Android phone or iPhone', noBar: true,
  description: 'Put Game Night on your phone. Get the Android app, or add the game to your home screen on Android and iPhone in a few taps. Free.',
  crumbs: [{name: 'Get the app', path: '/download/'}],
  og: {title: 'Get Game Night', sub: 'On your home screen, one tap from your next game', shot: 'home'},
  body: () => `<section class="hero"><div class="wrap heroin"><div class="copy"><h1>Game Night on your phone</h1>
      <p class="lead">One tap from your home screen to your next game, full screen.</p>
      <div class="getbox" data-get="off"><h2>Android app: coming soon</h2><p>We're finishing it now. Until then, add the game to your home screen. It takes a few taps, and it's the full game.</p><div class="ctas"><a class="btn gold" href="#home-screen">${icon.get}<span>Add to home screen</span></a>${soft('Play in the browser', GAME_URL)}</div></div>
      <div class="getbox" data-get="on" hidden><h2>Game Night for Android</h2><p class="getmeta"></p><div class="getrow"><div><a class="btn gold" href="/get/android/" data-apk="download_page">${icon.get}<span>Download the APK</span></a><p class="small">Free. Always the latest version.</p></div><div class="qr"><div>${qr}</div><span>On a computer? Scan with your Android phone.</span></div></div></div>
    </div><div class="shots">${shot('home', 'The Game Night home screen', '', true)}</div></div></section>`
    + `<div data-get="on" hidden>${sec(`<h2 class="center">Install it on Android</h2><ol class="steps">
      <li><b>Download</b><span>Tap Download the APK. Your browser may ask you to confirm, because the file is an app.</span></li>
      <li><b>Open the file</b><span>Tap the download when it finishes, or find it in your Downloads folder.</span></li>
      <li><b>Allow it once</b><span>Android may ask to allow installs from your browser. Turn it on, go back and tap Install.</span></li>
      <li><b>Play</b><span>Open Game Night and sign in with your email to find your progress.</span></li></ol>
      <p class="center small">Only install Game Night from this page. To update, download it again: it installs over the old one and keeps your account.</p>`)}
    ${sec(`<h2 class="center">Only in the Android app</h2>${feats([
      {i: '📡', t: 'Play nearby', d: 'Phones in the same room find each other over Wi-Fi, a hotspot or Bluetooth. No internet needed.'},
      {i: '🤝', t: 'Bump to play', d: 'Hold two phones together and you are at one table.'},
      {i: ICON.phone, t: 'Home screen widgets', d: 'Your daily streak, your friends, your cups and your season, without opening the game.'},
      {i: '🔳', t: 'Scan to join', d: 'Point the app at a friend\'s QR code and take your seat.'}
    ])}`)}</div>`
    + sec(`<div id="home-screen"><h2 class="center">Add the game to your home screen</h2><p class="sub center">No app store and no file to install. It works today on Android and iPhone.</p><div class="two">
      <div class="feat"><h3>Android, in Chrome</h3><ol><li>Open <a href="${esc(GAME_URL)}">gamenight.fawadiqbal.dev</a>.</li><li>Tap the ⋮ menu at the top right.</li><li>Tap <b>Add to home screen</b>, then <b>Install</b>.</li></ol></div>
      <div class="feat"><h3>iPhone, in Safari</h3><ol><li>Open <a href="${esc(GAME_URL)}">gamenight.fawadiqbal.dev</a>.</li><li>Tap the Share button.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol></div></div>
      <div class="center">${playBtn('Open the game')}</div></div>`, 'tint')
};

const contact = {
  path: '/contact/', title: 'Contact Game Night',
  description: 'How to reach the Game Night team: chat with support inside the game, or email us for help, feedback, bug reports and account questions.',
  crumbs: [{name: 'Contact us', path: '/contact/'}],
  og: {title: 'Contact us', sub: 'Help, feedback and account questions'},
  ld: [{'@context': 'https://schema.org', '@type': 'ContactPage', name: 'Contact Game Night', url: abs('/contact/')}],
  body: () => sec(`<article class="prose"><h1>Contact us</h1>
    <p class="lead">The easiest way is inside the game: open <b>Settings</b> and tap <b>Write to support</b>. Or email ${contactLink}. We read every message and reply as soon as we can. <a href="/team/">Meet the team</a> that answers.</p>
    <p class="ctas">${playBtn('Open the game', gameLink('support'))}${CONTACT ? `<a class="btn soft" href="mailto:${CONTACT}?subject=${encodeURIComponent('Game Night')}">Email us</a>` : ''}<a class="btn soft" href="/faq/">Read the FAQ</a></p>
  </article>`)
    + split('<h2>Chat with us in the game</h2>', list([
        '<b>Write:</b> pick what it\'s about and say what happened. Guests can write too.',
        '<b>Show us:</b> with a saved account, add up to 3 pictures to a message.',
        '<b>Follow it:</b> you see when your ticket is sent, being looked at, answered and solved.',
        '<b>Not solved after all?</b> Write again within 7 days and it opens again.'
      ]), shot('support', 'A support chat in the game, with an answer from the team'))
    + sec(`<article class="prose"><h2>What to include</h2>
    <ul class="ticks"><li>Your player name or friend code (in your profile).</li><li>The game and room code, if it's about a game.</li><li>Your phone and browser, and a screenshot, if something went wrong.</li></ul>
    <h2>Quick answers</h2>
    <ul>
      <li><b>A player broke the rules:</b> open their profile in the game and tap Report. The team looks at every report, and the player isn't told who sent it.</li>
      <li><b>Delete your account:</b> see <a href="/delete-account/">Delete your account</a>.</li>
      <li><b>Your data and privacy:</b> see the <a href="/privacy/">Privacy policy</a>.</li>
      <li><b>Lost coins or a game that froze:</b> write to support with the room code and the time it happened.</li>
    </ul>
    <p class="small">Please don't send passwords or sign-in codes. We will never ask for them.</p>
  </article>`)
};

const notFound = {
  path: '/404', title: 'Page not found', noindex: true, out: '404.html',
  description: 'This page doesn\'t exist.',
  body: () => sec(`<div class="center pad"><h1>That page isn't here</h1><p class="lead">The link may be old. The game is one tap away.</p><div class="ctas center">${playBtn('Play now')}<a class="btn soft" href="/">Home</a></div></div>`)
};

export const PAGES = [home, gamesIndex, ludo, carrom, snakes, doubleSix, kat, ticTacToe, rung, callBreak, bluff, friends, rewards, ranked, tournaments, clubs, fair, faq, download, about, contact, privacy, terms, deleteAccount, notFound];
export {GAME_URL};
