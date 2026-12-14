// In-browser stand-in for Supabase used only for UI tests. Mirrors the SQL functions' rules.
(function(){
const K='mockdb';
const load=()=>JSON.parse(localStorage.getItem(K)||'{"users":[],"rooms":[],"players":[],"events":[],"seq":1}');
const save=(db,changes)=>{localStorage.setItem(K,JSON.stringify(db));localStorage.setItem('mockchg',JSON.stringify({changes,n:Math.random()}));fire(changes)};
const chans=[];
function fire(changes){for(const c of changes){for(const ch of chans){for(const l of ch.ls){if(l.type!=='postgres_changes')continue;const f=l.filter;if(f.table!==c.table)continue;if(f.event!=='*'&&f.event!==c.event)continue;if(f.filter){const [col,v]=f.filter.split('=eq.');if(String(c.row[col])!==v)continue}setTimeout(()=>l.cb({new:c.row,eventType:c.event}),30)}}}}
window.addEventListener('storage',e=>{if(e.key==='mockchg'&&e.newValue)fire(JSON.parse(e.newValue).changes);if(e.key==='mockbc'&&e.newValue){const m=JSON.parse(e.newValue);for(const ch of chans)if(ch.name===m.name)for(const l of ch.ls)if(l.type==='broadcast'&&l.filter.event===m.event)l.cb({payload:m.payload})}});
const uid=()=>{const s=sessionStorage.getItem('mockuser');return s?JSON.parse(s):null};
const uuid=()=>crypto.randomUUID();
const err=m=>({data:null,error:{message:m}});
window.__force=window.__force||[];
const die=()=>window.__force.length?window.__force.shift():1+Math.floor(Math.random()*6);
function member(db,room,u){return db.players.some(p=>p.room_id===room&&p.user_id===u)}
function pname(u){return (u.user_metadata.name||u.email.split('@')[0]).slice(0,24)}
function clean(r){const d=r.dice??2,n=r.results??5;if(![1,2].includes(d))throw 'Choose 1 or 2 dice';if(n<1||n>50)throw 'Results must be between 1 and 50';return{dice:d,results:n}}
function advance(db,room,ch){const nx=db.players.filter(p=>p.room_id===room.id&&p.seat>room.turn_seat).map(p=>p.seat).sort((a,b)=>a-b)[0];
 if(nx==null){room.status='finished';room.turn_seat=null;room.state={};saveResult(db,room);ev(db,room,null,null,'finish',{},ch)}else{room.turn_seat=nx;room.state={}}room.updated_at=new Date().toISOString();ch.push({table:'game_rooms',event:'UPDATE',row:room})}
function saveResult(db,room){const ps=db.players.filter(p=>p.room_id===room.id);if(!ps.length)return;const rk=p=>1+ps.filter(q=>q.score>p.score).length;
 const start=db.events.filter(e=>e.room_id===room.id&&e.round===room.round&&e.kind==='start').pop();
 const players=ps.map(p=>({user_id:p.user_id,name:p.name,seat:p.seat,score:p.score,rank:rk(p),results:p.state.results||[]})).sort((a,b)=>a.rank-b.rank||a.seat-b.seat);
 db.results=db.results||[];db.results.push({id:crypto.randomUUID(),room_id:room.id,room_code:room.code,room_name:room.name,game:room.game,round:room.round,rules:room.rules,players,player_ids:ps.map(p=>p.user_id),winner_names:players.filter(p=>p.rank===1).sort((a,b)=>a.seat-b.seat).map(p=>p.name),top_score:Math.max(...ps.map(p=>p.score)),started_at:start?start.created_at:null,finished_at:new Date().toISOString()})}
function ev(db,room,u,seat,kind,data,ch){const e={id:db.seq++,room_id:room.id,user_id:u,seat,round:room.round,kind,data,created_at:new Date().toISOString()};db.events.push(e);ch.push({table:'room_events',event:'INSERT',row:e});return e}
const RPC={
 room_create(db,u,{p_game,p_name,p_rules},ch){const rules=clean(p_rules);let code;do{code=Array.from({length:6},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random()*32)]).join('')}while(db.rooms.some(r=>r.code===code));
  const room={id:uuid(),code,game:p_game,name:(p_name||'').trim().slice(0,40)||'Game room',host_id:u.id,rules,status:'lobby',turn_seat:null,state:{},round:0,max_players:8,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
  db.rooms.push(room);db.players.push({room_id:room.id,user_id:u.id,name:pname(u),seat:0,score:0,state:{},joined_at:new Date().toISOString()});ch.push({table:'game_rooms',event:'INSERT',row:room});return code},
 room_preview(db,u,{p_code}){const r=db.rooms.find(r=>r.code===p_code.trim().toUpperCase());if(!r)return null;const ps=db.players.filter(p=>p.room_id===r.id);
  return{code:r.code,game:r.game,name:r.name,rules:r.rules,status:r.status,max_players:r.max_players,players:ps.length,host:(ps.find(p=>p.user_id===r.host_id)||{}).name,member:ps.some(p=>p.user_id===u.id)}},
 room_join(db,u,{p_code},ch){const r=db.rooms.find(r=>r.code===p_code.trim().toUpperCase());if(!r)throw 'Room not found. Check the code.';if(member(db,r.id,u.id))return r.code;if(r.status!=='lobby')throw 'This game has already started. Ask the host to open the lobby again.';
  const ps=db.players.filter(p=>p.room_id===r.id);if(ps.length>=r.max_players)throw 'This room is full';const seat=Math.max(-1,...ps.map(p=>p.seat))+1;const p={room_id:r.id,user_id:u.id,name:pname(u),seat,score:0,state:{},joined_at:new Date().toISOString()};db.players.push(p);
  ch.push({table:'room_players',event:'INSERT',row:p});ev(db,r,u.id,seat,'join',{},ch);r.updated_at=new Date().toISOString();ch.push({table:'game_rooms',event:'UPDATE',row:r});return r.code},
 room_leave(db,u,{p_room},ch){const r=db.rooms.find(r=>r.id===p_room);if(!r)return null;const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p)return null;
  if(r.host_id===u.id){(db.results||[]).forEach(g=>{if(g.room_id===p_room)g.room_id=null});db.rooms=db.rooms.filter(x=>x.id!==p_room);db.players=db.players.filter(x=>x.room_id!==p_room);db.events=db.events.filter(x=>x.room_id!==p_room);return null}
  if(r.status==='playing'&&r.turn_seat===p.seat)advance(db,r,ch);db.players=db.players.filter(x=>x!==p);ev(db,r,null,p.seat,'leave',{name:p.name},ch);ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_update_rules(db,u,{p_room,p_rules},ch){const r=host(db,u,p_room);if(r.status==='playing')throw 'Rules can only change between games';r.rules=clean(p_rules);ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_start(db,u,{p_room},ch){const r=host(db,u,p_room);if(r.status==='playing')throw 'The game is already running';db.players.filter(p=>p.room_id===p_room).forEach(p=>{p.score=0;p.state={}});
  r.status='playing';r.round++;r.state={};r.turn_seat=Math.min(...db.players.filter(p=>p.room_id===p_room).map(p=>p.seat));ev(db,r,null,null,'start',{},ch);ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_reopen(db,u,{p_room},ch){const r=host(db,u,p_room);db.players.filter(p=>p.room_id===p_room).forEach(p=>{p.score=0;p.state={}});r.status='lobby';r.turn_seat=null;r.state={};ch.push({table:'game_rooms',event:'UPDATE',row:r});return null},
 room_skip_turn(db,u,{p_room},ch){const r=host(db,u,p_room);if(r.status!=='playing')throw 'The game is not running';ev(db,r,null,r.turn_seat,'skip',{},ch);advance(db,r,ch);return null},
 leaderboard(db,u,{p_game,p_since,p_scope}){const gs=(db.results||[]).filter(g=>g.game===p_game&&g.players.length>=2&&(!p_since||g.finished_at>=p_since)&&(p_scope!=='mine'||g.player_ids.includes(u.id)));const m={};
  for(const g of gs)for(const p of g.players){const r=m[p.user_id]=m[p.user_id]||{name:p.name,games:0,wins:0,best:0,sum:0,points:0,last_played:g.finished_at,is_me:p.user_id===u.id};r.games++;if(p.rank===1)r.wins++;r.best=Math.max(r.best,p.score);r.points+=p.score;r.name=p.name;r.last_played=g.finished_at}
  return Object.values(m).map(r=>({...r,avg_score:(r.points/r.games).toFixed(1)})).sort((a,b)=>b.wins-a.wins||b.avg_score-a.avg_score)},
 dice_roll(db,u,{p_room},ch){const r=db.rooms.find(x=>x.id===p_room);if(!r)throw 'Room not found';if(r.status!=='playing')throw 'The game is not running';const p=db.players.find(x=>x.room_id===p_room&&x.user_id===u.id);if(!p)throw 'You are not in this room';if(p.seat!==r.turn_seat)throw 'It is not your turn';
  const target=r.rules.results,dice=Array.from({length:r.rules.dice},die),chain=[...(r.state.chain||[]),dice],six=dice.every(v=>v===6);let results=(p.state.results||[]).slice(),outcome,value=null;
  if(six&&chain.length>=3){outcome='cancel';value=0}else if(six)outcome='again';else{outcome='result';value=chain.flat().reduce((a,b)=>a+b,0)}
  if(outcome==='again'){r.state={chain}}else{results.push({rolls:chain,value,cancelled:outcome==='cancel'});p.state={results};p.score+=value;r.state={};ch.push({table:'room_players',event:'UPDATE',row:p})}
  ch.push({table:'game_rooms',event:'UPDATE',row:r});
  const e=ev(db,r,u.id,p.seat,'roll',{dice,outcome,value,chain,done:results.length,target,name:p.name},ch);
  if(outcome!=='again'&&results.length>=target)advance(db,r,ch);
  return{id:e.id,dice,outcome,value,chain,done:results.length,target}}
};
function host(db,u,id){const r=db.rooms.find(x=>x.id===id);if(!r)throw 'Room not found';if(r.host_id!==u.id)throw 'Only the host can do that';return r}
class Q{constructor(t){this.t=t;this.f=[];this.o=null;this.l=null;this.one=false;this.cols=''}
 select(c){this.cols=c||'';return this}eq(c,v){this.f.push([c,v]);return this}in(c,vs){this.f.push([c,vs,'in']);return this}order(c,o){this.o=[c,o&&o.ascending===false?-1:1];return this}limit(n){this.l=n;return this}maybeSingle(){this.one=true;return this}
 then(res,rej){return new Promise(r=>setTimeout(r,40)).then(()=>{const u=uid();if(!u)return{data:this.one?null:[],error:null};const db=load();
  const src={game_rooms:db.rooms,room_players:db.players,room_events:db.events,game_results:db.results||[]}[this.t];const roomOf=x=>this.t==='game_rooms'?x.id:x.room_id;
  let rows=src.filter(x=>this.t==='game_results'?x.player_ids.includes(u.id):member(db,roomOf(x),u.id)).filter(x=>this.f.every(([c,v,op])=>op==='in'?v.includes(x[c]):x[c]===v));
  if(this.o)rows.sort((a,b)=>(a[this.o[0]]>b[this.o[0]]?1:-1)*this.o[1]);if(this.l)rows=rows.slice(0,this.l);
  rows=rows.map(x=>{const y=JSON.parse(JSON.stringify(x));if(this.cols.includes('room_players(count)'))y.room_players=[{count:db.players.filter(p=>p.room_id===x.id).length}];return y});
  return{data:this.one?(rows[0]||null):rows,error:null}}).then(res,rej)}}
function client(){
 const ls=[];const sess=()=>{const u=uid();return u?{user:u,access_token:'x'}:null};
 const emit=(e)=>ls.forEach(f=>f(e,sess()));
 return{
  auth:{getSession:async()=>({data:{session:sess()}}),onAuthStateChange(f){ls.push(f);setTimeout(()=>f('INITIAL_SESSION',sess()));return{data:{subscription:{unsubscribe(){}}}}},
   async signInWithPassword({email,password}){await new Promise(r=>setTimeout(r,200));const db=load();const u=db.users.find(x=>x.email===email);if(!u||u.password!==password)return err('Invalid login credentials');const usr={id:u.id,email,user_metadata:{name:u.name}};sessionStorage.setItem('mockuser',JSON.stringify(usr));emit('SIGNED_IN');return{data:{user:usr,session:sess()},error:null}},
   async signUp({email,password,options}){await new Promise(r=>setTimeout(r,200));const db=load();if(db.users.some(x=>x.email===email))return{data:{user:{identities:[]},session:null},error:null};const u={id:uuid(),email,password,name:options.data.name};db.users.push(u);save(db,[]);if(window.__confirmEmail)return{data:{user:{id:u.id,identities:[{}]},session:null},error:null};const usr={id:u.id,email,user_metadata:{name:u.name}};sessionStorage.setItem('mockuser',JSON.stringify(usr));emit('SIGNED_IN');return{data:{user:usr,session:sess()},error:null}},
   async signOut(){sessionStorage.removeItem('mockuser');emit('SIGNED_OUT');return{error:null}},
   async updateUser({data}){const u=uid();u.user_metadata={...u.user_metadata,...data};sessionStorage.setItem('mockuser',JSON.stringify(u));const db=load();const x=db.users.find(x=>x.id===u.id);if(x&&data.name)x.name=data.name;save(db,[]);emit('USER_UPDATED');return{data:{user:u},error:null}},
   async resetPasswordForEmail(){return{error:null}}},
  from:t=>new Q(t),
  async rpc(n,a){await new Promise(r=>setTimeout(r,120));const u=uid();if(!u)return err('Sign in first');const db=load();const ch=[];try{const d=RPC[n](db,u,a,ch);save(db,ch);return{data:d,error:null}}catch(e){return err(String(e))}},
  channel(name){const c={name,ls:[],on(type,filter,cb){this.ls.push({type,filter,cb});return this},subscribe(cb){chans.push(this);setTimeout(()=>cb&&cb('SUBSCRIBED'),20);return this},send(m){localStorage.setItem('mockbc',JSON.stringify({name,event:m.event,payload:m.payload,n:Math.random()}))}};return c},
  removeChannel(c){const i=chans.indexOf(c);if(i>=0)chans.splice(i,1)}
 }}
window.supabase={createClient:()=>client()};
})();
