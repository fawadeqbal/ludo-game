// In-browser stand-in for Supabase used only for UI tests. Mirrors the SQL functions' rules.
(function(){
const K='mockdb';
const load=()=>{const db=JSON.parse(localStorage.getItem(K)||'{"users":[],"rooms":[],"players":[],"events":[],"seq":1}');db.tours=db.tours||[];db.tplayers=db.tplayers||[];db.tmatches=db.tmatches||[];db.friendships=db.friendships||[];db.invites=db.invites||[];db.codes=db.codes||{};return db};
const save=(db,changes)=>{localStorage.setItem(K,JSON.stringify(db));localStorage.setItem('mockchg',JSON.stringify({changes,n:Math.random()}));fire(changes)};
const chans=[];
function fire(changes){for(const c of changes){for(const ch of chans){for(const l of ch.ls){if(l.type!=='postgres_changes')continue;const f=l.filter;if(f.table!==c.table)continue;if(f.event!=='*'&&f.event!==c.event)continue;if(f.filter){const [col,v]=f.filter.split('=eq.');if(String(c.row[col])!==v)continue}setTimeout(()=>l.cb({new:c.row,eventType:c.event}),30)}}}}
const pres=name=>{const m=(JSON.parse(localStorage.getItem('mockpres')||'{}'))[name]||{},o={};for(const k in m)if(Date.now()-m[k].at<120000)o[k]=[m[k]];return o};
const presSet=(name,id,meta)=>{const m=JSON.parse(localStorage.getItem('mockpres')||'{}');m[name]=m[name]||{};if(meta)m[name][id]={...meta,at:Date.now()};else delete m[name][id];localStorage.setItem('mockpres',JSON.stringify(m));presSync()};
const presSync=()=>{for(const ch of chans)for(const l of ch.ls)if(l.type==='presence')setTimeout(()=>l.cb({}),10)};
window.addEventListener('storage',e=>{if(e.key==='mockpres')presSync();});
window.addEventListener('storage',e=>{if(e.key==='mockchg'&&e.newValue)fire(JSON.parse(e.newValue).changes);if(e.key==='mockbc'&&e.newValue){const m=JSON.parse(e.newValue);for(const ch of chans)if(ch.name===m.name)for(const l of ch.ls)if(l.type==='broadcast'&&l.filter.event===m.event)l.cb({payload:m.payload})}});
const uid=()=>{const s=sessionStorage.getItem('mockuser');return s?JSON.parse(s):null};
const uuid=()=>crypto.randomUUID();
const err=m=>({data:null,error:{message:m}});
window.__force=window.__force||[];
const die=()=>window.__force.length?window.__force.shift():1+Math.floor(Math.random()*6);
function member(db,room,u){return db.players.some(p=>p.room_id===room&&p.user_id===u)}
function tmember(db,t,u){return db.tplayers.some(p=>p.tournament_id===t&&p.user_id===u)}
// Same as 0025: friends of a player may watch a friendly or quick game while it's played or just finished.
function fwatch(db,r,u){if(!r||r.match_id||!['playing','finished'].includes(r.status)||r.kind==='ranked'||member(db,r.id,u))return false;return db.players.some(p=>p.room_id===r.id&&!(db.nowatch||[]).includes(p.user_id)&&db.friendships.some(f=>f.status==='accepted'&&((f.requester_id===u&&f.addressee_id===p.user_id)||(f.addressee_id===u&&f.requester_id===p.user_id))))}
function watcher(db,room,u){const r=db.rooms.find(x=>x.id===room);if(fwatch(db,r,u))return true;if(!r||!r.match_id)return false;const m=db.tmatches.find(x=>x.id===r.match_id);return !!m&&tmember(db,m.tournament_id,u)}
const now=()=>new Date().toISOString();
const newCode=db=>{let c;do{c=Array.from({length:6},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random()*32)]).join('')}while(db.rooms.some(r=>r.code===c)||db.tours.some(t=>t.code===c));return c};
const stage=(rs,r)=>({0:'Final',1:'Semi-final',2:'Quarter-final'})[rs-r]||'Round '+r;
function tch(ch,table,row,event='UPDATE'){ch.push({table,event,row})}
// Same as the 0007 triggers: invites go away once you join, or when the tournament starts or the room closes.
function cleanInvites(db,ch){db.invites=db.invites.filter(i=>{let keep;if(i.kind==='tournament'){const t=db.tours.find(x=>x.code===i.code);keep=!!t&&t.status==='registration'&&!tmember(db,t.id,i.to_id)}else{const r=db.rooms.find(x=>x.code===i.code);keep=!!r&&!member(db,r.id,i.to_id)}if(!keep)tch(ch,'game_invites',i,'DELETE');return keep})}
function advanceWinner(db,m,ch){const t=db.tours.find(x=>x.id===m.tournament_id);const loser=m.winner_id===m.p1_id?m.p2_id:m.p1_id;
 if(loser){const p=db.tplayers.find(x=>x.tournament_id===t.id&&x.user_id===loser);if(p){p.out_round=m.round;tch(ch,'tournament_players',p)}}
 if(m.round>=t.rounds){t.status='finished';t.champion_id=m.winner_id;t.champion_name=m.winner_name;t.finished_at=now();t.updated_at=now();tch(ch,'tournaments',t);return}
 const nx=db.tmatches.find(x=>x.tournament_id===t.id&&x.round===m.round+1&&x.slot===Math.floor(m.slot/2));
 if(m.slot%2===0){nx.p1_id=m.winner_id;nx.p1_name=m.winner_name}else{nx.p2_id=m.winner_id;nx.p2_name=m.winner_name}
 if(nx.p1_id&&nx.p2_id&&nx.status==='waiting')nx.status='ready';nx.updated_at=now();tch(ch,'tournament_matches',nx);t.updated_at=now();tch(ch,'tournaments',t)}
function matchFinished(db,room,ch){const m=db.tmatches.find(x=>x.id===room.match_id);if(!m||m.status==='done'||m.status==='bye')return;
 const sc=id=>(db.players.find(p=>p.room_id===room.id&&p.user_id===id)||{score:0}).score;const s1=sc(m.p1_id),s2=sc(m.p2_id);m.p1_score=s1;m.p2_score=s2;m.updated_at=now();
 if(s1===s2){m.replays++;m.status='playing';tch(ch,'tournament_matches',m);ev(db,room,null,null,'tie',{score:s1},ch);return}
 m.status='done';m.winner_id=s1>s2?m.p1_id:m.p2_id;m.winner_name=s1>s2?m.p1_name:m.p2_name;tch(ch,'tournament_matches',m);advanceWinner(db,m,ch)}
function profile(db,id){const x=db.users.find(y=>y.id===id);if(!x)return null;if(!db.codes[id]){let c;do{c=Array.from({length:6},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random()*32)]).join('')}while(Object.values(db.codes).includes(c));db.codes[id]=c}
 return{user_id:id,name:(x.name||x.email.split('@')[0]).slice(0,24),friend_code:db.codes[id]}}
const pairOf=(db,a,b)=>db.friendships.find(f=>(f.requester_id===a&&f.addressee_id===b)||(f.requester_id===b&&f.addressee_id===a));
function relation(db,a,b){const f=pairOf(db,a,b);return !f?'none':f.status==='accepted'?'friend':f.requester_id===a?'sent':'received'}
const together=(db,a,b)=>(db.results||[]).filter(g=>g.player_ids.includes(a)&&g.player_ids.includes(b)).length;
function thost(db,u,id){const t=db.tours.find(x=>x.id===id);if(!t||t.host_id!==u.id)throw 'Only the organiser can do that';return t}
function pname(u){return (u.user_metadata.name||u.email.split('@')[0]).slice(0,24)}
function clean(r,g){if(g==='carrom'){const t=r.timer??20,n=r.turns??8;if(![0,10,15,20,30].includes(t))throw 'Choose a shot timer of 15, 20 or 30 seconds, or Off';if(![5,8,12,15].includes(n))throw 'Choose 5, 8, 12 or 15 turns';return{turns:n,timer:t}}if(g==='snakes'){const t=r.timer??15;if(![0,10,15,20,30].includes(t))throw 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off';return{exact:r.exact!==false,six:r.six!==false,timer:t}}const d=r.dice??2,n=r.results??5,t=r.timer??15;if(![1,2].includes(d))throw 'Choose 1 or 2 dice';if(n<1||n>50)throw 'Rolls must be between 1 and 50';if(![0,10,15,20,30].includes(t))throw 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off';const x=r.reroll??0;if(![0,1,3].includes(x))throw 'Gem re-rolls are Off, 1 or 3 for each player';return{dice:d,results:n,timer:t,...(x?{reroll:x}:{})}}
// Same as 0008: each roll gets timer + 2 seconds. Tests turn the clock on with localStorage.mocktimer = 'on'
// (or a number of seconds to use instead of the room's timer), so older tests stay deterministic.
function dl(r){const m=localStorage.getItem('mocktimer');if(!m||r.status!=='playing'||r.turn_seat==null)return null;const t=m==='on'?(r.rules.timer??15):+m;return t>0?new Date(Date.now()+(t+2)*1000).toISOString():null}
function advance(db,room,ch){if(room.game==='carrom'){const cp=db.players.find(p=>p.room_id===room.id&&p.seat===room.turn_seat);if(cp){cp.state={...cp.state,turns:(cp.state.turns||0)+1};ch.push({table:'room_players',event:'UPDATE',row:cp})}const ps=db.players.filter(p=>p.room_id===room.id),n=room.rules.turns||8;if(ps.every(p=>(p.state.turns||0)>=n)){room.status='finished';room.turn_seat=null;room.state={};room.turn_deadline=null;saveResult(db,room);ev(db,room,null,null,'finish',{},ch);if(room.match_id)matchFinished(db,room,ch);room.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:room});return}const ss=ps.map(p=>p.seat).sort((a,b)=>a-b);room.turn_seat=ss.find(x=>x>room.turn_seat)??ss[0];room.state={};room.turn_deadline=dl(room);room.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:room});return}if(room.game==='snakes'){const ss=db.players.filter(p=>p.room_id===room.id).map(p=>p.seat).sort((a,b)=>a-b);room.turn_seat=ss.find(x=>x>room.turn_seat)??ss[0];room.state={};room.turn_deadline=dl(room);room.updated_at=new Date().toISOString();ch.push({table:'game_rooms',event:'UPDATE',row:room});return}const so=room.state.so||0,tied=room.state.tied||[];
 const nx=db.players.filter(p=>p.room_id===room.id&&p.seat>room.turn_seat&&(!so||tied.includes(p.seat))).map(p=>p.seat).sort((a,b)=>a-b)[0];
 // Same as 0012: everyone has rolled and the top is tied -> a super over for the tied players.
 const ps=db.players.filter(p=>p.room_id===room.id),top=Math.max(...ps.map(p=>p.score)),tp=ps.filter(p=>p.score===top).sort((a,b)=>a.seat-b.seat);
 if(nx!=null){room.turn_seat=nx;room.state=so?{so,tied}:{}}
 else if(room.game==='double_six'&&tp.length>=2){room.turn_seat=tp[0].seat;room.state={so:so+1,tied:tp.map(p=>p.seat)};ev(db,room,null,null,'superover',{so:so+1,score:top,seats:tp.map(p=>p.seat),names:tp.map(p=>p.name)},ch)}
 else{room.status='finished';room.turn_seat=null;room.state={};saveResult(db,room);ev(db,room,null,null,'finish',{},ch);if(room.match_id)matchFinished(db,room,ch)}
 room.turn_deadline=dl(room);room.updated_at=new Date().toISOString();ch.push({table:'game_rooms',event:'UPDATE',row:room})}
function carromPass(db,r,p,ch){const S=window.GAMES.carrom.sim,last=db.events.filter(e=>e.room_id===r.id&&e.round===r.round&&e.kind==='roll').pop(),board=last?last.data.board:S.RACK;
 p.state={...p.state,results:[...(p.state.results||[]),{pass:true,pts:0,auto:true}]};ch.push({table:'room_players',event:'UPDATE',row:p});
 const e=ev(db,r,p.user_id,p.seat,'roll',{pass:true,board,potted:[],pts:0,auto:true,name:p.name,score:p.score},ch);advance(db,r,ch);return{...e.data,id:e.id,seat:p.seat,user_id:p.user_id}}
