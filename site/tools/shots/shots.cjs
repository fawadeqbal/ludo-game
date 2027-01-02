// Every photo on the website, by name. See README.md.
const W=require('./phone.cjs'),L=require('./lib.cjs'),G=require('./room.cjs'),fs=require('fs');const {sql,rpc}=L,U=G.U;
const OUT=process.env.WORK+'/png',SITE=require('path').join(__dirname,'../..');fs.mkdirSync(OUT,{recursive:true});
const OG=['home','ludo','carrom','snakes','double-six-hit','kat','tic-tac-toe','rung','call-break','bluff','lobby','champion'];   // also on the share cards (lib/og.mjs), as JPEG because the card maker can't read WebP
const save=exports.save=n=>{const ff=(...a)=>require('child_process').execFileSync('ffmpeg',['-v','error','-y','-i',`${OUT}/${n}.png`,'-vf',...a]);
 ff('scale=520:-2:flags=lanczos','-c:v','libwebp','-quality','84',`${SITE}/src/assets/img/shots/${n}.webp`);if(OG.includes(n))ff('scale=440:-2:flags=lanczos','-q:v','4',`${SITE}/og-assets/shot-${n}.jpg`)};
const T=(r,s)=>sql(`update game_rooms set turn_deadline=now()+interval '${s} seconds' where id='${r.id}'`);
// A slow machine needs more time for each screen (SLOW=1.8). FRAMES=5 also keeps that many later moments, to choose from.
const SLOW=+process.env.SLOW||1,FRAMES=+process.env.FRAMES||0;
let b;const rig=d=>sql(`delete from private.rig; insert into private.rig(d) select x from unnest(array[${d}]) x`);
let line=Promise.resolve();const roll=(r,f,i,d)=>line=line.catch(()=>0).then(()=>{rig(d);return rpc(U[i],f,{p_room:r.id})});
const S=exports.S={};
const swipe=async(p,x1,y1,x2,y2,n=1)=>{const c=await p.context().newCDPSession(p);const e=(type,x,y)=>c.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});for(;n--;){await e('touchStart',x1,y1);for(let i=1;i<=12;i++){await e('touchMove',x1+(x2-x1)*i/12,y1+(y2-y1)*i/12);await p.waitForTimeout(16)}await p.waitForTimeout(150);await e('touchEnd');await p.waitForTimeout(900)}};
// each scene has its own host, so three can run at once
const shot=async(name,hash,{as=0,wait=1500,boot=2800,act,end,...o}={})=>{const p=await W.page(b,U[as],o);sql('update player_progress set last_seen=now()');await p.go(hash,boot*SLOW);if(act)await act(p);await p.waitForTimeout(wait);if(end)await end(p);await p.screenshot({path:`${OUT}/${name}.png`});save(name);for(let i=1;i<=FRAMES;i++){await p.waitForTimeout(500);await p.screenshot({path:`${OUT}/frame-${name}-${i}.png`})}if(p.errs.length>1)console.log(name,p.errs.slice(0,5));await p.context().close()};
const st=(n,h,o)=>S[n]=()=>shot(n,h,o);
const replica=q=>L.adm('set session_replication_role=replica;'+q);
const ludo=async(name,rules,ids,pos,turn,die,o)=>{const r=await G.room('ludo',o.room||'Ludo after dinner',rules,ids);
 pos.forEach((p,s)=>replica(`update room_players set state=jsonb_set(state,'{pos}','${JSON.stringify(p)}'),score=${p.reduce((a,x)=>a+(x<0?0:x),0)} where room_id='${r.id}' and seat=${s}`));
 replica(`update game_rooms set turn_seat=${turn},state='{"by":${turn}}' where id='${r.id}'`);T(r,60);
 await shot(name,'/room/'+r.code,{as:ids[0],boot:9000,act:async p=>{if(die){await roll(r,'ludo_roll',ids[turn],[die]);}T(r,14)},wait:2600,...o});return r};
