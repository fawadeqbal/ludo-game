// The sample database rolls the dice a photo asks for, and its timed jobs are off.
const {sql}=require('./lib.cjs');
sql(`select cron.unschedule(jobname) from cron.job;
create table if not exists private.rig(id serial primary key, d int); create or replace function private.die() returns int language plpgsql security definer set search_path='' as $$ declare v int; begin delete from private.rig where id=(select min(id) from private.rig) returning d into v; return coalesce(v,1+floor(random()*6)::int); end $$;
do $do$ declare f record; begin for f in select oid from pg_proc where proname in ('roll_for','snakes_roll_for','ludo_roll_for','lucky_start','lucky_reroll') loop
 execute replace(replace(pg_get_functiondef(f.oid),'1 + floor(random() * 6)::int','private.die()'),'1 + floor(random() * 6)','private.die()'); end loop; end $do$;`);