function dropRoom(db,id){(db.results||[]).forEach(g=>{if(g.room_id===id)g.room_id=null});db.rooms=db.rooms.filter(x=>x.id!==id);db.players=db.players.filter(x=>x.room_id!==id);db.events=db.events.filter(x=>x.room_id!==id)}
// Same as 0018: one on one, the game ends and the other player wins; with three or more, they're out and the rest play on.
function forfeit(db,r,p,why,ch){const act=db.players.filter(x=>x.room_id===r.id&&!x.forfeit);ev(db,r,p.user_id,p.seat,'forfeit',{name:p.name,why},ch);
 if(act.length>2&&!r.match_id){db.players=db.players.filter(x=>x!==p);if(r.host_id===p.user_id){const n=db.players.filter(x=>x.room_id===r.id).sort((a,b)=>a.seat-b.seat)[0];if(n)r.host_id=n.user_id}if(r.turn_seat===p.seat)advance(db,r,ch);r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});return}
 p.forfeit=true;tch(ch,'room_players',p);r.status='finished';r.turn_seat=null;r.state={};r.updated_at=now();saveResult(db,r);ev(db,r,null,null,'finish',{},ch);ch.push({table:'game_rooms',event:'UPDATE',row:r});
 if(r.match_id){const m=db.tmatches.find(x=>x.id===r.match_id);if(m&&m.status!=='done'&&m.status!=='bye'){const sc=id=>(db.players.find(x=>x.room_id===r.id&&x.user_id===id)||{}).score||0;m.p1_score=sc(m.p1_id);m.p2_score=sc(m.p2_id);m.status='done';const w=m.p1_id===p.user_id?2:1;m.winner_id=m['p'+w+'_id'];m.winner_name=m['p'+w+'_name'];m.updated_at=now();tch(ch,'tournament_matches',m);advanceWinner(db,m,ch)}}}
function saveResult(db,room){const ps=db.players.filter(p=>p.room_id===room.id);if(!ps.length)return;const rk=p=>p.forfeit?ps.length:1+ps.filter(q=>!q.forfeit&&q.score>p.score).length;
 const start=db.events.filter(e=>e.room_id===room.id&&e.round===room.round&&e.kind==='start').pop();
 const players=ps.map(p=>({user_id:p.user_id,name:p.name,seat:p.seat,score:p.score,rank:rk(p),...(p.forfeit?{forfeit:true}:{}),results:(p.state||{}).results||[]})).sort((a,b)=>a.rank-b.rank||a.seat-b.seat);
 db.results=db.results||[];db.results.push({id:crypto.randomUUID(),room_id:room.id,room_code:room.code,room_name:room.name,game:room.game,round:room.round,rules:room.rules,players,player_ids:ps.map(p=>p.user_id),winner_names:players.filter(p=>p.rank===1).sort((a,b)=>a.seat-b.seat).map(p=>p.name),top_score:Math.max(...ps.map(p=>p.score)),started_at:start?start.created_at:null,finished_at:new Date().toISOString()});reward(db,db.results[db.results.length-1]);rankGame(db,db.results[db.results.length-1])}

// Same idea as 0013_rewards.sql: coins, streaks, challenges and the locker (simplified for UI tests).
const today=()=>new Date().toISOString().slice(0,10);
const CHP={play3:[3,40,20],win2:[2,60,30],dsix2:[2,50,25]};
const PRICE={dice:{classic:0,ruby:150,ocean:150,emerald:150,marble:200,ice:250,midnight:250,candy:250,neon:300,wood:350,gold:600},theme:{classic:0,emerald:100,ocean:100,midnight:200,sunset:200,royal:250,sakura:250,desert:250,arctic:300,wood:300},frame:{none:0,silver:150,ice:250,neon:300,gold:500},title:{none:0,rookie:0,roller:400},sound:{classic:0,arcade:150,chimes:200},stickers:{party:200}};
// Gem-only looks and items you use up (0019_economy.sql).
const GEMP={dice:{galaxy:40,lava:60},theme:{galaxy:40,arcade:60},frame:{rainbow:50},title:{legend:80},stickers:{royal:25}},ITEMP={reroll:[100,5],freeze:[null,10],boost:[150,8],dice_reroll:[null,5]};
function wlog(db,id,c,g,why){db.wlog=db.wlog||[];const p=prog(db,id);if(p.coins+c<0)throw `You need ${-(p.coins+c)} more coins`;if(p.gems+g<0)throw `You need ${-(p.gems+g)} more gems`;p.coins+=c;p.gems+=g;db.wlog.push({id:db.seq++,user_id:id,at:now(),coins:c,gems:g,coins_after:p.coins,gems_after:p.gems,why})}
function prog(db,id){db.prog=db.prog||{};const p=db.prog[id]=db.prog[id]||{coins:0,gems:0,items:{},boost:0,lucky:[],owned:[],bonus_xp:0,streak:0,best:0,last:null,eq:{dice:'classic',theme:'classic',frame:'none',title:'none',sound:'classic'},ch:{}};if(!p.ch[today()])p.ch={[today()]:{play3:0,win2:0,dsix2:0}};return p}
function counts(db,id){const gs=(db.results||[]).filter(g=>g.players.length>1&&g.player_ids.includes(id));return{games:gs.length,wins:gs.filter(g=>g.players.find(p=>p.user_id===id).rank===1).length}}
function myProg(db,id){const p=prog(db,id),c=counts(db,id),xp=c.games*20+c.wins*30+p.bonus_xp,yest=new Date(Date.now()-864e5).toISOString().slice(0,10);
 const live=p.last===today()||p.last===yest?p.streak:0,ch=p.ch[today()];
 const unlocked=[];for(const k in PRICE)for(const i in PRICE[k])if(PRICE[k][i]===0||p.owned.includes(k+':'+i))unlocked.push(k+':'+i);for(const k in GEMP)for(const i in GEMP[k])if(p.owned.includes(k+':'+i))unlocked.push(k+':'+i);
 const lk=p.lucky.filter(l=>l.day===today()),open=lk.find(l=>!l.done);
 return{coins:p.coins,xp,level:1+Math.floor(xp/100),into:xp%100,streak:live,best_streak:p.best,claimed_today:p.last===today(),next_day:(live%7)+1,
  challenges:Object.keys(CHP).map(k=>({id:k,goal:CHP[k][0],xp:CHP[k][1],coins:CHP[k][2],progress:Math.min(ch[k],CHP[k][0]),done:ch[k]>=CHP[k][0]})),unlocked,equipped:{...p.eq},today:today(),gems:p.gems,items:{...p.items},boost_games:p.boost,swaps_used:0,swap_cost:'free',freeze_needed:0,topup:p.coins<100,lucky_left:3-lk.length,lucky:open?luckyJson(open,3-lk.length):null}}
const luckyPrize=d=>{const s=[...d].sort();return s[0]===6&&s[2]===6?{kind:'sixes',coins:150,gems:3}:s[0]===s[2]?{kind:'triple',coins:80,gems:2}:s[1]===s[0]+1&&s[2]===s[1]+1?{kind:'straight',coins:60,gems:0,item:true}:s[0]===s[1]||s[1]===s[2]?{kind:'pair',coins:30,gems:0}:{kind:'none',coins:s[0]+s[1]+s[2],gems:0}};
const luckyJson=(l,left)=>({id:l.id,dice:l.dice,rerolls:l.rerolls,done:l.done,prize:l.prize,preview:luckyPrize(l.dice),plays_left:left});
const d6=()=>1+Math.floor(Math.random()*6);
function reward(db,g){if(g.players.length<2)return;for(const pl of g.players){const p=prog(db,pl.user_id),ch=p.ch[today()];p.coins+=10+(pl.rank===1?15:0);
 const step={play3:1,win2:pl.rank===1?1:0,dsix2:g.game==='double_six'?(pl.results||[]).flatMap(r=>r.rolls||[]).filter(d=>d.length>1&&d.every(v=>v===6)).length:0};
 for(const k in step){const was=ch[k]>=CHP[k][0];ch[k]+=step[k];if(!was&&ch[k]>=CHP[k][0]){p.bonus_xp+=CHP[k][1];p.coins+=CHP[k][2]}}}}

// Same idea as 0014_ranked_seasons.sql: ranked points per monthly season.
const season=()=>new Date().toISOString().slice(0,7);
const tierOf=p=>p>=1200?'diamond':p>=700?'gold':p>=300?'silver':'bronze';
function rankGame(db,g){const room=db.rooms.find(r=>r.id===g.room_id);if(!room||room.kind!=='ranked'||g.players.length!==2)return;db.rank=db.rank||[];const ties=g.players.filter(p=>p.rank===1).length;
 for(const pl of g.players){const d=ties>1?5:pl.rank===1?25:-15;let r=db.rank.find(x=>x.season===season()&&x.user_id===pl.user_id);if(!r){r={season:season(),user_id:pl.user_id,name:pl.name,points:0,games:0,wins:0,at:Date.now()};db.rank.push(r)}
  r.points=Math.max(0,r.points+d);r.games++;if(ties===1&&pl.rank===1)r.wins++;r.name=pl.name;r.at=Date.now()}}
function board(db,s){return(db.rank||[]).filter(r=>r.season===s&&r.games>0).sort((a,b)=>b.points-a.points||b.wins-a.wins||b.games-a.games||a.at-b.at).map((r,i)=>({...r,place:i+1}))}
function awards(db,id){const out=[];const ss=[...new Set((db.rank||[]).map(r=>r.season))].filter(x=>x<season());for(const s of ss)board(db,s).slice(0,3).forEach(r=>{if(r.user_id===id)out.push({season:s,place:r.place})});return out.sort((a,b)=>a.season<b.season?1:-1)}
function ev(db,room,u,seat,kind,data,ch){const e={id:db.seq++,room_id:room.id,user_id:u,seat,round:room.round,kind,data,created_at:new Date().toISOString()};db.events.push(e);ch.push({table:'room_events',event:'INSERT',row:e});return e}

// 0029: activities, counted from saved games and the wallet log (a few of each kind).
const ACTDEF=[['d_play2','daily','games',2,1,'Play 2 games with friends','🎲',40,0],['d_win1','daily','wins',1,1,'Win a game','🏆',50,1],['d_dsix','daily','dsix',1,1,'Roll a double six','🎯',30,0],['d_stake','daily','stakes',1,1,'Play a coin table','🪙',60,0],['d_daily','daily','daily',1,1,'Claim your daily reward','🎁',20,0],
 ['w_play15','weekly','games',15,1,'Play 15 games','🎲',150,3],['w_win7','weekly','wins',7,1,'Win 7 games','🏆',200,5],['w_dsix10','weekly','dsix',10,1,'Roll 10 double sixes','🎯',120,3],['w_snakes3','weekly','snakes',3,1,'Play 3 games of Snakes and ladders','🪜',100,2],['w_stake5','weekly','stakes',5,1,'Play 5 coin tables','🪙',250,0,'dice_reroll',1],['w_daily5','weekly','daily',5,1,'Claim the daily reward 5 times','🎁',0,5,'freeze',1],
 ['m_games_1','milestone','games',10,1,'Play 10 games','🎲',100,2],['m_games_2','milestone','games',50,2,'Play 50 games','🎲',300,5],['m_games_3','milestone','games',100,3,'Play 100 games','🎲',500,10,'dice_reroll',2],
 ['m_wins_1','milestone','wins',5,1,'Win 5 games','🏆',100,2],['m_wins_2','milestone','wins',25,2,'Win 25 games','🏆',300,5],['m_dsix_1','milestone','dsix',10,1,'Roll 10 double sixes','🎯',100,2],['m_dsix_2','milestone','dsix',50,2,'Roll 50 double sixes','🎯',300,5],
 ['m_level_1','milestone','level',5,1,'Reach level 5','⭐',150,3],['m_friends_1','milestone','friends',1,1,'Make a friend','🤝',50,1],['m_friends_2','milestone','friends',5,2,'Make 5 friends','🤝',200,3],['m_pots_1','milestone','pots',1,1,'Win a coin table','💰',100,1]];
const ACTSORT={games:10,wins:20,dsix:30,level:40,friends:50,pots:60,snakes:40,stakes:40,daily:50};
function actMetric(db,id,m,from){const gs=(db.results||[]).filter(g=>g.players.length>1&&g.player_ids.includes(id)&&g.finished_at>=from),me=g=>g.players.find(p=>p.user_id===id),wl=(db.wlog||[]).filter(w=>w.user_id===id&&w.at>=from);
 if(m==='games')return gs.length;if(m==='wins')return gs.filter(g=>me(g).rank===1).length;if(m==='snakes')return gs.filter(g=>g.game==='snakes').length;if(m==='dsix')return gs.filter(g=>g.game==='double_six').flatMap(g=>(me(g).results||[]).flatMap(r=>r.rolls||[])).filter(d=>d.length===2&&d[0]===6&&d[1]===6).length;
 if(m==='stakes')return wl.filter(w=>/^stake:/.test(w.why)).length+((db.mockact||{}).stakes||0);if(m==='pots')return wl.filter(w=>/^pot:/.test(w.why)).length;if(m==='daily')return wl.filter(w=>w.why==='daily').length+(prog(db,id).last===today()?1:0);if(m==='level')return myProg(db,id).level;if(m==='friends')return db.friendships.filter(f=>f.status==='accepted'&&(f.requester_id===id||f.addressee_id===id)).length;return 0}
