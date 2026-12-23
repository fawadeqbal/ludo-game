// Stands in for Supabase's gateway in front of the local sign-in, API and live updates (see stack.sh).
const http=require('http'),net=require('net'),crypto=require('crypto');
// The well-known secret of a local Supabase, not a real one.
const S='super-secret-jwt-token-with-at-least-32-characters-long';
const b=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt=(role)=>{const p=b({alg:'HS256',typ:'JWT'})+'.'+b({role,iss:'supabase',iat:1700000000,exp:2100000000});return p+'.'+crypto.createHmac('sha256',S).update(p).digest('base64url')};
const ANON=jwt('anon'),SERVICE=jwt('service_role');module.exports={ANON,SERVICE};
if(require.main===module){
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*, authorization','access-control-allow-methods':'*','access-control-expose-headers':'*','cross-origin-resource-policy':'cross-origin'};
const s=http.createServer((q,r)=>{
 if(q.method==='OPTIONS'){r.writeHead(204,{...cors,'access-control-allow-headers':q.headers['access-control-request-headers']||'*'});return r.end()}
 const m=q.url.match(/^\/(auth|rest)\/v1(\/.*)$/);
 if(!m){r.writeHead(q.url.startsWith('/functions')?200:404,cors);return r.end('{}')}
 const h={...q.headers};delete h.host;let a=(h.authorization||'').replace('Bearer ','');
 if(a.split('.').length!==3)h.authorization='Bearer '+ANON;h.apikey=ANON;
 const p=http.request({port:m[1]==='auth'?9999:3001,path:m[2],method:q.method,headers:h},u=>{const o={...u.headers,...cors};r.writeHead(u.statusCode,o);if(u.statusCode>=400){let t='';u.on('data',d=>t+=d);u.on('end',()=>console.log(q.method,q.url.slice(0,90),u.statusCode,t.slice(0,200)))}u.pipe(r)});
 p.on('error',e=>{r.writeHead(502,cors);r.end(String(e))});q.pipe(p)});
s.on('upgrade',(q,c,head)=>{const u=new URL(q.url,'http://x');u.searchParams.set('apikey',ANON);
 const o=net.connect(4000,'127.0.0.1',()=>{let t=`GET ${u.pathname.replace('/realtime/v1','/socket')}?${u.searchParams} HTTP/1.1\r\nHost: realtime-dev.x\r\n`;for(const[k,v]of Object.entries(q.headers))if(k!=='host')t+=`${k}: ${v}\r\n`;o.write(t+'\r\n');o.write(head);o.pipe(c);c.pipe(o)});
 o.on('error',()=>c.destroy());c.on('error',()=>o.destroy())});
s.listen(54321,()=>console.log('gw'));}
