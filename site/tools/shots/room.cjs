// Makes a room with sample players and starts the game.
const L=require('./lib.cjs');const {sql,rpc}=L;const U=L.users();
const G=exports;G.U=U;
G.room=async(game,name,rules,ids,{start=true}={})=>{sql(`delete from game_rooms where host_id='${U[ids[0]].id}' and created_at<now()-interval '100 seconds'`);
 const c=await rpc(U[ids[0]],'room_create',{p_game:game,p_name:name,p_rules:rules});const code=typeof c==='string'?c:c.code||c[0]?.code||c;
 for(const i of ids.slice(1))await rpc(U[i],'room_join',{p_code:code,p_games:['ludo','kat','carrom','snakes','double_six','tic_tac_toe','rung','call_break','bluff']});
 const id=sql(`select id from game_rooms where code='${code}'`);const r={id,code};
 if(start){await rpc(U[ids[0]],'room_start',{p_room:id});for(const i of ids)await rpc(U[i],'room_loaded',{p_room:id})}
 return r};