function acts(db,id){const p=prog(db,id),cl=p.claims||{},d0=today(),w=new Date();w.setUTCDate(w.getUTCDate()-((w.getUTCDay()+6)%7));const w0=w.toISOString().slice(0,10);
 return ACTDEF.map(([aid,kind,metric,goal,tier,title,icon,coins,gems,item=null,qty=0])=>{const period=kind==='daily'?'d:'+d0:kind==='weekly'?'w:'+w0:'all',from=kind==='daily'?d0:kind==='weekly'?w0:'0';return{id:aid,kind,metric,goal,tier,title,icon,coins,gems,item,qty,sort:ACTSORT[metric]||0,progress:Math.min(goal,actMetric(db,id,metric,from)),period,claimed:!!cl[aid+'|'+period]}})}
const OFFERS=[['coins_s','coins','Pile of coins','🪙',0,10,300,0],['coins_m','coins','Bag of coins','💰',0,30,1000,0,null,0,null,null,false,'Popular'],['coins_l','coins','Chest of coins','🧰',0,100,3600,0,null,0,null,null,false,'Best value'],
 ['gems_s','gems','Handful of gems','💎',600,0,0,5,null,0,null,3],['gems_m','gems','Pouch of gems','💎',1100,0,0,10,null,0,null,2,false,'Popular'],['gems_l','gems','Crate of gems','💎',2800,0,0,30,null,0,null,1,false,'Best value'],
 ['reroll_1','items','Dice re-roll','🎲',0,5,0,0,'dice_reroll',1],['reroll_5','items','5 dice re-rolls','🎲',0,20,0,0,'dice_reroll',5,null,null,false,'Save 20%'],['boost_1','items','Coin boost','🚀',150,0,0,0,'boost',1],['swap_1','items','Challenge swap','🔄',100,0,0,0,'reroll',1],['freeze_1','items','Streak freeze','🧊',0,10,0,0,'freeze',1],
 ['starter','bundles','Starter pack','🎁',0,20,1500,0,null,0,{dice_reroll:3,boost:1},null,true,'One time only'],['pro','bundles','Pro pack','👑',0,60,4000,0,null,0,{dice_reroll:5,boost:2,freeze:1},1,false,'Once a day']]
 .map(([id,sect,title,icon,cost_coins,cost_gems,coins,gems,item=null,qty=0,items=null,per_day=null,once=false,tag=null])=>({id,sect,title,icon,cost_coins,cost_gems,coins,gems,item,qty,items,per_day,once,tag}));