S.ludo=()=>ludo('ludo',{},[0,1,2,3],[[56,31,14,-1],[56,22,3,-1],[44,17,-1,-1],[53,29,8,-1]],0,5,{});
S['ludo-teams']=()=>ludo('ludo-teams',{teams:true,pieces:2},[1,0,3,5],[[40,12],[27,-1],[56,20],[33,5]],0,4,{room:'Two against two',mode:'dark'});
S['double-six-hit']=async()=>{const r=await G.room('double_six','Friday dice night',{dice:2,results:5},[4,6]);await roll(r,'dice_roll',4,[5,4]);T(r,60);
 await shot('double-six-hit','/room/'+r.code,{as:4,boot:9000,act:async()=>{await roll(r,'dice_roll',4,[6,6])},wait:1900})};
S.kat=async()=>{const r=await G.room('kat','Kat with chai',{v:9},[5,7]);let k=0;for(const t of [0,4,9,11,18,1,22,13])await rpc(U[k++%2?7:5],'kat_move',{p_room:r.id,p_move:{t}});T(r,60);await shot('kat','/room/'+r.code,{as:5,boot:9000,act:async()=>T(r,24)})};
// Tic tac toe: squares count from 0 at the top left, and X goes first.
const ttt=async(ids,marks,last,o={})=>{const r=await G.room('tic_tac_toe','One more round',{},ids);const mark=(i,c)=>rpc(U[i],'tic_tac_toe_mark',{p_room:r.id,p_cell:c});let k=0;for(const c of marks)await mark(ids[k++%2],c);T(r,60);
 await shot(o.name,'/room/'+r.code,{as:ids[0],boot:9000,act:async()=>last==null?T(r,12):mark(ids[k%2],last),...o})};
