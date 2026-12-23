// Eight sample players with games, a club, friends and four tournaments.
const L=require('./lib.cjs'),fs=require('fs');const {sql,post,rpc}=L;
const N=['Ali','Sara','Omar','Hina','Bilal','Zara','Usman','Ayesha'];
(async()=>{
 L.adm(`set session_replication_role=replica; do $$ declare t text; begin for t in select tablename from pg_tables where schemaname='public' loop
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name in('user_id','host_id','owner_id','club_id','player_ids','requester_id','to_id','tournament_id')) and t not in('bot_settings') then execute format('delete from public.%I',t); end if; end loop; end $$;
  delete from auth.users where email like '%@example.com'; delete from auth.identities; delete from auth.sessions; delete from auth.refresh_tokens;`);
 const U=[];
 for(const n of N){const c={email:n.toLowerCase()+'@example.com',password:'sample-player-1'};
  const u=await post('/auth/v1/admin/users',{...c,email_confirm:true,user_metadata:{name:n}});
  const s=await post('/auth/v1/token?grant_type=password',c);U.push({n,id:u.id,s});
  await rpc({s},'my_progress');}
 fs.writeFileSync(process.env.WORK+'/users.json',JSON.stringify(U));
 const q=x=>"'"+String(typeof x==='object'?JSON.stringify(x):x).replace(/'/g,"''")+"'";
 let r=7;const rnd=()=>(r=(r*16807)%2147483647)/2147483647,int=(a,b)=>a+Math.floor(rnd()*(b-a+1));
 let o='';
 const codes=['GAME24','SARA77','OMAR42','HINA88','BLAL33','ZARA55','USMN66','AYSH99'];
 U.forEach((u,i)=>{o+=`insert into profiles(user_id,name,friend_code) values('${u.id}','${u.n}','${codes[i]}') on conflict(user_id) do update set name=excluded.name,friend_code=excluded.friend_code,created_at=now()-interval '80 days';
 update player_progress set coins=${i?42000-i*3100:128500},gems=${i?40:340},streak=4,best_streak=9,last_claim=private.today()-1,bonus_xp=${i?200:460},frame='${['gold','silver','none','fire','ice','rainbow','none','neon'][i]}',owned=array(select distinct unnest(owned||array['dice:ruby','dice:gold','theme:ocean','theme:wood','frame:fire','frame:gold','dice:mughal','frame:mughal','theme:mughal'])) where user_id='${u.id}';\n`;
  if(i)o+=`insert into friendships(requester_id,addressee_id,status,created_at,responded_at) values('${u.id}','${U[0].id}','accepted',now()-interval '9 days',now()-interval '8 days');\n`;
  o+=`insert into rank_points(season,user_id,name,points,games,wins,best) values(to_char(now(),'YYYY-MM'),'${u.id}','${u.n}',${[865,940,610,1240,330,455,215,120][i]},${40-i*3},${24-i*2},${[865,940,610,1240,330,455,215,120][i]});\n`;});
 for(const[k,v]of Object.entries({dice_reroll:4,boost:2,box_lucky:2,box_gold:1,freeze:1}))o+=`insert into player_items(user_id,item,qty) values('${U[0].id}','${k}',${v}) on conflict do nothing;\n`;
 const G=['ludo','carrom','double_six','snakes','ludo','kat','double_six','carrom'];
 const RN={ludo:'Ludo after dinner',carrom:'Carrom evening',double_six:'Friday dice night',snakes:'Family race',kat:'Kat with chai'};
 for(let g=0;g<48;g++){const game=G[g%8],two=game==='kat'||game==='carrom';
  const oth=U.slice(1).map(u=>[rnd(),u]).sort((a,b)=>a[0]-b[0]).slice(0,two?1:int(1,3)).map(x=>x[1]);
  const ps=[U[0],...oth].map((u,seat)=>({user_id:u.id,name:u.n,seat,score:game==='kat'?0:game==='snakes'?int(40,97):game==='carrom'?int(3,9):game==='ludo'?int(40,85):int(28,62)+(seat?0:8),results:[]}));
  const w=game==='double_six'?ps.slice().sort((a,b)=>b.score-a.score)[0]:ps[rnd()<.64?0:1];
  if(game==='snakes'||game==='ludo')w.score=100;if(game==='kat')w.score=2;if(game==='carrom')w.score=12;
  ps.sort((a,b)=>b.score-a.score).forEach(p=>p.rank=1+ps.filter(z=>z.score>p.score).length);
  const coins=g%3===0&&ps.length===2,rules=game==='double_six'?{dice:2,results:5,timer:15}:game==='ludo'?{teams:false,pieces:4,timer:15}:{};
  const ago=`now()-interval '${Math.round(g*13.2*60+70)} minutes'`;
  o+=`insert into game_results(room_code,room_name,game,round,rules,players,player_ids,winner_names,top_score,started_at,finished_at,mode,stake) values('GN7K2P','${RN[game]}','${game}',1,${q(rules)},${q(ps)},array[${ps.map(p=>`'${p.user_id}'`)}]::uuid[],array['${w.name}'],${ps[0].score},${ago}-interval '14 minutes',${ago},'${coins?'coins':'friendly'}',${coins?5000:0});\n`;}
 // clubs
 for(const[c,name,tag,em,own,mem]of[['CLUB24','Lahore Lions','LION','lion',0,[1,2,3,5]],['EAGLE7','Night Eagles','NITE','eagle',4,[6,7]]]){
  o+=`with c as(insert into clubs(code,name,tag,emblem,owner_id,created_at) values('${c}','${name}','${tag}','${em}','${U[own].id}',now()-interval '40 days') returning id) insert into club_members(club_id,user_id,name,role) select id,x.u::uuid,x.n,x.r from c,(values ${[own,...mem].map(i=>`('${U[i].id}','${U[i].n}','${i===own?'owner':'member'}')`)}) x(u,n,r);\n`;
  [own,...mem].forEach((i,k)=>o+=`insert into club_points(month,club_id,user_id,points,games,wins) select to_char(now(),'YYYY-MM'),id,'${U[i].id}',${[62,48,37,29,18][k]-(own?20:0)},${26-k*3},${17-k*3} from clubs where code='${c}';\n`);}

 const now="now()";const tour=(id,code,name,x)=>{const t={game:'carrom',status:'playing',rounds:3,format:'knockout',fee:0,pot:0,champ:null,max:8,n:8,...x};
  o+=`insert into tournaments(id,code,name,game,rules,host_id,status,max_players,rounds,champion_id,champion_name,created_at,started_at,finished_at,updated_at,format,entry_fee,pot,is_public) values('${id}','${code}','${name}','${t.game}',private.clean_rules('${t.game}','{}'),'${U[t.host||0].id}','${t.status}',${t.max},${t.rounds},${t.champ==null?'null,null':`'${U[t.champ].id}','${U[t.champ].n}'`},now()-interval '1 day',${t.status==='registration'?'null':"now()-interval '20 hours'"},${t.champ==null?'null':"now()-interval '1 minute'"},now(),'${t.format}',${t.fee},${t.pot},true);\n`;
  t.who.forEach(([i,out])=>o+=`insert into tournament_players(tournament_id,user_id,name,out_round,joined_at,paid) values('${id}','${U[i].id}','${U[i].n}',${out??'null'},now()-interval '1 day',${t.fee});\n`)};
 const mt=(id,round,slot,a,b,sa,sb,st='done')=>o+=`insert into tournament_matches(tournament_id,round,slot,p1_id,p1_name,p2_id,p2_name,p1_score,p2_score,winner_id,winner_name,status,replays,walkover,updated_at) values('${id}',${round},${slot},'${U[a].id}','${U[a].n}','${U[b].id}','${U[b].n}',${st==='done'?`${sa},${sb},'${U[sa>sb?a:b].id}','${U[sa>sb?a:b].n}'`:'null,null,null,null'},'${st}',0,false,now()-interval '1 hour');\n`;
 const c1='11111111-0000-4000-8000-000000000001',c2='11111111-0000-4000-8000-000000000002',c3='11111111-0000-4000-8000-000000000003',c4='11111111-0000-4000-8000-000000000004';
 tour(c1,'CUP247','Friday Night Cup',{who:[[0],[1],[2,1],[3,2],[4,1],[5,2],[6,1],[7,1]]});
 [[1,0,0,2,12,7],[1,1,3,4,12,9],[1,2,1,6,12,4],[1,3,5,7,12,10],[2,0,0,3,12,8],[2,1,1,5,12,6]].forEach(m=>mt(c1,...m));mt(c1,3,0,0,1,0,0,'ready');
 tour(c2,'WINNER','Winter Family Cup',{rounds:2,max:4,status:'finished',champ:0,fee:100,pot:400,who:[[0],[1,2],[2,1],[5,1]]});mt(c2,1,0,0,2,12,8);mt(c2,1,1,1,5,12,9);mt(c2,2,0,0,1,12,9);
 tour(c3,'OPEN24','Office Cup',{game:'double_six',status:'registration',rounds:'null',max:16,host:2,who:[[2],[1],[3],[0],[4],[5],[7]]});
 tour(c4,'LEAGUE','Cousins League',{game:'kat',format:'league',rounds:6,max:4,host:3,who:[[3],[0],[1],[6]]});
 [[1,0,3,0,0,2],[1,1,1,6,2,0],[2,0,3,1,2,0],[2,1,0,6,2,0],[3,0,3,6,2,0],[3,1,0,1,0,2]].forEach(m=>mt(c4,...m));[[4,0,0,3],[4,1,6,1],[5,0,1,3],[5,1,6,0],[6,0,6,3],[6,1,1,0]].forEach(([r,s,a,b])=>mt(c4,r,s,a,b,0,0,'ready'));
 o+=`insert into calendar_claims(user_id,month,claims,last_claim) values('${U[0].id}',to_char(private.today(),'YYYY-MM'),16,private.today()-1);\n`;

 L.adm('set session_replication_role=replica;\n'+o);
 console.log(sql('select count(*) from game_results; select name,friend_code from profiles')||'ok');
})().catch(e=>{console.error(String(e).slice(0,1500));process.exit(1)});