const RPC={
  dice_stats(db,u,a){return {all:[170,165,181,160,172,168],mine:[12,9,15,11,10,13],days:a.p_days,game:a.p_game}},
  // Same rules as 0024_room_bots.sql.
  room_add_bot(db,u,{p_room},ch){const r=host(db,u,p_room),c=db.botcfg;if(!c||!c.enabled)throw 'Bots are turned off right now';if(r.kind!=='casual'||r.match_id)throw 'Bots can only join friendly rooms';if(r.status!=='lobby')throw 'The game has already started';if(r.stake>0)throw 'Remove the bots to play for coins';
   const ps=db.players.filter(p=>p.room_id===r.id);if(ps.length>=r.max_players)throw 'The room is full';const ids=new Set((db.botset||[]).map(b=>b.user_id));if(ps.filter(p=>ids.has(p.user_id)).length>=c.max_per_room)throw 'That is the most bots for one room';
   const b=(db.botset||[]).find(x=>!ps.some(p=>p.user_id===x.user_id));const seat=[...Array(8).keys()].find(i=>!ps.some(p=>p.seat===i));const p={room_id:r.id,user_id:b.user_id,name:b.name,seat,score:0,state:{},joined_at:now()};db.players.push(p);
   ch.push({table:'room_players',event:'INSERT',row:p});ev(db,r,b.user_id,seat,'join',{bot:true,name:b.name},ch);r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});return b.user_id},
  room_remove_bot(db,u,{p_room,p_bot},ch){const r=host(db,u,p_room);if(!(db.botset||[]).some(b=>b.user_id===p_bot))throw 'That player is not a bot';const i=db.players.findIndex(p=>p.room_id===r.id&&p.user_id===p_bot);if(i<0)return false;const [p]=db.players.splice(i,1);ch.push({table:'room_players',event:'DELETE',row:p});r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});return true},
  room_watch_list(db,u){return db.rooms.filter(r=>r.status==='playing'&&fwatch(db,r,u.id)).map(r=>{const ps=db.players.filter(p=>p.room_id===r.id).sort((a,b)=>a.seat-b.seat);return{room_id:r.id,code:r.code,name:r.name,game:r.game,kind:r.kind||'casual',round:r.round,started_at:r.updated_at,friend_ids:ps.filter(p=>!(db.nowatch||[]).includes(p.user_id)&&relation(db,u.id,p.user_id)==='friend').map(p=>p.user_id),players:ps.map(p=>({user_id:p.user_id,name:p.name,seat:p.seat}))}})},
  watch_setting(db,u,{p_on}){db.nowatch=db.nowatch||[];if(p_on===false&&!db.nowatch.includes(u.id))db.nowatch.push(u.id);if(p_on===true)db.nowatch=db.nowatch.filter(x=>x!==u.id);return !db.nowatch.includes(u.id)},
  log_client_error(db,u,a){(window.__crash=window.__crash||[]).push(a);return true},
 seen(db,u){return !!u.is_anonymous},
 room_say(db,u,{p_room,p_kind,p_body},ch){const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p&&(!watcher(db,p_room,u.id)||fwatch(db,db.rooms.find(x=>x.id===p_room),u.id)))throw 'Join the room to chat';const b=String(p_body||'').trim();if(!b)throw 'Type a message first';if(b.length>200)throw 'Keep it under 200 characters';
  if(p_kind==='emote'&&!['😂','🔥','👏','😮','😡','🎉','😭','🙏'].includes(b))throw 'Unknown emote';if(p_kind==='sticker'&&!['gg','lucky','toogood','nexttime','haha','ouch','hurry','wow'].includes(b))throw 'Unknown sticker';
  db.msgs=db.msgs||[];const m={id:db.seq++,room_id:p_room,user_id:u.id,name:p?p.name:pname(u),kind:p_kind,body:b,created_at:now()};db.msgs.push(m);ch.push({table:'room_messages',event:'INSERT',row:m});return m.id},
 voice_ice(){return[{urls:['stun:stun.l.google.com:19302']}]},
 club_create(db,u,{p_name,p_tag,p_emblem}){db.clubs=db.clubs||[];db.cmembers=db.cmembers||[];if(db.cmembers.some(m=>m.user_id===u.id))throw 'You are already in a club. Leave it first.';const tag=String(p_tag||'').toUpperCase();if(!/^[A-Z0-9]{2,4}$/.test(tag))throw 'The tag is 2 to 4 letters or numbers';if(db.clubs.some(c=>c.tag===tag))throw 'Another club already uses that tag';
  const c={id:'c'+db.seq++,code:'C'+String(db.seq).padStart(5,'0'),name:String(p_name).trim().slice(0,24),tag,emblem:p_emblem||'shield',owner_id:u.id,created_at:now()};db.clubs.push(c);db.cmembers.push({club_id:c.id,user_id:u.id,name:pname(u),role:'owner',joined_at:now()});return c.code},
 club_preview(db,u,{p_code}){const c=(db.clubs||[]).find(x=>x.code===String(p_code).trim().toUpperCase());if(!c)return null;const ms=(db.cmembers||[]).filter(m=>m.club_id===c.id);return{id:c.id,code:c.code,name:c.name,tag:c.tag,emblem:c.emblem,members:ms.length,member:ms.some(m=>m.user_id===u.id),in_club:(db.cmembers||[]).some(m=>m.user_id===u.id)}},
 club_join(db,u,{p_code}){const c=(db.clubs||[]).find(x=>x.code===String(p_code).trim().toUpperCase());if(!c)throw 'Club not found. Check the code.';const mine=(db.cmembers||[]).find(m=>m.user_id===u.id);if(mine&&mine.club_id===c.id)return c.code;if(mine)throw 'You are already in a club. Leave it first.';db.cmembers.push({club_id:c.id,user_id:u.id,name:pname(u),role:'member',joined_at:now()});return c.code},
 club_leave(db,u){const m=(db.cmembers||[]).find(x=>x.user_id===u.id);if(!m)return null;db.cmembers=db.cmembers.filter(x=>x!==m);const rest=db.cmembers.filter(x=>x.club_id===m.club_id);if(m.role==='owner'){if(!rest.length)db.clubs=db.clubs.filter(c=>c.id!==m.club_id);else{rest[0].role='owner';db.clubs.find(c=>c.id===m.club_id).owner_id=rest[0].user_id}}return null},
 club_card(db,u,a){const mine=(db.cmembers||[]).find(m=>m.user_id===u.id);const id=(a&&a.p_club)||(mine&&mine.club_id);const c=(db.clubs||[]).find(x=>x.id===id);if(!c)return null;const member=!!mine&&mine.club_id===c.id;
  return{id:c.id,name:c.name,tag:c.tag,emblem:c.emblem,owner_id:c.owner_id,member,code:member?c.code:null,month:now().slice(0,7),points:0,place:null,my_club:mine?mine.club_id:null,trophies:0,events:[],
   members:db.cmembers.filter(m=>m.club_id===c.id).map(m=>({user_id:m.user_id,name:m.name,role:m.role,points:0,games:0,wins:0}))}},
 club_board(){return[]},
 push_subscribe(db,u,{p_endpoint}){db.push=(db.push||[]).filter(x=>x.endpoint!==p_endpoint);db.push.push({user_id:u,endpoint:p_endpoint});return null},
 push_unsubscribe(db,u,{p_endpoint}){db.push=(db.push||[]).filter(x=>x.endpoint!==p_endpoint);return null},
 tournament_schedule(db,u,{p_t,p_at}){const t=(db.tours||[]).find(x=>x.id===p_t);if(!t||t.host_id!==u)throw new Error('Only the organiser can do that');t.starts_at=p_at;return null},
 club_search(db,u,{p_q}){const q=String(p_q||'').trim().toLowerCase();if(q.length<2)return[];return(db.clubs||[]).filter(c=>c.name.toLowerCase().includes(q)||c.tag.toLowerCase()===q).map(c=>({club_id:c.id,name:c.name,tag:c.tag,emblem:c.emblem,members:(db.cmembers||[]).filter(m=>m.club_id===c.id).length}))},
 my_progress(db,u){return myProg(db,u.id)},
 // Same rules as 0029_stash_activities_shop.sql (a small catalogue).
 room_set_stake(db,u,{p_room,p_stake},ch){const r=host(db,u,p_room);if(r.match_id||(r.kind&&r.kind!=='casual'))throw "Stakes are for friends' rooms and quick matches";if(r.status==='playing')throw 'Change the stake between games';if(![0,25,50,100,250,500].includes(p_stake))throw 'Pick 0, 25, 50, 100, 250 or 500 coins';if(p_stake>0&&r.game==='carrom')throw 'Coin tables for Carrom come after the beta';r.stake=p_stake;r.pot=0;ev(db,r,u.id,null,'stake',{stake:p_stake},ch);r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 activity_list(db,u){return{items:acts(db,u.id),day_ends:new Date(Date.now()+10*36e5).toISOString(),week_ends:new Date(Date.now()+3*864e5+5*36e5).toISOString()}},
 activity_claim(db,u,{p_id}){const a=acts(db,u.id).find(x=>x.id===p_id);if(!a)throw "That activity isn't running";if(a.claimed)throw 'Already claimed';if(a.progress<a.goal)throw `Finish it first: ${a.progress} of ${a.goal}`;const p=prog(db,u.id);p.claims=p.claims||{};p.claims[a.id+'|'+a.period]=1;wlog(db,u.id,a.coins,a.gems,'activity:'+a.id);if(a.item)p.items[a.item]=(p.items[a.item]||0)+a.qty;return{id:a.id,coins:a.coins,gems:a.gems,item:a.item,qty:a.qty}},
 stash_list(db,u){const p=prog(db,u.id),st=p.stash||[];return{pending:st.filter(s=>!s.claimed_at),ready:acts(db,u.id).filter(a=>a.progress>=a.goal&&!a.claimed),recent:st.filter(s=>s.claimed_at).slice(-20).reverse()}},
 stash_claim(db,u,{p_id}){const p=prog(db,u.id),s=(p.stash||[]).find(x=>x.id===p_id&&!x.claimed_at);if(!s)throw 'Already claimed';s.claimed_at=now();wlog(db,u.id,s.coins,s.gems,'stash:'+s.source);if(s.item)p.items[s.item]=(p.items[s.item]||0)+s.qty;return s},
 stash_claim_all(db,u){let c=0,g=0,n=0;for(const s of (prog(db,u.id).stash||[]).filter(x=>!x.claimed_at)){RPC.stash_claim(db,u,{p_id:s.id});c+=s.coins;g+=s.gems;n++}for(const a of acts(db,u.id).filter(a=>a.progress>=a.goal&&!a.claimed)){RPC.activity_claim(db,u,{p_id:a.id});c+=a.coins;g+=a.gems;n++}return{claimed:n,coins:c,gems:g,items:{}}},
 inbox_counts(db,u){return{stash:(prog(db,u.id).stash||[]).filter(s=>!s.claimed_at).length,activities:acts(db,u.id).filter(a=>a.progress>=a.goal&&!a.claimed).length}},
 store(db,u){const p=prog(db,u.id),b=p.buys||{};return{offers:OFFERS.map(o=>({...o,left:o.once?(b[o.id]?0:1):o.per_day?Math.max(0,o.per_day-(b[o.id]||0)):null})),deals:[['dice','marble',140,200],['theme','sunset',140,200],['frame','neon',210,300],['dice','wood',245,350]].map(([kind,id,price,was])=>({kind,id,price,was,owned:p.owned.includes(kind+':'+id)})),deals_end:new Date(Date.now()+10*36e5).toISOString(),gift:{coins:50,ready_at:p.gift_at?new Date(Date.parse(p.gift_at)+4*36e5).toISOString():new Date(Date.now()-1000).toISOString()},reroll_gems:5}},
 store_buy(db,u,{p_offer}){const p=prog(db,u.id);p.buys=p.buys||{};if(p_offer.startsWith('deal:')){const[,k,id]=p_offer.split(':'),d=RPC.store(db,u).deals.find(x=>x.kind===k&&x.id===id);if(!d)throw "That deal has ended. See today's deals";if(d.owned)throw 'You already have this';wlog(db,u.id,-d.price,0,`buy:${k}:${id}`);p.owned.push(k+':'+id);return myProg(db,u.id)}
  const o=OFFERS.find(x=>x.id===p_offer);if(!o)throw "That isn't in the shop";if(o.once&&p.buys[o.id])throw 'You already bought this one';if(o.per_day&&(p.buys[o.id]||0)>=o.per_day)throw "That's the most for today. More tomorrow!";
  wlog(db,u.id,-o.cost_coins,-o.cost_gems,'shop:'+o.id);if(o.coins||o.gems)wlog(db,u.id,o.coins,o.gems,'shop:'+o.id);if(o.item)p.items[o.item]=(p.items[o.item]||0)+o.qty;for(const k in (o.items||{}))p.items[k]=(p.items[k]||0)+o.items[k];p.buys[o.id]=(p.buys[o.id]||0)+1;return myProg(db,u.id)},
 store_gift(db,u){const p=prog(db,u.id);if(p.gift_at&&Date.parse(p.gift_at)+4*36e5>Date.now())throw "Your next gift isn't ready yet";p.gift_at=now();wlog(db,u.id,50,0,'gift');return myProg(db,u.id)},
 dice_reroll(db,u,{p_room},ch){const r=db.rooms.find(x=>x.id===p_room);if(!r||r.game!=='double_six')throw 'Room not found';if(r.status!=='playing')throw 'The game is not running';const max=r.rules.reroll||0;if(!max)throw 'Re-rolls are off in this room';const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p||p.seat!==r.turn_seat)throw 'It is not your turn';
  if(r.state.so)throw 'No re-rolls in a super over';if((r.state.chain||[]).length)throw 'Finish this roll first';const rs=(p.state.results||[]),main=rs.filter(x=>!x.so).length;if(!main)throw 'Roll first, then you can re-roll it';if(main>=r.rules.results)throw 'That was your last roll';
  const used=db.events.filter(e=>e.room_id===r.id&&e.round===r.round&&e.kind==='reroll'&&e.user_id===u.id).length;if(used>=max)throw 'No re-rolls left this game';const pr=prog(db,u.id);let token=false;if((pr.items.dice_reroll||0)>0){pr.items.dice_reroll--;token=true}else wlog(db,u.id,0,-5,'reroll:'+r.code);
  const last=rs[rs.length-1];p.state={...p.state,results:rs.slice(0,-1)};p.score-=last.value||0;ch.push({table:'room_players',event:'UPDATE',row:p});ev(db,r,u.id,p.seat,'reroll',{name:p.name,old:last,token,left:max-used-1},ch);
  return{...RPC.dice_roll(db,u,{p_room},ch),rerolled:last.value,reroll_left:max-used-1,token}},
 shop_buy_gems(db,u,{p_kind,p_id}){const p=prog(db,u.id),g=(GEMP[p_kind]||{})[p_id];if(g==null)throw "That one isn't sold for gems";if(p.owned.includes(p_kind+':'+p_id))throw 'You already have this';wlog(db,u.id,0,-g,`buy:${p_kind}:${p_id}`);p.owned.push(p_kind+':'+p_id);return myProg(db,u.id)},
 item_buy(db,u,{p_item,p_with,p_qty}){const p=prog(db,u.id),pr=ITEMP[p_item],q=p_qty||1;if(!pr)throw 'Unknown item';if(p_with==='coins'){if(pr[0]==null)throw 'This one costs gems';wlog(db,u.id,-pr[0]*q,0,'item:'+p_item)}else wlog(db,u.id,0,-pr[1]*q,'item:'+p_item);p.items[p_item]=(p.items[p_item]||0)+q;return myProg(db,u.id)},
 item_use(db,u,{p_item}){const p=prog(db,u.id);if(p_item!=='boost')throw 'This one is used for you';if(!p.items.boost)throw "You don't have one";p.items.boost--;p.boost+=3;return myProg(db,u.id)},
 challenge_reroll(db,u){return myProg(db,u.id)},
 claim_topup(db,u){const p=prog(db,u.id);if(p.coins>=100)throw 'Top-ups are for when you have under 100 coins';wlog(db,u.id,200-p.coins,0,'topup');return myProg(db,u.id)},
 gems_to_coins(db,u,{p_packs}){const n=p_packs||1;wlog(db,u.id,0,-10*n,'exchange');wlog(db,u.id,300*n,0,'exchange');return myProg(db,u.id)},
 wallet_history(db,u,{p_before}){return(db.wlog||[]).filter(w=>w.user_id===u.id&&(!p_before||w.id<p_before)).sort((a,b)=>b.id-a.id).slice(0,50)},
 lucky_start(db,u){const p=prog(db,u.id),lk=p.lucky.filter(l=>l.day===today()),open=lk.find(l=>!l.done);if(open)return luckyJson(open,3-lk.length);if(lk.length>=3)throw "That's your 3 plays today. Come back tomorrow!";const l={id:uuid(),day:today(),dice:[d6(),d6(),d6()],rerolls:2,done:false,prize:null};p.lucky.push(l);return luckyJson(l,2-lk.length)},
 lucky_reroll(db,u,{p_id,p_keep}){const p=prog(db,u.id),l=p.lucky.find(x=>x.id===p_id);if(!l||l.done)throw 'This play is over';if(!l.rerolls)throw 'No rolls left. Cash in!';if(p_keep.every(Boolean))throw 'Let go of at least one die to roll';l.dice=l.dice.map((v,k)=>p_keep[k]?v:d6());l.rerolls--;return luckyJson(l,3-p.lucky.filter(x=>x.day===today()).length)},
 lucky_cash(db,u,{p_id}){const p=prog(db,u.id),l=p.lucky.find(x=>x.id===p_id);if(!l||l.done)throw 'This play is already cashed in';let pr=luckyPrize(l.dice);if(pr.item){const it=['reroll','freeze','boost'][Math.floor(Math.random()*3)];p.items[it]=(p.items[it]||0)+1;pr={...pr,item:it}}else{pr={...pr};delete pr.item}wlog(db,u.id,pr.coins,pr.gems,'lucky');l.done=true;l.prize=pr;return luckyJson(l,3-p.lucky.filter(x=>x.day===today()).length)},
 claim_daily(db,u){const p=prog(db,u.id);if(p.last===today())throw 'You already claimed today. Come back tomorrow';const yest=new Date(Date.now()-864e5).toISOString().slice(0,10);
  p.streak=p.last===yest?p.streak+1:1;p.best=Math.max(p.best,p.streak);p.last=today();const day=((p.streak-1)%7)+1,c=[20,25,30,35,40,50,150][day-1],xp=day===7?100:10;p.coins+=c;p.bonus_xp+=xp;return{day,coins:c,xp,streak:p.streak}},
 shop_buy(db,u,{p_kind,p_id}){const p=prog(db,u.id),pr=(PRICE[p_kind]||{})[p_id];if(pr==null)throw "That item isn't in the shop";if(p.owned.includes(p_kind+':'+p_id)||pr===0)throw 'You already have this';
  wlog(db,u.id,-pr,0,`buy:${p_kind}:${p_id}`);p.owned.push(p_kind+':'+p_id);return myProg(db,u.id)},
 shop_equip(db,u,{p_kind,p_id}){const p=prog(db,u.id),pr=(PRICE[p_kind]||{})[p_id]??((GEMP[p_kind]||{})[p_id]!=null?1:null);if(pr==null||(pr>0&&!p.owned.includes(p_kind+':'+p_id)))throw "You haven't unlocked this yet";p.eq[p_kind]=p_id;return myProg(db,u.id)},
 profile_cosmetics(db,u,{p_ids}){return(p_ids||[]).map(id=>{const p=prog(db,id),c=counts(db,id),r=(db.rank||[]).find(x=>x.season===season()&&x.user_id===id&&x.games>0);return{user_id:id,frame:p.eq.frame,title:p.eq.title,dice:p.eq.dice,champs:(db.tours||[]).filter(t=>t.champion_id===id).length,level:1+Math.floor((c.games*20+c.wins*30+p.bonus_xp)/100),tier:r?tierOf(r.points):null,medals:awards(db,id)}})},
 quick_match(db,u,{p_game,p_ranked},ch){const kind=p_ranked?'ranked':'quick';const mine=db.rooms.find(r=>r.kind===kind&&r.game===p_game&&r.status==='lobby'&&member(db,r.id,u.id));if(mine)return mine.code;
  const r=db.rooms.find(x=>x.kind===kind&&x.game===p_game&&x.status==='lobby'&&x.host_id!==u.id&&Date.now()-Date.parse(x.created_at)<180000&&db.players.filter(p=>p.room_id===x.id).length<x.max_players);
  if(r){db.players.push({room_id:r.id,user_id:u.id,name:pname(u),seat:1,score:0,state:{},joined_at:now()});ev(db,r,u.id,1,'join',null,ch);const ps=db.players.filter(p=>p.room_id===r.id);ps.forEach(p=>{p.score=0;p.state={}});ch.push({table:'room_players',event:'INSERT',row:ps[1]});
   r.status='playing';r.round++;r.state={};r.turn_seat=0;r.turn_deadline=dl(r);ev(db,r,null,null,'start',{},ch);ch.push({table:'game_rooms',event:'UPDATE',row:r});return r.code}
  const code=newCode(db),room={id:uuid(),code,match_id:null,game:p_game,name:p_ranked?'Ranked match':'Quick match',host_id:u.id,rules:clean({},p_game),kind,status:'lobby',turn_seat:null,state:{},round:0,max_players:2,created_at:now(),updated_at:now()};
  db.rooms.push(room);db.players.push({room_id:room.id,user_id:u.id,name:pname(u),seat:0,score:0,state:{},joined_at:now()});ch.push({table:'game_rooms',event:'INSERT',row:room});return code},
 quick_waiting(db,u){const m={};for(const r of db.rooms)if(r.kind!=='casual'&&r.kind&&r.status==='lobby'&&r.host_id!==u.id&&Date.now()-Date.parse(r.created_at)<180000){const k=r.game+'|'+r.kind;m[k]=(m[k]||0)+1}return Object.entries(m).map(([k,w])=>({game:k.split('|')[0],kind:k.split('|')[1],waiting:w}))},
 my_ranked(db,u){const b=board(db,season()),me=b.find(r=>r.user_id===u.id),d=new Date(),end=new Date(d.getFullYear(),d.getMonth()+1,1);
  return{season:season(),days_left:Math.ceil((end-d)/864e5),points:me?me.points:0,games:me?me.games:0,wins:me?me.wins:0,best:me?me.points:0,tier:tierOf(me?me.points:0),place:me?me.place:null,players:b.length,awards:awards(db,u.id)}},
 // Same as 0026 (only when the test turns seasons on with db.seasons).
 season_standings(db,u,{p_season,p_friends}){if(!db.seasons)throw{code:'PGRST202',message:'Could not find the function'};return board(db,p_season||season()).filter(r=>p_friends?(r.user_id===u.id||relation(db,u.id,r.user_id)==='friend'):(r.place<=100||r.user_id===u.id)).map(r=>({place:r.place,user_id:r.user_id,name:r.name,points:r.points,tier:tierOf(r.points),games:r.games,wins:r.wins,is_me:r.user_id===u.id,is_friend:relation(db,u.id,r.user_id)==='friend'}))},
 season_history(db,u){if(!db.seasons)throw{code:'PGRST202',message:'Could not find the function'};return db.seasons.history||[]},
 season_news(db,u){if(!db.seasons)throw{code:'PGRST202',message:'Could not find the function'};const n=db.seasons.news||[];db.seasons.news=[];return n},
 season_board(db,u,{p_season}){return board(db,p_season||season()).filter(r=>r.place<=50||r.user_id===u.id).map(r=>({place:r.place,user_id:r.user_id,name:r.name,points:r.points,tier:tierOf(r.points),games:r.games,wins:r.wins,is_me:r.user_id===u.id}))},
 head_to_head(db,u,{p_user}){const gs=(db.results||[]).filter(g=>g.player_ids.includes(u.id)&&g.player_ids.includes(p_user));let me=0,them=0;for(const g of gs){const a=g.players.find(p=>p.user_id===u.id),b=g.players.find(p=>p.user_id===p_user);if(a.rank<b.rank)me++;else if(b.rank<a.rank)them++}return{games:gs.length,me,them}},
 room_rematch(db,u,{p_room},ch){const r=db.rooms.find(x=>x.id===p_room);if(!r)throw 'Room not found';if(r.match_id)throw 'Tournament matches use Start';const me=db.players.find(p=>p.room_id===p_room&&p.user_id===u.id);if(!me)throw 'Join the room first';
  if(r.status!=='finished')throw 'The game is still running';const ps=db.players.filter(p=>p.room_id===p_room),want=(r.state&&r.state.rematch||[]).slice();if(!want.includes(u.id))want.push(u.id);
  if(r.host_id!==u.id&&ps.some(p=>!want.includes(p.user_id))){r.state={...r.state,rematch:want};ev(db,r,u.id,me.seat,'rematch',{name:me.name},ch);ch.push({table:'game_rooms',event:'UPDATE',row:r});return 'asked'}
  if(ps.length<2)throw 'You need at least 2 players';ps.forEach(p=>{p.score=0;p.state={}});r.status='playing';r.round++;r.state={};r.turn_seat=Math.min(...ps.map(p=>p.seat));r.turn_deadline=dl(r);ev(db,r,null,null,'start',{},ch);ch.push({table:'game_rooms',event:'UPDATE',row:r});return 'started'},
 my_rooms(db,u,{p_status,p_limit}){return db.rooms.filter(r=>member(db,r.id,u.id)&&(!p_status||p_status.includes(r.status))).sort((a,b)=>a.updated_at>b.updated_at?-1:1).slice(0,p_limit||20).map(r=>({id:r.id,code:r.code,name:r.name,game:r.game,status:r.status,rules:r.rules,updated_at:r.updated_at,host_id:r.host_id,match_id:r.match_id||null,players:db.players.filter(p=>p.room_id===r.id).length}))},
 room_create(db,u,{p_game,p_name,p_rules},ch){const rules=clean(p_rules,p_game);let code;do{code=Array.from({length:6},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random()*32)]).join('')}while(db.rooms.some(r=>r.code===code));
  const room={id:uuid(),code,match_id:null,game:p_game,name:(p_name||'').trim().slice(0,40)||'Game room',host_id:u.id,rules,kind:'casual',status:'lobby',turn_seat:null,state:{},round:0,max_players:8,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
  db.rooms.push(room);db.players.push({room_id:room.id,user_id:u.id,name:pname(u),seat:0,score:0,state:{},joined_at:new Date().toISOString()});ch.push({table:'game_rooms',event:'INSERT',row:room});return code},
 room_preview(db,u,{p_code}){const r=db.rooms.find(r=>r.code===p_code.trim().toUpperCase());if(!r)return null;const ps=db.players.filter(p=>p.room_id===r.id);
  return{code:r.code,game:r.game,name:r.name,rules:r.rules,status:r.status,max_players:r.max_players,players:ps.length,host:(ps.find(p=>p.user_id===r.host_id)||{}).name,member:ps.some(p=>p.user_id===u.id)}},
 room_join(db,u,{p_code},ch){const r=db.rooms.find(r=>r.code===p_code.trim().toUpperCase());if(!r)throw 'Room not found. Check the code.';if(member(db,r.id,u.id))return r.code;if((r.kicked||[]).includes(u.id))throw 'The host removed you from this room';if(r.match_id)throw 'This room is for a tournament match';if(r.status!=='lobby')throw 'This game has already started. Ask the host to open the lobby again.';
  const ps=db.players.filter(p=>p.room_id===r.id);if(ps.length>=r.max_players)throw 'This room is full';const seat=Math.max(-1,...ps.map(p=>p.seat))+1;const p={room_id:r.id,user_id:u.id,name:pname(u),seat,score:0,state:{},joined_at:new Date().toISOString()};db.players.push(p);
  ch.push({table:'room_players',event:'INSERT',row:p});ev(db,r,u.id,seat,'join',{},ch);r.updated_at=new Date().toISOString();ch.push({table:'game_rooms',event:'UPDATE',row:r});return r.code},
 // Same as 0018: in play it's a forfeit; otherwise you go, a host passes the host on, and the last one out closes the room.
 room_leave(db,u,{p_room},ch){const r=db.rooms.find(r=>r.id===p_room);if(!r)return null;const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p)return null;
  if(r.status==='playing'&&!p.forfeit){forfeit(db,r,p,'left',ch);return null}
  if(r.match_id)throw 'Tournament match rooms stay open. Go back to the tournament instead.';
  db.players=db.players.filter(x=>x!==p);const rest=db.players.filter(x=>x.room_id===p_room).sort((a,b)=>a.seat-b.seat);
  if(!rest.length){dropRoom(db,p_room);return null}
  ev(db,r,null,p.seat,'leave',{name:p.name},ch);if(r.host_id===u.id){r.host_id=rest[0].user_id;ev(db,r,rest[0].user_id,rest[0].seat,'host',{name:rest[0].name},ch)}
  r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_forfeit(db,u,{p_room},ch){const r=db.rooms.find(r=>r.id===p_room);if(!r)throw 'Room not found';if(r.status!=='playing')throw "The game isn't running";const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id&&!x.forfeit);if(!p)throw "You aren't playing in this game";forfeit(db,r,p,'left',ch);return null},
 room_close(db,u,{p_room},ch){const r=host(db,u,p_room);if(r.match_id)throw "Tournament match rooms can't be closed";if(r.status==='playing'&&db.players.filter(x=>x.room_id===p_room&&!x.forfeit).length>1)throw 'The game is still on. Leave it instead, or close the room when it ends.';dropRoom(db,p_room);return null},
 room_kick(db,u,{p_room,p_user},ch){const r=host(db,u,p_room);if(r.match_id||(r.kind&&r.kind!=='casual'))throw "Only friends' rooms have a host who can remove players";if(p_user===r.host_id)throw "You can't remove yourself. Leave the room instead.";
  const p=db.players.find(x=>x.room_id===p_room&&x.user_id===p_user);if(!p)return null;if(r.status==='playing'&&!p.forfeit&&(p.missed||0)<3)throw "During a game you can remove a player only while they're away";
  r.kicked=[...(r.kicked||[]).filter(x=>x!==p_user),p_user];ev(db,r,p_user,p.seat,'kick',{name:p.name},ch);
  if(r.status==='playing'&&!p.forfeit){forfeit(db,r,p,'removed',ch);if(r.status==='playing')db.players=db.players.filter(x=>x!==p);return null}
  db.players=db.players.filter(x=>x!==p);r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_back(db,u,{p_room},ch){const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(p&&(p.missed||0)>=3){p.missed=0;tch(ch,'room_players',p)}return null},
 room_rename(db,u,{p_room,p_name},ch){const r=host(db,u,p_room);r.name=(String(p_name||'').trim()||'Game room').slice(0,40);ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_update_rules(db,u,{p_room,p_rules},ch){const r=host(db,u,p_room);if(r.match_id)throw 'Tournament rules are fixed';if(r.status==='playing')throw 'Rules can only change between games';r.rules=clean(p_rules,r.game);ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_start(db,u,{p_room},ch){let r=db.rooms.find(x=>x.id===p_room);if(!r)throw 'Room not found';
  if(!r.match_id){r=host(db,u,p_room);if(r.status==='playing')throw 'The game is already running'}else{const me=db.players.find(p=>p.room_id===p_room&&p.user_id===u.id);if(!me)throw 'Only the two players can start this match';const m=db.tmatches.find(x=>x.id===r.match_id);if(m.status==='done'||m.status==='bye')throw 'This match is already decided';if(r.status==='playing')throw 'The game is already running';
   // Same as 0008: both players press Start; the game begins when both are ready.
   const ready=(r.state&&r.state.ready||[]).slice();if(!ready.includes(u.id)){ready.push(u.id);ev(db,r,u.id,null,'ready',{name:me.name},ch)}
   const ps=db.players.filter(p=>p.room_id===p_room);if(ps.length<2||ps.some(p=>!ready.includes(p.user_id))){r.state={ready};r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});return null}
   m.status='playing';tch(ch,'tournament_matches',m)}db.players.filter(p=>p.room_id===p_room).forEach(p=>{p.score=0;p.state={}});
  r.status='playing';r.round++;r.state={};r.turn_seat=Math.min(...db.players.filter(p=>p.room_id===p_room).map(p=>p.seat));r.turn_deadline=dl(r);ev(db,r,null,null,'start',{},ch);ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_reopen(db,u,{p_room},ch){const r=host(db,u,p_room);if(r.match_id)throw "Tournament matches don't have a lobby";db.players.filter(p=>p.room_id===p_room).forEach(p=>{p.score=0;p.state={}});r.status='lobby';r.turn_seat=null;r.state={};ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_skip_turn(db,u,{p_room},ch){const r=host(db,u,p_room);if(r.match_id)throw 'In a tournament, the organiser can award the match instead';if(r.status!=='playing')throw 'The game is not running';ev(db,r,null,r.turn_seat,'skip',{},ch);advance(db,r,ch);return null},
 tournament_create(db,u,{p_name,p_game,p_rules,p_max},ch){if(p_max<2||p_max>32)throw 'Choose between 2 and 32 players';const code=newCode(db);
  const t={id:uuid(),code,name:(p_name||'').trim().slice(0,40)||'Tournament',game:p_game,rules:clean(p_rules,p_game),host_id:u.id,status:'registration',max_players:p_max,rounds:null,champion_id:null,champion_name:null,created_at:now(),updated_at:now()};
  db.tours.push(t);db.tplayers.push({tournament_id:t.id,user_id:u.id,name:pname(u),out_round:null,joined_at:now()});tch(ch,'tournaments',t,'INSERT');return code},
 tournament_preview(db,u,{p_code}){const t=db.tours.find(x=>x.code===p_code.trim().toUpperCase());if(!t)return null;const ps=db.tplayers.filter(p=>p.tournament_id===t.id);
  return{code:t.code,name:t.name,game:t.game,rules:t.rules,status:t.status,max_players:t.max_players,champion:t.champion_name,players:ps.length,host:(ps.find(p=>p.user_id===t.host_id)||{}).name,member:ps.some(p=>p.user_id===u.id)}},
 tournament_join(db,u,{p_code},ch){const t=db.tours.find(x=>x.code===p_code.trim().toUpperCase());if(!t)throw 'Tournament not found. Check the code.';if(tmember(db,t.id,u.id))return t.code;if(t.status!=='registration')throw 'This tournament has already started';
  if(db.tplayers.filter(p=>p.tournament_id===t.id).length>=t.max_players)throw 'This tournament is full';const p={tournament_id:t.id,user_id:u.id,name:pname(u),out_round:null,joined_at:now()};db.tplayers.push(p);tch(ch,'tournament_players',p,'INSERT');t.updated_at=now();tch(ch,'tournaments',t);return t.code},
 tournament_leave(db,u,{p_t},ch){const t=db.tours.find(x=>x.id===p_t);if(!t)return null;if(t.host_id===u.id){const ms=db.tmatches.filter(m=>m.tournament_id===p_t).map(m=>m.id);db.rooms.filter(r=>ms.includes(r.match_id)).forEach(r=>{if(r.status!=='finished'){db.rooms=db.rooms.filter(x=>x!==r);db.players=db.players.filter(x=>x.room_id!==r.id)}else r.match_id=null});
   db.tours=db.tours.filter(x=>x!==t);db.tplayers=db.tplayers.filter(x=>x.tournament_id!==p_t);db.tmatches=db.tmatches.filter(x=>x.tournament_id!==p_t);tch(ch,'tournaments',{id:p_t},'DELETE');return null}
  if(t.status!=='registration')throw "You can't leave once the tournament has started";db.tplayers=db.tplayers.filter(x=>!(x.tournament_id===p_t&&x.user_id===u.id));tch(ch,'tournament_players',{tournament_id:p_t},'DELETE');return null},
 tournament_kick(db,u,{p_t,p_user},ch){const t=thost(db,u,p_t);if(t.status!=='registration')throw 'Players can only be removed before the start';if(p_user===t.host_id)throw "The organiser can't be removed";
  db.tplayers=db.tplayers.filter(x=>!(x.tournament_id===p_t&&x.user_id===p_user));tch(ch,'tournament_players',{tournament_id:p_t},'DELETE');return null},
 tournament_update(db,u,{p_t,p_name,p_rules,p_max},ch){const t=thost(db,u,p_t);if(t.status!=='registration')throw 'Settings can only change before the start';if(p_max<db.tplayers.filter(p=>p.tournament_id===p_t).length)throw 'More players have already joined';
  t.name=(p_name||'').trim().slice(0,40)||t.name;t.rules=clean(p_rules,t.game);t.max_players=p_max;tch(ch,'tournaments',t);return null},
 tournament_start(db,u,{p_t},ch){const t=thost(db,u,p_t);if(t.status!=='registration')throw 'The tournament has already started';const ps=db.tplayers.filter(p=>p.tournament_id===p_t).map(p=>[Math.random(),p]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
  if(window.__order)ps.sort((a,b)=>window.__order.indexOf(a.name)-window.__order.indexOf(b.name));
  const n=ps.length;if(n<2)throw 'At least 2 players are needed';let size=2,rounds=1;while(size<n){size*=2;rounds++}
  for(let r=1;r<=rounds;r++)for(let s=0;s<size/2**r;s++)db.tmatches.push({id:uuid(),tournament_id:p_t,round:r,slot:s,p1_id:null,p1_name:null,p2_id:null,p2_name:null,p1_score:null,p2_score:null,winner_id:null,winner_name:null,status:'waiting',room_id:null,replays:0,walkover:false,updated_at:now()});
  t.status='playing';t.rounds=rounds;t.started_at=now();tch(ch,'tournaments',t);
  for(let s=0;s<size/2;s++){const m=db.tmatches.find(x=>x.tournament_id===p_t&&x.round===1&&x.slot===s);const a=ps[s],b=ps[s+size/2];m.p1_id=a.user_id;m.p1_name=a.name;
   if(b){m.p2_id=b.user_id;m.p2_name=b.name;m.status='ready'}else{m.status='bye';m.winner_id=a.user_id;m.winner_name=a.name;advanceWinner(db,m,ch)}tch(ch,'tournament_matches',m)}
  return null},
 tournament_match_room(db,u,{p_match},ch){const m=db.tmatches.find(x=>x.id===p_match);if(!m)throw 'Match not found';if(u.id!==m.p1_id&&u.id!==m.p2_id)throw 'Only the two players can open this match';
  if(m.room_id){const r=db.rooms.find(x=>x.id===m.room_id);if(r)return r.code}if(!['ready','playing'].includes(m.status))throw "This match isn't ready yet";const t=db.tours.find(x=>x.id===m.tournament_id);const st=stage(t.rounds,m.round);
  const room={id:uuid(),code:newCode(db),game:t.game,name:t.name.slice(0,37-st.length)+' · '+st,host_id:m.p1_id,rules:t.rules,status:'lobby',turn_seat:null,state:{},round:0,max_players:2,match_id:m.id,created_at:now(),updated_at:now()};db.rooms.push(room);
  db.players.push({room_id:room.id,user_id:m.p1_id,name:m.p1_name,seat:0,score:0,state:{},joined_at:now()},{room_id:room.id,user_id:m.p2_id,name:m.p2_name,seat:1,score:0,state:{},joined_at:now()});m.room_id=room.id;tch(ch,'tournament_matches',m);return room.code},
 tournament_award(db,u,{p_match,p_winner},ch){const m=db.tmatches.find(x=>x.id===p_match);if(!m)throw 'Match not found';thost(db,u,m.tournament_id);if(!['ready','playing'].includes(m.status))throw "This match can't be awarded now";if(p_winner!==m.p1_id&&p_winner!==m.p2_id)throw 'Pick one of the two players';
  m.winner_id=p_winner;m.winner_name=p_winner===m.p1_id?m.p1_name:m.p2_name;m.status='done';m.walkover=true;tch(ch,'tournament_matches',m);const r=m.room_id&&db.rooms.find(x=>x.id===m.room_id);if(r&&r.status!=='finished'){r.status='finished';r.turn_seat=null;r.state={};tch(ch,'game_rooms',r)}advanceWinner(db,m,ch);return null},
 my_profile(db,u){return{...profile(db,u.id),avatar_path:(db.avatars||{})[u.id]||null}},
 profile_set_avatar(db,u,{p_path}){if(p_path&&p_path.split('/')[0]!==u.id)throw "That photo isn't yours";db.avatars=db.avatars||{};if(p_path)db.avatars[u.id]=p_path;else delete db.avatars[u.id];return null},
 profile_avatars(db,u,{p_ids}){const a=db.avatars||{};return p_ids.filter(i=>a[i]).map(i=>({user_id:i,avatar_path:a[i]}))},
 player_search(db,u,{p_q}){const q=(p_q||'').trim().toLowerCase();if(q.length<2)return[];db.users.forEach(x=>profile(db,x.id));
  return db.users.filter(x=>x.id!==u.id).map(x=>profile(db,x.id)).filter(p=>p.name.toLowerCase().includes(q)||p.friend_code===q.toUpperCase())
   .map(p=>({user_id:p.user_id,name:p.name,relation:relation(db,u.id,p.user_id),games_together:together(db,u.id,p.user_id),_c:p.friend_code===q.toUpperCase(),_s:p.name.toLowerCase().startsWith(q)}))
   .sort((a,b)=>b._c-a._c||b._s-a._s||b.games_together-a.games_together||a.name.localeCompare(b.name)).slice(0,20).map(({_c,_s,...r})=>r)},
 friends_list(db,u){return db.friendships.filter(f=>f.requester_id===u.id||f.addressee_id===u.id).map(f=>{const o=f.requester_id===u.id?f.addressee_id:f.requester_id;return{friendship_id:f.id,user_id:o,name:(profile(db,o)||{name:'Player'}).name,relation:relation(db,u.id,o),since:f.responded_at||f.created_at,games_together:together(db,u.id,o)}}).sort((a,b)=>a.name.localeCompare(b.name))},
 friend_suggestions(db,u){const m={};for(const g of (db.results||[]).filter(g=>g.player_ids.includes(u.id)))for(const p of g.players){if(p.user_id===u.id)continue;const r=m[p.user_id]=m[p.user_id]||{user_id:p.user_id,name:p.name,relation:'none',games_together:0,last:g.finished_at};r.games_together++;if(g.finished_at>r.last)r.last=g.finished_at}
  return Object.values(m).filter(r=>relation(db,u.id,r.user_id)==='none').sort((a,b)=>a.last<b.last?1:-1).slice(0,10).map(({last,...r})=>({...r,name:(profile(db,r.user_id)||r).name}))},
 friend_request(db,u,{p_user},ch){if(!p_user||p_user===u.id)throw "You can't add yourself";if(!profile(db,p_user))throw 'Player not found';const f=pairOf(db,u.id,p_user);
  if(f){if(f.status==='accepted')return 'friend';if(f.requester_id===u.id)return 'sent';f.status='accepted';f.responded_at=now();tch(ch,'friendships',f);return 'friend'}
  const n={id:uuid(),requester_id:u.id,addressee_id:p_user,status:'pending',created_at:now(),responded_at:null};db.friendships.push(n);tch(ch,'friendships',n,'INSERT');return 'sent'},
 friend_request_code(db,u,{p_code},ch){const id=Object.keys(db.codes).find(k=>db.codes[k]===p_code.trim().toUpperCase());if(!id)throw 'No player has that friend code';const p=profile(db,id);return{user_id:id,name:p.name,relation:RPC.friend_request(db,u,{p_user:id},ch)}},
 friend_code_preview(db,u,{p_code}){db.users.forEach(x=>profile(db,x.id));const id=Object.keys(db.codes).find(k=>db.codes[k]===p_code.trim().toUpperCase());if(!id)return null;const p=profile(db,id);
  return{user_id:id,name:p.name,me:id===u.id,relation:id===u.id?'me':relation(db,u.id,id),games_together:together(db,u.id,id)}},
 friend_respond(db,u,{p_id,p_accept},ch){const f=db.friendships.find(x=>x.id===p_id);if(!f||f.addressee_id!==u.id||f.status!=='pending')throw 'Request not found';
  if(p_accept){f.status='accepted';f.responded_at=now();tch(ch,'friendships',f)}else{db.friendships=db.friendships.filter(x=>x!==f);tch(ch,'friendships',f,'DELETE')}return null},
 friend_remove(db,u,{p_user},ch){const f=pairOf(db,u.id,p_user);if(f){db.friendships=db.friendships.filter(x=>x!==f);tch(ch,'friendships',f,'DELETE')}
  db.invites=db.invites.filter(i=>!((i.from_id===u.id&&i.to_id===p_user)||(i.from_id===p_user&&i.to_id===u.id)));return null},
 invite_friend(db,u,{p_to,p_code},ch){if(relation(db,u.id,p_to)!=='friend')throw 'You can only invite friends';const code=p_code.trim().toUpperCase();let kind,title;const r=db.rooms.find(x=>x.code===code);
  if(r){if(r.match_id)throw 'Tournament match rooms are just for their two players';if(!member(db,r.id,u.id))throw 'Join the room first';if(member(db,r.id,p_to))throw 'Already in this room';kind='room';title=r.name}
  else{const t=db.tours.find(x=>x.code===code);if(!t)throw 'Room or tournament not found';if(!tmember(db,t.id,u.id))throw 'Join the tournament first';if(t.status!=='registration')throw 'This tournament has already started';if(tmember(db,t.id,p_to))throw 'Already in this tournament';kind='tournament';title=t.name}
  let i=db.invites.find(x=>x.from_id===u.id&&x.to_id===p_to&&x.code===code);const fresh=!i;if(!i){i={id:uuid(),from_id:u.id,to_id:p_to,code};db.invites.push(i)}Object.assign(i,{from_name:profile(db,u.id).name,kind,title,created_at:now()});tch(ch,'game_invites',i,fresh?'INSERT':'UPDATE');return null},
 invite_dismiss(db,u,{p_id},ch){const i=db.invites.find(x=>x.id===p_id&&x.to_id===u.id);if(i&&!i.dismissed_at){i.dismissed_at=now();tch(ch,'game_invites',i,'UPDATE')}return null},
 invite_decline(db,u,{p_id},ch){const i=db.invites.find(x=>x.id===p_id&&x.to_id===u.id);if(i){db.invites=db.invites.filter(x=>x!==i);tch(ch,'game_invites',i,'DELETE')}return null},
 leaderboard(db,u,{p_game,p_since,p_scope,p_results}){const gs=(db.results||[]).filter(g=>g.game===p_game&&g.players.length>=2&&(!p_since||g.finished_at>=p_since)&&(p_scope!=='mine'||g.player_ids.includes(u.id))&&(p_results==null||g.rules.results===p_results));const m={};
  for(const g of gs)for(const p of g.players){const r=m[p.user_id]=m[p.user_id]||{user_id:p.user_id,name:p.name,games:0,wins:0,best:0,sum:0,points:0,last_played:g.finished_at,is_me:p.user_id===u.id};r.games++;if(p.rank===1)r.wins++;r.best=Math.max(r.best,p.score);r.points+=p.score;r.name=p.name;r.last_played=g.finished_at}
  return Object.values(m).map(r=>({...r,avg_score:(r.points/r.games).toFixed(1)})).sort((a,b)=>b.wins-a.wins||b.avg_score-a.avg_score)},
 // Same as 0010: settings played, and a player's public profile with achievements.
 leaderboard_results(db,u,{p_game}){const m={};for(const g of (db.results||[]))if(g.game===p_game&&g.players.length>=2&&typeof g.rules.results==='number')m[g.rules.results]=(m[g.rules.results]||0)+1;return Object.keys(m).map(Number).sort((a,b)=>a-b).map(k=>({results:k,games:m[k]}))},
 player_profile(db,u,{p_user}){const x=db.users.find(y=>y.id===p_user);if(!x)return null;const pr=profile(db,p_user);
  const mine=(db.results||[]).filter(g=>g.player_ids.includes(p_user)).map(g=>({g,me:g.players.find(p=>p.user_id===p_user)})).sort((a,b)=>a.g.finished_at<b.g.finished_at?-1:1);
  const real=mine.filter(o=>o.g.players.length>=2),by={};
  for(const {g,me} of real){const b=by[g.game]=by[g.game]||{games:0,wins:0,best:-1,points:0};b.games++;if(me.rank===1)b.wins++;if(me.score>b.best){b.best=me.score;b.best_id=g.id}b.points+=me.score;b.avg=+(b.points/b.games).toFixed(1)}
  const rs=real.filter(o=>o.g.game==='double_six').flatMap(o=>o.me.results||[]).filter(r=>Array.isArray(r.rolls)),ok=rs.filter(r=>!r.cancelled);
  let st=0,run=[],best=[];for(const {g,me} of real){run=me.rank===1?[...run,g.id]:[];if(run.length>=best.length&&run.length)best=run}st=best.length;
  const facts=real.map(o=>({id:o.g.id,f:dfacts(o.g.game,o.me.results)})).filter(x=>x.f.best_result>0).sort((a,b)=>b.f.best_result-a.f.best_result);
  const tps=db.tplayers.filter(p=>p.user_id===p_user).map(p=>({p,t:db.tours.find(t=>t.id===p.tournament_id)})).filter(o=>o.t);
  const tn=t=>db.tplayers.filter(p=>p.tournament_id===t.id).length;
  return{user_id:p_user,name:pr.name,avatar_path:(db.avatars||{})[p_user]||null,since:x.created_at||null,me:p_user===u.id,relation:p_user===u.id?'me':relation(db,u.id,p_user),
   games_together:p_user===u.id?0:together(db,u.id,p_user),all:{games:mine.length,wins:mine.filter(o=>o.me.rank===1).length},
   stats:{games:real.length,wins:real.filter(o=>o.me.rank===1).length,last_played:real.length?real[real.length-1].g.finished_at:null},by_game:by,
   dice:{best_result_id:facts.length?facts[0].id:null,best_result:ok.length?Math.max(...ok.map(r=>r.value)):0,chains:ok.filter(r=>r.rolls.length>1).length,longest_chain:ok.length?Math.max(...ok.map(r=>r.rolls.length)):0,cancels:rs.filter(r=>r.cancelled).length,results:rs.length},
   streak:st,streak_ids:best,recent:real.slice(-8).reverse().map(({g,me})=>({id:g.id,game:g.game,rank:me.rank,players:g.players.length,score:me.score,at:g.finished_at})),
   tournaments:{played:tps.filter(o=>o.t.status!=='registration').length,
    titles:tps.filter(o=>o.t.status==='finished'&&o.t.champion_id===p_user).map(o=>({id:o.t.id,name:o.t.name,at:o.t.finished_at,players:tn(o.t)})),
    finals:tps.filter(o=>o.t.status==='finished'&&o.p.out_round===o.t.rounds&&o.t.champion_id!==p_user).map(o=>({id:o.t.id,name:o.t.name,at:o.t.finished_at,players:tn(o.t),champion:o.t.champion_name})),
    semis:tps.filter(o=>o.t.rounds>=2&&o.p.out_round===o.t.rounds-1).length,
    semi_list:tps.filter(o=>o.t.rounds>=2&&o.p.out_round===o.t.rounds-1).map(o=>({id:o.t.id,name:o.t.name,at:o.t.finished_at||o.t.started_at,players:tn(o.t),champion:o.t.champion_name})),
    list:tps.filter(o=>o.t.status!=='registration').map(o=>({id:o.t.id,name:o.t.name,at:o.t.finished_at||o.t.started_at,status:o.t.status,players:tn(o.t),champion:o.t.champion_name,out_round:o.p.out_round,rounds:o.t.rounds}))}}},
 // Same as 0011: a player's games, any game's scorecard (2+ players), and a tournament summary once it has started.
 player_games(db,u,{p_user,p_limit}){return (db.results||[]).filter(g=>g.player_ids.includes(p_user)&&g.players.length>=2).sort((a,b)=>a.finished_at<b.finished_at?1:-1).slice(0,p_limit||60)
  .map(g=>{const me=g.players.find(p=>p.user_id===p_user);return{id:g.id,game:g.game,room_name:g.room_name,finished_at:g.finished_at,rank:me.rank,score:me.score,players:g.players.length,winners:g.winner_names,...dfacts(g.game,me.results)}})},
 game_card(db,u,{p_id}){const g=(db.results||[]).find(x=>x.id===p_id);if(!g||(g.players.length<2&&!g.player_ids.includes(u.id)))return null;const m=g.room_id&&db.tmatches.find(x=>x.room_id===g.room_id);const t=m&&db.tours.find(x=>x.id===m.tournament_id);
  return{...g,room_code:g.player_ids.includes(u.id)?g.room_code:null,match:t?{tournament_id:t.id,tournament:t.name,round:m.round,rounds:t.rounds}:null}},
 tournament_card(db,u,{p_t}){const t=db.tours.find(x=>x.id===p_t);if(!t)return null;const mem=tmember(db,t.id,u.id);if(t.status==='registration'&&!mem)return null;
  return{id:t.id,name:t.name,game:t.game,rules:t.rules,status:t.status,rounds:t.rounds,champion_id:t.champion_id,champion_name:t.champion_name,started_at:t.started_at,finished_at:t.finished_at,member:mem,code:mem?t.code:null,
   players:db.tplayers.filter(p=>p.tournament_id===t.id).map(p=>({user_id:p.user_id,name:p.name,out_round:p.out_round})),
   matches:db.tmatches.filter(m=>m.tournament_id===t.id).sort((a,b)=>a.round-b.round||a.slot-b.slot).map(m=>({round:m.round,slot:m.slot,p1_id:m.p1_id,p1_name:m.p1_name,p2_id:m.p2_id,p2_name:m.p2_name,p1_score:m.p1_score,p2_score:m.p2_score,winner_id:m.winner_id,status:m.status,walkover:m.walkover,replays:m.replays,
    game_id:((db.results||[]).filter(g=>m.room_id&&g.room_id===m.room_id).pop()||{}).id||null}))}},
 server_now(){return new Date().toISOString()},
 room_auto_roll(db,u,{p_room},ch){if(!member(db,p_room,u.id)&&!watcher(db,p_room,u.id))throw 'Room not found';const r=db.rooms.find(x=>x.id===p_room);if(!r)throw 'Room not found';
  if(r.status!=='playing'||!r.turn_deadline||Date.now()<Date.parse(r.turn_deadline))return null;const p=db.players.find(x=>x.room_id===p_room&&x.seat===r.turn_seat);if(!p){ev(db,r,null,r.turn_seat,'skip',{},ch);advance(db,r,ch);return null}
  if(r.game==='carrom')return carromPass(db,r,p,ch);
  return RPC[r.game==='snakes'?'snakes_roll':'dice_roll'](db,{id:p.user_id},{p_room,_auto:true},ch)},
 // Same as 0028: the shot is checked (turn, striker on the shooter's line, a sensible board) and the server keeps the score.
 carrom_shot(db,u,{p_room,p_shot},ch){const S=window.GAMES.carrom.sim,r=db.rooms.find(x=>x.id===p_room);if(!r||r.game!=='carrom')throw 'Room not found';if(r.status!=='playing')throw 'The game is not running';const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p)throw 'You are not in this room';if(p.seat!==r.turn_seat)throw 'It is not your turn';
  const last=db.events.filter(e=>e.room_id===r.id&&e.round===r.round&&e.kind==='roll').pop(),before=last?last.data.board:S.RACK;if((last?last.id:0)!==(+p_shot.from||0))throw 'The board changed. Try again';
  const ps=db.players.filter(x=>x.room_id===r.id),side=S.sideOf(ps,p.seat),[lx,ly]=S.rot(p_shot.x,p_shot.y,(4-side)%4);if(Math.abs(ly-860)>1||lx<199||lx>801)throw 'Put the striker on your line';
  if(Math.hypot(p_shot.vx,p_shot.vy)>S.VMAX+1)throw 'That shot is too hard';
  const ids=new Set(before.map(b=>b[0])),potted=p_shot.potted||[];if(potted.some(i=>!ids.has(i)))throw 'That shot does not fit the board';const after=p_shot.board||[];
  const want=p_shot.foul?[...ids]:[...ids].filter(i=>!potted.includes(i));if(after.length!==want.length||!want.every(i=>after.some(b=>b[0]===i)))throw 'That shot does not fit the board';
  const foul=!!p_shot.foul,pts=foul?-10:potted.reduce((a,i)=>a+S.PTS[S.colorOf(i)],0),clear=after.length===0,again=!foul&&potted.length>0&&!clear;
  p.score=Math.max(0,p.score+pts);p.state={...p.state,results:[...(p.state.results||[]),{c:foul?'':potted.map(S.colorOf).join(''),f:foul,pts}]};ch.push({table:'room_players',event:'UPDATE',row:p});
  const shot={x:p_shot.x,y:p_shot.y,vx:p_shot.vx,vy:p_shot.vy};
  const e=ev(db,r,u.id,p.seat,'roll',{shot,before,board:after,potted,foul,pts,again,clear,score:p.score,name:p.name,auto:false},ch);
  if(clear){r.status='finished';r.turn_seat=null;r.state={};r.turn_deadline=null;saveResult(db,r);ev(db,r,null,null,'finish',{},ch);if(r.match_id)matchFinished(db,r,ch);r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r})}
  else if(again){r.state={again:(r.state.again||0)+1};r.turn_deadline=dl(r);r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r})}else advance(db,r,ch);
  return{...e.data,id:e.id,seat:p.seat,user_id:u.id}},
 snakes_roll(db,u,{p_room,_auto},ch){const r=db.rooms.find(x=>x.id===p_room);if(!r||r.game!=='snakes')throw 'Room not found';if(r.status!=='playing')throw 'The game is not running';const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p)throw 'You are not in this room';if(p.seat!==r.turn_seat)throw 'It is not your turn';
  const J={17:7,49:11,56:33,62:19,64:42,87:24,95:72,99:54,2:23,8:34,20:77,32:68,41:79,74:88,82:98};const forced=(window.__snk||[]).shift();const d=forced||die();const from=p.state.pos||0;let land=from+d,over=false;const auto=!!_auto;
  if(land>100){if(r.rules.exact){land=from;over=true}else land=100}const to=J[land]??land,via=J[land]==null?null:(J[land]>land?'ladder':'snake');
  const sixes=d===6?(r.state.sixes||0)+1:0,won=to===100,again=!won&&r.rules.six&&d===6&&sixes<3;
  const results=[...(p.state.results||[]),{d,from,land,to,via,over,auto}];p.state={pos:to,results};p.score=to;ch.push({table:'room_players',event:'UPDATE',row:p});
  const e=ev(db,r,u.id,p.seat,'roll',{dice:[d],from,land,to,via,over,again,won,sixes,auto,name:p.name},ch);
  if(won){r.status='finished';r.turn_seat=null;r.state={};r.turn_deadline=null;saveResult(db,r);ev(db,r,null,null,'finish',{},ch);if(r.match_id)matchFinished(db,r,ch);r.updated_at=new Date().toISOString();ch.push({table:'game_rooms',event:'UPDATE',row:r})}
  else if(again){r.state={sixes};r.turn_deadline=dl(r);r.updated_at=new Date().toISOString();ch.push({table:'game_rooms',event:'UPDATE',row:r})}else advance(db,r,ch);
  return{id:e.id,dice:[d],from,land,to,via,over,again,won,sixes,auto,seat:p.seat,name:p.name,user_id:u.id}},
 dice_roll(db,u,{p_room,_auto},ch){const r=db.rooms.find(x=>x.id===p_room);if(!r)throw 'Room not found';if(r.status!=='playing')throw 'The game is not running';const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p)throw 'You are not in this room';if(p.seat!==r.turn_seat)throw 'It is not your turn';
  const target=r.rules.results,so=r.state.so||0,dice=Array.from({length:r.rules.dice},die),chain=[...(r.state.chain||[]),dice],six=dice.every(v=>v===6);let results=(p.state.results||[]).slice(),outcome,value=null;
  // Same as 0012: the score to pass is the highest total of the players who rolled before (in a super over, the tied ones).
  const prior=db.players.filter(q=>q.room_id===p_room&&q.seat<p.seat&&(!so||r.state.tied.includes(q.seat))),chase=prior.length?Math.max(...prior.map(q=>q.score)):null;
  if(six&&chain.length>=3){outcome='cancel';value=0}else if(six)outcome='again';else{outcome='result';value=chain.flat().reduce((a,b)=>a+b,0)}
  let passed=false,end=false;
  if(outcome==='again'){r.state={...r.state,chain}}else{const {chain:_c,...rest}=r.state;results.push({rolls:chain,value,cancelled:outcome==='cancel',...(so?{so}:{})});p.state={results};p.score+=value;r.state=rest;ch.push({table:'room_players',event:'UPDATE',row:p});
   passed=chase!=null&&p.score>chase;end=so>0||passed||results.length>=target}
  const left=so?(end?0:1):Math.max(target-results.length,0);
  r.turn_deadline=dl(r);r.updated_at=now();ch.push({table:'game_rooms',event:'UPDATE',row:r});const auto=!!_auto;
  const data={dice,outcome,value,chain,done:results.length,target,name:p.name,auto,chase,score:p.score,passed,left,so};
  const e=ev(db,r,u.id,p.seat,'roll',data,ch);
  if(end)advance(db,r,ch);
  return{id:e.id,...data,seat:p.seat,user_id:u.id}}
};
function dfacts(game,rs){const x=game==='double_six'&&Array.isArray(rs)?rs.filter(r=>Array.isArray(r.rolls)):[],ok=x.filter(r=>!r.cancelled);
 return{best_result:ok.length?Math.max(...ok.map(r=>r.value)):0,longest_chain:ok.length?Math.max(...ok.map(r=>r.rolls.length)):0,chains:ok.filter(r=>r.rolls.length>1).length,cancels:x.filter(r=>r.cancelled).length}}
