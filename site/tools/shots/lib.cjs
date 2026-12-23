const WORK=process.env.WORK;
const {SERVICE,ANON}=require('./gateway.cjs');const {execFileSync}=require('child_process');const fs=require('fs');
const URL_='http://localhost:54321';
exports.sql=q=>execFileSync('docker',['exec','-i','-e','PGPASSWORD=postgres','gndb','psql','-h','127.0.0.1','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-qAt'],{input:q,encoding:'utf8',maxBuffer:1e8}).trim();
exports.adm=q=>execFileSync('docker',['exec','-i','-e','PGPASSWORD=postgres','gndb','psql','-h','127.0.0.1','-U','supabase_admin','-d','postgres','-v','ON_ERROR_STOP=1','-qAt'],{input:q,encoding:'utf8'}).trim();
exports.post=async(p,b,t)=>{const r=await fetch(URL_+p,{method:'POST',headers:{apikey:ANON,authorization:'Bearer '+(t||SERVICE),'content-type':'application/json'},body:JSON.stringify(b)});const x=await r.text();if(!r.ok)throw Error(p+' '+r.status+' '+x+' '+JSON.stringify(b));return x?JSON.parse(x):null};
exports.users=()=>JSON.parse(fs.readFileSync(WORK+'/users.json'));
exports.rpc=(u,f,b={})=>exports.post('/rest/v1/rpc/'+f,b,u.s.access_token);
