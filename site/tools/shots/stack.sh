#!/bin/bash
# A database, sign-in, API and live updates on this machine, with every migration and the sample players.
# Needs Docker, psql is inside the image. WORK is a folder for throwaway files.
set -e
cd "$(dirname "$0")"; export WORK=${WORK:-/tmp/site-shots}; mkdir -p "$WORK"
S=super-secret-jwt-token-with-at-least-32-characters-long
docker network create gn >/dev/null 2>&1 || true
docker rm -f gndb gnauth gnrest gnrt >/dev/null 2>&1 || true
docker run -d --name gndb --network gn -p 54322:5432 -e POSTGRES_PASSWORD=postgres -e JWT_SECRET=$S -e JWT_EXP=360000 supabase/postgres:17.12.0.013 postgres -c config_file=/etc/postgresql/postgresql.conf -c log_min_messages=fatal >/dev/null
for i in $(seq 40); do docker exec gndb pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done; sleep 3
P="docker exec -i -e PGPASSWORD=postgres gndb psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -q -d postgres"
$P -U supabase_admin <<'Q'
alter user supabase_auth_admin with password 'postgres'; alter user authenticator with password 'postgres'; alter user supabase_storage_admin with password 'postgres';
create schema if not exists _realtime; alter schema _realtime owner to supabase_admin;
create schema if not exists realtime; grant usage on schema realtime to postgres, anon, authenticated, service_role;
Q
docker run -d --name gnauth --network gn -p 9999:9999 -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://localhost:54321/auth/v1 -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:postgres@gndb:5432/postgres" -e GOTRUE_SITE_URL=http://localhost -e GOTRUE_JWT_SECRET=$S -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_JWT_EXP=360000 -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true -e GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED=true -e GOTRUE_RATE_LIMIT_TOKEN_REFRESH=9999 supabase/gotrue:v2.200.0 >/dev/null
docker run -d --name gnrest --network gn -p 3001:3000 -e PGRST_DB_URI="postgres://authenticator:postgres@gndb:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_EXTRA_SEARCH_PATH=public,extensions -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET=$S postgrest/postgrest:v16.8 >/dev/null
docker run -d --name gnrt --network gn -p 4000:4000 -e PORT=4000 -e DB_HOST=gndb -e DB_PORT=5432 -e DB_USER=supabase_admin -e DB_PASSWORD=postgres -e DB_NAME=postgres -e DB_AFTER_CONNECT_QUERY="SET search_path TO _realtime" -e DB_ENC_KEY=supabaserealtime -e API_JWT_SECRET=$S -e METRICS_JWT_SECRET=$S -e SECRET_KEY_BASE=UpNVntn3cDxHJpq99YMc1T1AQgQpc8kfYTuRgBiYa15BLrx8etQoXz3gZv1/u2oq -e ERL_AFLAGS="-proto_dist inet_tcp" -e DNS_NODES="''" -e RLIMIT_NOFILE=10000 -e APP_NAME=realtime -e SEED_SELF_HOST=true -e SELF_HOST_TENANT_NAME=realtime-dev -e RUN_JANITOR=false supabase/realtime:v2.196.0 >/dev/null
sleep 8
P="docker exec -i -e PGPASSWORD=postgres gndb psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -q -d postgres"
$P -U supabase_admin <<'Q' 2>&1 | { grep -v NOTICE || true; }
create schema if not exists storage; grant usage on schema storage to postgres, anon, authenticated, service_role;
create table if not exists storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz default now());
create table if not exists storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
alter table storage.objects owner to postgres; alter table storage.buckets owner to postgres; grant all on all tables in schema storage to postgres, service_role;
do $$ begin create publication supabase_realtime; exception when duplicate_object then null; end $$;
alter publication supabase_realtime owner to postgres;
Q
for f in ../../../supabase/migrations/*.sql; do $P -U postgres < $f > $WORK/m.log 2>&1 || { echo "FAIL $f"; grep ERROR -A3 $WORK/m.log; exit 1; }; done

$P -U postgres -c "notify pgrst, 'reload schema'"
[ -f "$WORK/k.pem" ] || openssl req -x509 -newkey rsa:2048 -nodes -keyout "$WORK/k.pem" -out "$WORK/c.pem" -days 30 -subj /CN=local 2>/dev/null
nohup node gateway.cjs > "$WORK/gateway.log" 2>&1 &
nohup node front.cjs > "$WORK/front.log" 2>&1 &
sleep 2; node rig.cjs; node seed.cjs