function host(db,u,id){const r=db.rooms.find(x=>x.id===id);if(!r)throw 'Room not found';if(r.host_id!==u.id)throw 'Only the host can do that';return r}
class Q{constructor(t){this.t=t;this.f=[];this.o=null;this.l=null;this.one=false;this.cols=''}
 select(c){this.cols=c||'';return this}eq(c,v){this.f.push([c,v]);return this}in(c,vs){this.f.push([c,vs,'in']);return this}order(c,o){this.o=[c,o&&o.ascending===false?-1:1];return this}limit(n){this.l=n;return this}maybeSingle(){this.one=true;return this}
 then(res,rej){return new Promise(r=>setTimeout(r,40)).then(()=>{const u=uid();if(!u)return{data:this.one?null:[],error:null};const db=load();
  const src={game_rooms:db.rooms,room_players:db.players,room_events:db.events,game_results:db.results||[],tournaments:db.tours,tournament_players:db.tplayers,tournament_matches:db.tmatches,friendships:db.friendships,game_invites:db.invites,room_messages:db.msgs||[],bot_settings:db.botset||[],season_rewards:db.seasons?db.seasons.rewards:undefined,season_config:db.seasons?[db.seasons.cfg]:undefined,bot_config:db.botcfg?[db.botcfg]:[]}[this.t];if(!src)return{data:null,error:{code:'42P01',message:'relation does not exist'}};const roomOf=x=>this.t==='game_rooms'?x.id:x.room_id;
  const vis=x=>this.t.startsWith('bot_')||this.t.startsWith('season_')?true:this.t==='friendships'?[x.requester_id,x.addressee_id].includes(u.id):this.t==='game_invites'?[x.from_id,x.to_id].includes(u.id):this.t==='game_results'?x.player_ids.includes(u.id):this.t==='tournaments'?tmember(db,x.id,u.id):this.t.startsWith('tournament_')?tmember(db,x.tournament_id,u.id):member(db,roomOf(x),u.id)||watcher(db,roomOf(x),u.id);
  let rows=src.filter(vis).filter(x=>this.f.every(([c,v,op])=>op==='in'?v.includes(x[c]):x[c]===v));
  if(this.o)rows.sort((a,b)=>(a[this.o[0]]>b[this.o[0]]?1:-1)*this.o[1]);if(this.l)rows=rows.slice(0,this.l);
  rows=rows.map(x=>{const y=JSON.parse(JSON.stringify(x));if(this.cols.includes('room_players(count)'))y.room_players=[{count:db.players.filter(p=>p.room_id===x.id).length}];if(this.cols.includes('tournament_players(count)'))y.tournament_players=[{count:db.tplayers.filter(p=>p.tournament_id===x.id).length}];return y});
  return{data:this.one?(rows[0]||null):rows,error:null}}).then(res,rej)}}