S['tic-tac-toe']=()=>ttt([6,1],[4,0,2,6],null,{name:'tic-tac-toe'});
S['tic-tac-toe-win']=()=>ttt([7,2],[4,1,0,8,3,5],6,{name:'tic-tac-toe-win',wait:1200});
// The card games. A card is two characters, such as TH for the ten of hearts. These set what everyone holds and what lies on the table.
const PACK=[...'23456789TJQKA'].flatMap(r=>[...'SHCD'].map(s=>r+s));
// mine: the hand of seat 0. n: how many each seat holds. table: cards that lie there, and under: the pile of Bluff, neither in a hand.
const deal=(r,mine,n,table,{under=[],seen=0,...state}={})=>{const rest=PACK.filter(c=>![...mine,...table,...under].includes(c)),hands={0:mine};n.forEach((k,s)=>{if(s)hands[s]=rest.splice(0,k).sort(()=>Math.random()-.5)});
 const sm=s=>JSON.stringify(s).replace(/'/g,"''");replica(`update private.card_hands set hands='${sm(hands)}',rest='[]',pile='${sm(under)}' where room_id='${r.id}'; update game_rooms set state=state||'${sm({n,...state,...(seen?{seen:rest.splice(0,seen)}:{})})}'${state.turn==null?'':`,turn_seat=${state.turn}`} where id='${r.id}'; update game_rooms set state=state-'turn'-'wait' where id='${r.id}'`);T(r,120)};
const score=(r,s)=>s.forEach((x,i)=>replica(`update room_players set score=${x} where room_id='${r.id}' and seat=${i}`));
const act=(r,i,a)=>rpc(U[i],'card_act',{p_room:r.id,p_act:a});
const cards=(name,game,room,rules,ids,set,o={})=>S[name]=async()=>{const r=await G.room(game,room,rules,ids);await set(r,ids);await shot(name,'/room/'+r.code,{as:ids[0],boot:9000,act:async p=>o.then?o.then(r,ids,p):T(r,17),wait:o.wait||1500,...o.more})};
const won=(r,t)=>t.forEach((x,i)=>replica(`update room_players set state=jsonb_set(state,'{t}','${x}') where room_id='${r.id}' and seat=${i}`));
cards('rung','rung','Rung after dinner',{sir:1,to:5},[4,1,2,3],r=>{deal(r,['KH','9H','4H','AS','JS','7S','QC','TC','3C'],[9,8,8,8],['QD','5D','AD'],{hand:3,caller:0,rung:'H',lead:1,trick:['QD','5D','AD'],won:[3,1],pts:[2,1],turn:0,seen:16});score(r,[2,1,2,1]);won(r,[2,1,1,0])});
cards('rung-choose','rung','Rung after dinner',{sir:1,to:5},[5,6,7,2],r=>{const mine=['AH','QH','9H','KS','4D'],rest=PACK.filter(c=>!mine.includes(c));const hands={0:mine,1:rest.splice(0,5),2:rest.splice(0,5),3:rest.splice(0,5)};replica(`update private.card_hands set hands='${JSON.stringify(hands)}',rest='${JSON.stringify(rest)}' where room_id='${r.id}'`);T(r,120)});
cards('rung-hand','rung','Cousins night',{sir:1,to:5},[6,3,0,1],r=>{deal(r,['AS','8H','5C','3D'],[4,3,3,3],['6S','JS','KS'],{hand:2,caller:0,rung:'H',lead:1,trick:['6S','JS','KS'],won:[6,3],pts:[1,0],turn:0,seen:36});score(r,[1,0,1,0]);won(r,[4,1,2,2])},{then:(r,ids)=>act(r,ids[0],{t:'play',c:'AS'}),wait:2600});
cards('call-break','call_break','Call break and chai',{hands:5},[2,0,6,7],r=>{deal(r,['AS','TS','6S','KH','QH','4H','9C','JD'],[8,7,7,7],['9H','5H','JH'],{hand:3,first:0,bids:[4,3,2,3],lead:1,trick:['9H','5H','JH'],won:[2,1,1,1],turn:0,seen:20});score(r,[72,41,-10,30])});
cards('call-break-call','call_break','Call break and chai',{hands:5},[3,4,5,6],r=>deal(r,['AS','QS','9S','5S','AH','7H','2H','KC','TC','6C','QD','8D','3D'],[13,13,13,13],[],{}));
cards('call-break-hand','call_break','Sunday cards',{hands:3},[7,1,2,4],r=>{deal(r,['KD'],[1,0,0,0],['6D','9D','QD'],{hand:1,first:0,bids:[3,3,2,4],lead:1,trick:['6D','9D','QD'],won:[3,3,2,4],turn:0,seen:48})},{then:(r,ids)=>act(r,ids[0],{t:'play',c:'KD'}),wait:3800});
const lie=(name,room,ids,n,then,wait)=>cards(name,'bluff',room,{},ids,r=>{deal(r,['AC','QS','JD','9S','8H','6C','4S','4H','2D'].slice(0,n[0]),n,['9D','KD','4C'],{under:['KS','KH'],rank:'K',by:0,last:2,pile:2,pass:0,turn:1});
 replica(`update private.card_hands set hands=jsonb_set(hands,'{1}',(hands->'1')||'["9D","KD","4C"]') where room_id='${r.id}'; update game_rooms set state=jsonb_set(state,'{n,1}','${n[1]+3}') where id='${r.id}'`);score(r,n.map((x,i)=>i===1?x+3:x))},{then:async(r,a,p)=>{await act(r,a[1],{t:'play',cards:['9D','KD','4C'],r:'K'});if(then)await then(r,a,p);else T(r,17)},wait});
lie('bluff','Liars welcome',[1,5,2,3,4],[9,8,9,9,8],null,2400);
lie('bluff-caught','Liars welcome',[0,6,7],[9,14,15],async(r,a,p)=>{await p.waitForTimeout(3500*SLOW);await act(r,a[0],{t:'call'})},+process.env.W||1100);
// One phone for everyone: the cards stay covered until the right player has it.
st('cards-one-phone','/offline/rung',{as:4,boot:5000,act:async p=>{await p.touchscreen.tap(195,800);await p.waitForTimeout(6000*SLOW)}});
const online=ids=>Promise.all(ids.map(i=>new Promise(ok=>{const w=new WebSocket('ws://localhost:54321/realtime/v1/websocket?vsn=1.0.0');const id=U[i].id,t='realtime:online';
 w.onopen=()=>w.send(JSON.stringify({topic:t,event:'phx_join',ref:'1',join_ref:'1',payload:{access_token:U[i].s.access_token,config:{broadcast:{},presence:{key:id,enabled:true},postgres_changes:[]}}}));
 w.onmessage=m=>{const d=JSON.parse(m.data);if(d.ref==='1'){w.send(JSON.stringify({topic:t,event:'presence',ref:'2',join_ref:'1',payload:{type:'presence',event:'track',payload:{at:Date.now(),s:i>5?'play':'menu',...(i>5?{g:'ludo'}:{})}}}));setTimeout(()=>ok(w),300)}}})));
const look=(i,k)=>sql(`update player_progress set dice='${k}',theme='${k}',owned=array(select distinct unnest(owned||array['dice:${k}','theme:${k}'])) where user_id='${U[i].id}'`);
S['ludo-mughal']=async()=>{look(3,'mughal');await ludo('ludo-mughal',{},[3,1],[[56,38,21,-1],[49,30,9,-1]],0,3,{})};
S['snakes-truck']=async()=>{look(7,'truck');const r=await snk('Family race',{level:'medium'},[7,1,4],[63,41,29]);await shot('snakes-truck','/room/'+r.code,{as:7,boot:13000,act:async()=>T(r,13)})};
const snk=async(name,rules,ids,pos)=>{const r=await G.room('snakes',name,rules,ids);pos.forEach((p,s)=>replica(`update room_players set score=${p},state='${JSON.stringify({pos:p,results:[{d:3,to:p,via:null,auto:false,from:p-3,land:p,over:false}]})}' where room_id='${r.id}' and seat=${s}`));T(r,60);return r};
S.snakes=async()=>{const r=await snk('Family race',{level:'hard'},[2,1,4],[46,71,28]);await shot('snakes','/room/'+r.code,{as:2,boot:9000,act:async()=>T(r,13)})};
S['snakes-ladder']=async()=>{const r=await snk('Snakes after school',{level:'easy'},[6,3,5],[5,22,14]);await shot('snakes-ladder','/room/'+r.code,{as:6,boot:9000,mode:'dark',act:async()=>roll(r,'snakes_roll',6,[3]),wait:+process.env.W||2600})};
S['snake-bite']=async()=>{const r=await snk('Sunday race',{level:'hard'},[6,4],[14,33]);await shot('snake-bite','/room/'+r.code,{as:6,boot:9000,act:async()=>roll(r,'snakes_roll',6,[3]),wait:+process.env.W||2600})};
S.chase=async()=>{const r=await G.room('double_six','Friday dice night',{dice:2,results:3},[6,4]);for(const d of [[5,3],[6,4],[4,3]])await roll(r,'dice_roll',6,d);T(r,60);
 await shot('chase','/room/'+r.code,{as:4,boot:9000,act:async()=>roll(r,'dice_roll',4,[6,5]),wait:3800})};
S.results=async()=>{const r=await G.room('double_six','Friday dice night',{dice:2,results:1},[0,4,5]);for(const[i,d]of[[0,[6,6]],[0,[6,3]],[4,[5,4]]])await roll(r,'dice_roll',i,d);T(r,60);await shot('results','/room/'+r.code,{as:0,boot:9000,act:async()=>{await roll(r,'dice_roll',5,[6,5]);},wait:100,end:async p=>{await p.waitForTimeout(8500);await p.touchscreen.tap(195,575);await p.waitForTimeout(2500)}})};
S['ludo-win']=async()=>{const r=await ludo('ludo-win',{pieces:2},[7,2,6],[[56,52],[56,31],[40,-1]],0,0,{as:7,boot:9000,act:async p=>{const r2=sql(`select id from game_rooms where host_id='${U[7].id}' order by created_at desc limit 1`);await roll({id:r2},'ludo_roll',7,[4]);await p.waitForTimeout(1500);},wait:9500})};
const cm=async(name,rules,ids,pos,o={})=>{const r=await G.room('carrom',name,rules,ids);if(pos)replica(`update game_rooms set state=state||'${JSON.stringify({pos,b:pos.map(p=>p[0]),br:1})}' where id='${r.id}'`);T(r,60);return r};
const P=[[0,512,430],[2,310,250],[3,742,318],[5,455,560],[6,640,640],[9,205,515],[11,560,236],[12,808,560],[13,398,402],[15,690,170],[16,610,480],[18,300,690]];
S.carrom=async()=>{const r=await cm('Carrom evening',{players:2},[1,5],P);await shot('carrom','/room/'+r.code,{as:1,boot:9000,act:async p=>{T(r,19);await p.mouse.move(210,470);await p.mouse.down();await p.mouse.move(215,440,{steps:4});await p.mouse.move(236,400,{steps:8});await p.mouse.up();await p.waitForTimeout(400)}})};
S['carrom-break']=async()=>{look(3,'mughal');const r=await cm('Best of the evening',{players:2},[3,2]);await shot('carrom-break','/room/'+r.code,{as:3,boot:9000,act:async()=>T(r,19)})};
S['carrom-onyx']=async()=>{look(2,'onyx');const r=await cm('Best of the evening',{players:2},[2,3],P.map(([i,x,y])=>[i,1000-y,x]));await shot('carrom-onyx','/room/'+r.code,{as:2,boot:9000,act:async()=>T(r,19)})};
S.teams=async()=>{const r=await G.room('carrom','Doubles night',{players:4},[4,1,3,0],{start:false});await shot('teams','/room/'+r.code,{as:4,act:async p=>{await p.touchscreen.tap(195,500).catch(()=>0);await p.mouse.move(195,500);await p.mouse.wheel(0,430)}})};
S.chat=async()=>{const r=await snk('Family race',{level:'medium'},[5,1,2],[2,6,0]);const say=(i,b,k='text')=>rpc(U[i],'room_say',{p_room:r.id,p_kind:k,p_body:b});await say(1,'A six! Rolling again 😎');await say(2,'Save some ladders for me');await say(5,'Loser makes the chai ☕');await say(2,'Deal!');
 await shot('chat','/room/'+r.code,{as:5,boot:9000,act:async p=>{T(r,60);await p.touchscreen.tap(39,195)},wait:1800})};
S.lobby=async()=>{const r=await G.room('ludo','Friday game night',{},[5,1,2],{start:false});await shot('lobby','/room/'+r.code,{as:5,boot:9000})};

const A=U[0];
const home=(n,mode)=>S[n]=async()=>{for(const[i,g]of[[4,'ludo'],[5,'carrom']]){const r=await G.room(g,'Come and play',{},[i],{start:false});await rpc(U[i],'room_set_public',{p_room:r.id,p_public:true})}
 const w=await online([1,2,3,4,5,6,7]);await shot(n,'/',{mode,boot:7500});w.forEach(x=>x.close())};home('home','light');home('home-dark','dark');

st('pick-game','/play',{act:p=>swipe(p,330,400,60,400,4)});st('pick-tic-tac-toe','/play',{as:2,act:p=>swipe(p,330,400,60,400,5)});['rung','call-break','bluff'].forEach((n,i)=>st('pick-'+n,'/play',{as:3+i,act:p=>swipe(p,330,400,60,400,6+i)}));
st('tables','/',{boot:9000,act:async p=>{await p.evaluate(()=>location.hash='/quick/carrom');await p.waitForTimeout(3500)}});st('tables-kat','/',{boot:9000,as:1,act:async p=>{await p.evaluate(()=>location.hash='/quick/kat');await p.waitForTimeout(3500)}});st('tables-ludo','/',{boot:9000,as:3,act:async p=>{await p.evaluate(()=>location.hash='/quick/ludo');await p.waitForTimeout(3500)}});st('tables-tic-tac-toe','/',{boot:9000,as:5,act:async p=>{await p.evaluate(()=>location.hash='/quick/tic_tac_toe');await p.waitForTimeout(3500)}});
st('bracket','/t/CUP247',{act:async p=>{await swipe(p,195,700,195,400);await swipe(p,110,600,340,600,2)}});S.champion=async()=>{sql(`delete from stash where source like '%WINNER'; insert into stash(user_id,source,coins,gems) values('${A.id}','champion:WINNER',0,25),('${A.id}','prize:WINNER',280,0)`);await shot('champion','/t/WINNER',{boot:1500,wait:1200});sql(`delete from stash where source like '%WINNER'`)};st('league','/t/LEAGUE');st('standings','/season');st('season','/ranked');st('history','/',{boot:8000,act:async p=>{await p.evaluate(()=>location.hash='/history');await p.waitForTimeout(3000)}});st('friends','/friends');st('shop','/store');st('rewards','/activities');st('invite','/invite');
st('leaderboard','/leaderboard/double_six');st('lucky','/lucky');st('calendar','/calendar');st('club','/clubs');st('inventory','/inventory');
// Newer screens: the menu, a support ticket, the wardrobe, and the steps of a Quick play match.
S.menu=async()=>{const w=await online([1,2,3,4,5,6,7]);await shot('menu','/',{boot:7000,act:p=>p.touchscreen.tap(361,33),wait:1800});w.forEach(x=>x.close())};
S.support=async()=>{sql(`delete from support_tickets where user_id='${A.id}'`);
 const id=await rpc(A,'support_open',{p_topic:'coins',p_subject:'Where do my cup prizes go?',p_body:'I won our family cup last night. Where do I find the prize?'});
 replica(`insert into support_messages(ticket_id,author_id,side,body,created_at) values(${id},null,'staff','Well played, champion! Your prize is waiting in your Stash. Open the menu, tap Stash and claim it.',now()-interval '6 minutes'),(${id},'${A.id}','player','Found it, thank you! Can we play a cup with 16 players next time?',now()-interval '4 minutes'),(${id},null,'staff','Yes. A knockout cup takes up to 32. Pick the size when you make it.',now()-interval '3 minutes');
 update support_messages set created_at=now()-interval '9 minutes' where id=(select min(id) from support_messages where ticket_id=${id});
 update support_tickets set status='waiting',last_side='staff',last_at=now()-interval '3 minutes',created_at=now()-interval '9 minutes',needs_reply_since=null where id=${id}`);
 await shot('support','/support/'+id,{boot:5000})};
st('locker','/shop',{boot:5000});
S.match=async()=>{const t=25000,hold=await rpc(U[1],'quick_match',{p_game:'ludo',p_stake:t});const room=sql(`select id from game_rooms where code='${hold}'`);
 const p=await W.page(b,U[2]);await p.go('/',7000);await p.evaluate(()=>location.hash='/quick/ludo');await p.waitForTimeout(4000);await rpc(U[1],'quick_alive',{p_room:room});
 await p.screenshot({path:`${OUT}/match-0.png`});await p.touchscreen.tap(195,747);
 for(let i=1;i<=18;i++){await p.waitForTimeout(350);if(i===2)await rpc(U[1],'room_loaded',{p_room:room}).catch(e=>console.log('loaded',String(e).slice(0,200)));await p.screenshot({path:`${OUT}/match-${i}.png`})}
 if(p.errs.length)console.log('match',p.errs.slice(0,5));await p.context().close()};
exports.run=async names=>{b=await W.open();const q=(names.length?names:Object.keys(S)).slice(),last=q.includes('champion')&&q.splice(q.indexOf('champion'),1),steps=q.includes('match')&&q.splice(q.indexOf('match'),1);await Promise.all(Array.from({length:+process.env.AT_ONCE||2}).map(async()=>{let n;while(n=q.shift())try{await S[n]()}catch(e){console.log('BAD',n,String(e).slice(0,300))}}));if(last)await S.champion();if(steps)await S.match();await b.close()};
exports.shot=shot;exports.st=st;exports.roll=roll;exports.T=T;exports.replica=replica;exports.ludo=ludo;
if(require.main===module)exports.run(process.argv.slice(2));
