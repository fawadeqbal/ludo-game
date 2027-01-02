// Photos of the website itself, to compare before and after: node pages.cjs <built site> <out folder>
// THEMES="midnight/dark ocean/light" also takes the first pages in those themes.
const {chromium}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path');
const [,,DIST,OUT]=process.argv;fs.mkdirSync(OUT,{recursive:true});
const TYPE={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff'};
const PAGES=(process.env.PAGES||'/ /games/ /games/ludo/ /games/carrom/ /games/snakes-and-ladders/ /games/double-six/ /games/kat/ /games/tic-tac-toe/ /games/rung/ /games/call-break/ /games/bluff/ /play-with-friends/ /rewards/ /ranked/ /tournaments/ /clubs/ /fair-play/ /faq/ /contact/').split(' ');
let css='';const s=http.createServer((q,r)=>{if(q.url.startsWith('/theme.css')){r.writeHead(200,{'content-type':'text/css'});return r.end(css)}let f=path.join(DIST,path.normalize(decodeURIComponent(new URL(q.url,'http://x').pathname)));if(f.endsWith('/'))f+='index.html';
 if(!f.startsWith(path.resolve(DIST))||!fs.existsSync(f)||fs.statSync(f).isDirectory()){if(!q.url.startsWith('/api'))console.log('404',q.url);r.writeHead(404);return r.end()}
 r.writeHead(200,{'content-type':TYPE[path.extname(f)]||'application/octet-stream'});r.end(fs.readFileSync(f))});
s.listen(8090,async()=>{const b=await chromium.launch();let bad=0;const T=await import('../../lib/theme.mjs').catch(()=>null);
 for(const look of ['',...(process.env.THEMES||'').split(' ').filter(Boolean)]){const [board,mode]=look.split('/');css=look?T.themeCss({board,mode}):'';const end=look?'~'+board+'-'+mode:'';
 for(const [name,width,height,dpr,mobile] of [['phone',390,844,1.5,true],['desktop',1280,800,1,false],['tablet',820,1180,1,true]]){
  const x=await b.newContext({viewport:{width,height},deviceScaleFactor:dpr,isMobile:mobile,hasTouch:mobile,locale:'en-GB'});
  for(const u of look?(process.env.THEMED||'/ /games/ludo/ /contact/').split(' '):PAGES){const p=await x.newPage();p.on('pageerror',e=>{bad++;console.log('ERROR',name,u,String(e).slice(0,200))});
   await p.goto('http://localhost:8090'+u);await p.evaluate(async()=>{document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager');await Promise.all([...document.images].map(i=>i.decode().catch(()=>0)));for(let y=0;y<document.body.scrollHeight;y+=500){scrollTo(0,y);await new Promise(r=>setTimeout(r,60))}scrollTo(0,0)});await p.waitForTimeout(500);
   const wide=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);if(wide>0){bad++;console.log('SIDEWAYS',name,u,wide)}
   const missing=await p.evaluate(()=>[...document.images].filter(i=>!i.hidden&&!i.naturalWidth).map(i=>i.src));if(missing.length){bad++;console.log('MISSING',name,u,missing)}
   if(name!=='tablet')await p.screenshot({path:`${OUT}/${name}${u.replace(/\//g,'_').replace(/_$/,'')||'_home'}${end}.jpg`,type:'jpeg',quality:72,fullPage:true});await p.close()}
  await x.close()}}
 // The phone's menu on a small phone, from its top to its last link.
 {const x=await b.newContext({viewport:{width:375,height:600},deviceScaleFactor:1.5,isMobile:true,hasTouch:true}),p=await x.newPage();await p.goto('http://localhost:8090/games/');await p.click('.mnav summary');await p.screenshot({path:`${OUT}/menu-top.jpg`,type:'jpeg',quality:80});
  await p.evaluate(()=>{const n=document.querySelector('.mnav nav');n.scrollTop=n.scrollHeight});await p.screenshot({path:`${OUT}/menu-end.jpg`,type:'jpeg',quality:80});
  const cut=await p.evaluate(()=>{const a=[...document.querySelectorAll('.mnav nav a')].pop().getBoundingClientRect();return a.bottom>innerHeight});if(cut){bad++;console.log('CUT OFF','the last link of the menu')}await x.close()}
 await b.close();s.close();console.log(bad?bad+' problems':'every page is fine')});