function client(){
 const ls=[];const sess=()=>{const u=uid();return u?{user:u,access_token:'x'}:null};
 const emit=(e)=>ls.forEach(f=>f(e,sess()));
 return{
  auth:{getSession:async()=>({data:{session:sess()}}),onAuthStateChange(f){ls.push(f);setTimeout(()=>f('INITIAL_SESSION',sess()));return{data:{subscription:{unsubscribe(){}}}}},
   async signInWithPassword({email,password}){await new Promise(r=>setTimeout(r,200));const db=load();const u=db.users.find(x=>x.email===email);if(!u||u.password!==password)return err('Invalid login credentials');const usr={id:u.id,email,user_metadata:{name:u.name}};sessionStorage.setItem('mockuser',JSON.stringify(usr));emit('SIGNED_IN');return{data:{user:usr,session:sess()},error:null}},
   // Email codes: any address gets a code; the right code is 123456 (or window.__otp). New addresses become players with no name yet.
   async signInWithOtp({email}){await new Promise(r=>setTimeout(r,200));if(window.__otpWait&&Date.now()-(window.__otpSent||0)<60e3)return err('For security purposes, you can only request this after 60 seconds.');window.__otpSent=Date.now();return{data:{user:null,session:null},error:null}},
   async verifyOtp({email,token,type}){await new Promise(r=>setTimeout(r,250));if(token!==(window.__otp||'123456'))return err('Token has expired or is invalid','otp_expired');
    if(type==='email_change'){const u=uid();if(!u||u.new_email!==email)return err('Token has expired or is invalid','otp_expired');u.email=email;delete u.new_email;u.is_anonymous=false;sessionStorage.setItem('mockuser',JSON.stringify(u));const db=load();const x=db.users.find(x=>x.id===u.id);if(x){x.email=email;x.guest=false}save(db,[]);emit('USER_UPDATED');return{data:{user:u,session:sess()},error:null}}
    const db=load();let u=db.users.find(x=>x.email===email);if(!u){u={id:uuid(),email,password:'',name:''};db.users.push(u);save(db,[])}
    const usr={id:u.id,email,user_metadata:u.name?{name:u.name}:{}};sessionStorage.setItem('mockuser',JSON.stringify(usr));emit('SIGNED_IN');return{data:{user:usr,session:sess()},error:null}},
   async signUp({email,password,options}){await new Promise(r=>setTimeout(r,200));const db=load();if(db.users.some(x=>x.email===email))return{data:{user:{identities:[]},session:null},error:null};const u={id:uuid(),email,password,name:options.data.name};db.users.push(u);save(db,[]);if(window.__confirmEmail)return{data:{user:{id:u.id,identities:[{}]},session:null},error:null};const usr={id:u.id,email,user_metadata:{name:u.name}};sessionStorage.setItem('mockuser',JSON.stringify(usr));emit('SIGNED_IN');return{data:{user:usr,session:sess()},error:null}},
   async signInAnonymously({options}={}){await new Promise(r=>setTimeout(r,150));if(window.__noGuests)return err('Anonymous sign-ins are disabled');const db=load();const name=(options&&options.data&&options.data.name)||'Guest';const u={id:uuid(),email:'',password:'',name,guest:true};db.users.push(u);save(db,[]);const usr={id:u.id,email:'',is_anonymous:true,user_metadata:{name}};sessionStorage.setItem('mockuser',JSON.stringify(usr));emit('SIGNED_IN');return{data:{user:usr,session:sess()},error:null}},
   // Plays a Google link straight away: the guest becomes a saved player with a Google email.
   async linkIdentity(){const u=uid();if(!u||!u.is_anonymous)return err('Not a guest');if(window.__googleTaken)return err('Identity is already linked to another user');u.is_anonymous=false;u.email='google.player@example.com';u.app_metadata={provider:'google'};u.user_metadata={...u.user_metadata,full_name:'Google Player'};sessionStorage.setItem('mockuser',JSON.stringify(u));emit('USER_UPDATED');setTimeout(()=>{location.hash='#/'},50);return{data:{},error:null}},
   async signInWithOAuth(){return err('Google sign-in is not part of the test server')},
   async getUser(){const u=uid();if(u&&u.new_email&&window.__linkOpened)await this.refreshSession();return{data:{user:uid()},error:null}},
   // A guest's email waits in new_email until the link is opened; refreshSession plays the opened link.
   async refreshSession(){const u=uid();if(u&&u.new_email&&window.__linkOpened!==false){u.email=u.new_email;delete u.new_email;u.is_anonymous=false;sessionStorage.setItem('mockuser',JSON.stringify(u));const db=load();const x=db.users.find(x=>x.id===u.id);if(x){x.email=u.email;x.guest=false}save(db,[]);emit('USER_UPDATED')}return{data:{session:sess()},error:null}},
   async signOut(){sessionStorage.removeItem('mockuser');emit('SIGNED_OUT');return{error:null}},
   async updateUser({data,email,password}={}){const u=uid();if(email){const db0=load();if(db0.users.some(x=>x.email===email&&x.id!==u.id))return err('A user with this email address has already been registered');u.new_email=email;if(window.__confirmEmailOff&&u.is_anonymous){u.email=email;delete u.new_email;u.is_anonymous=false}}if(password&&u.is_anonymous)return err('Confirm your email first');data=data||{};u.user_metadata={...u.user_metadata,...data};sessionStorage.setItem('mockuser',JSON.stringify(u));const db=load();const x=db.users.find(x=>x.id===u.id);if(x&&data.name)x.name=data.name;save(db,[]);emit('USER_UPDATED');return{data:{user:u},error:null}},
   async resetPasswordForEmail(){return{error:null}}},
  from:t=>new Q(t),
  storage:{from:()=>({
   async upload(path,blob){if(blob.size>524288)return err('The object exceeded the maximum allowed size');const url=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(blob)});const m=JSON.parse(localStorage.getItem('mockfiles')||'{}');m[path]=url;localStorage.setItem('mockfiles',JSON.stringify(m));return{data:{path},error:null}},
   getPublicUrl(path){const m=JSON.parse(localStorage.getItem('mockfiles')||'{}');return{data:{publicUrl:m[path]||'data:,'}}},
   async remove(paths){const m=JSON.parse(localStorage.getItem('mockfiles')||'{}');paths.forEach(x=>delete m[x]);localStorage.setItem('mockfiles',JSON.stringify(m));return{data:[],error:null}}})},
  rpc(n,a){const run=async()=>{await new Promise(r=>setTimeout(r,120));const u=uid();if(!u)return err('Sign in first');{const h=sessionStorage.getItem('mockhang');if(h&&new RegExp(h).test(n))await new Promise(()=>{});}{const f=sessionStorage.getItem('mockfail');if(f&&new RegExp(f).test(n))return err('Network request failed');}const db=load();const ch=[];if(!RPC[n])return{data:null,error:{message:'Could not find the function public.'+n,code:'PGRST202'}};try{const d=RPC[n](db,u,n==='dice_roll'?{p_room:a&&a.p_room}:a,ch);cleanInvites(db,ch);save(db,ch);return{data:d,error:null}}catch(e){if(e&&e.code)return{data:null,error:e};return err(String(e))}};
   // Like supabase-js: nothing is sent until the call is awaited or .then() is called.
   let pr=null;return{then(res,rej){pr=pr||run();return pr.then(res,rej)}}},
  channel(name){const c={name,ls:[],on(type,filter,cb){this.ls.push({type,filter,cb});return this},subscribe(cb){chans.push(this);setTimeout(()=>cb&&cb('SUBSCRIBED'),20);if(this.ls.some(l=>l.type==='presence'))setTimeout(presSync,40);return this},
   async track(meta){const u=uid();if(!u)return;presSet(name,u.id,meta||{})},presenceState:()=>pres(name),send(m){localStorage.setItem('mockbc',JSON.stringify({name,event:m.event,payload:m.payload,n:Math.random()}))}};return c},
  removeChannel(c){const i=chans.indexOf(c);if(i>=0)chans.splice(i,1);const u=uid();if(u&&(pres(c.name)[u.id]))presSet(c.name,u.id,null)}
 }}
window.supabase={createClient:()=>client()};
})();
