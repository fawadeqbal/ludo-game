// Share-preview pictures (1200 x 630 PNG), drawn with satori and resvg.
// Used at build time for the site's pages and by api/og.js for shared game links.
import {readFile} from 'node:fs/promises';
import satori from 'satori';
import {Resvg} from '@resvg/resvg-js';
import {BRAND} from './config.mjs';
import {FIRST, getTheme, tokens} from './theme.mjs';

const here = p => new URL(p, import.meta.url);
let FONTS, MARK;
async function assets() {
  if (!FONTS) {
    const [lilita, n7, n8, ar] = await Promise.all(['../og-assets/lilita-one-latin-400-normal.woff', '../og-assets/nunito-latin-700-normal.woff',
      '../og-assets/nunito-latin-800-normal.woff', '../og-assets/noto-naskh-arabic-arabic-700-normal.woff'].map(f => readFile(here(f))));
    FONTS = [
      {name: 'Lilita', data: lilita, weight: 400, style: 'normal'},
      {name: 'Nunito', data: n7, weight: 700, style: 'normal'},
      {name: 'Nunito', data: n8, weight: 800, style: 'normal'},
      {name: 'Naskh', data: ar, weight: 700, style: 'normal'}
    ];
    // The logo without its red tile: it is the same on every theme's background.
    MARK = 'data:image/svg+xml;base64,' + (await readFile(here('../og-assets/mark.svg'))).toString('base64');
  }
  return {fonts: FONTS, mark: MARK};
}

// Tiny element helper so no JSX build is needed.
const h = (style, ...children) => ({type: 'div', props: {style: {display: 'flex', ...style}, children: children.flat().filter(c => c !== null && c !== undefined && c !== false)}});
const img = (src, style) => ({type: 'img', props: {src, style}});

// The card shows the top of the photo, so move a board up to see all of it.
const LIFT = {ludo: -110, carrom: -130, kat: -130, snakes: -130, 'double-six-hit': -110, 'tic-tac-toe': -130, rung: -130, 'call-break': -130, bluff: -130, champion: -70};

/**
 * card: {kicker, title, sub, chips: [], avatar (url or null), initial, rows: [[left, right]]}
 */
export async function renderCard(card) {
  const {fonts, mark} = await assets(), board = tokens((await getTheme().catch(() => FIRST)).board);
  const title = String(card.title || BRAND.name).slice(0, 60);
  const size = title.length > 34 ? 64 : title.length > 22 ? 78 : 92;
  const left = h({flexDirection: 'column', width: 760, justifyContent: 'center', paddingRight: 30},
    card.kicker ? h({fontFamily: 'Nunito', fontWeight: 800, fontSize: 30, color: BRAND.gold, marginBottom: 14}, card.kicker) : null,
    h({fontFamily: 'Lilita, Naskh', fontSize: size, lineHeight: 1.05, color: '#fff'}, title),
    card.sub ? h({fontFamily: 'Nunito, Naskh', fontWeight: 700, fontSize: 32, color: '#ffe9c9', marginTop: 18, lineHeight: 1.3}, String(card.sub).slice(0, 110)) : null,
    card.chips && card.chips.length ? h({flexWrap: 'wrap', marginTop: 26},
      card.chips.slice(0, 4).map(c => h({fontFamily: 'Nunito, Naskh', fontWeight: 800, fontSize: 24, color: '#4a1d00', background: BRAND.gold, borderRadius: 999, padding: '8px 20px', marginRight: 12, marginBottom: 10}, String(c)))) : null,
    card.rows && card.rows.length ? h({flexDirection: 'column', marginTop: 18, width: 560},
      card.rows.slice(0, 4).map(([a, b], i) => h({justifyContent: 'space-between', fontFamily: 'Nunito, Naskh', fontWeight: 800, fontSize: 28, color: i === 0 ? BRAND.gold : '#fff', padding: '6px 0', borderBottom: '2px solid rgba(255,255,255,.15)'}, h({}, String(a)), h({}, String(b))))) : null
  );
  const right = h({width: 300, alignItems: 'center', justifyContent: 'center', flexDirection: 'column'},
    card.shot ? h({width: 300, height: 520, borderRadius: 34, overflow: 'hidden', border: '9px solid #1b0a0d', marginTop: 20}, img('data:image/jpeg;base64,' + (await readFile(here(`../og-assets/shot-${card.shot}.jpg`))).toString('base64'), {width: 300, height: 649, marginTop: LIFT[card.shot] || 0}))
      : card.avatar ? img(card.avatar, {width: 220, height: 220, borderRadius: 999, border: `8px solid ${BRAND.gold}`, objectFit: 'cover'})
      : card.initial ? h({width: 220, height: 220, borderRadius: 999, background: BRAND.gold, color: '#4a1d00', alignItems: 'center', justifyContent: 'center', fontFamily: 'Lilita, Naskh', fontSize: 120}, card.initial)
      : img(mark, {width: 290, height: 290})
  );
  const tree = h({width: 1200, height: 630, flexDirection: 'column', background: `linear-gradient(150deg, ${board.red2} 0%, ${board.red} 45%, ${board.deep} 100%)`, padding: '54px 64px'},
    h({width: 1072, height: 452}, left, right),
    h({alignItems: 'center', width: 1072, height: 60, marginTop: 10},
      img(mark, {width: 58, height: 58}),
      h({fontFamily: 'Lilita', fontSize: 34, color: '#fff', marginLeft: 14}, BRAND.name),
      h({fontFamily: 'Nunito', fontWeight: 700, fontSize: 24, color: '#ffe9c9', marginLeft: 'auto'}, card.footer || 'Free to play in your browser'))
  );
  const svg = await satori(tree, {width: 1200, height: 630, fonts});
  return new Resvg(svg, {fitTo: {mode: 'width', value: 1200}}).render().asPng();
}
