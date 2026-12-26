// Both names on one local port: the app's files, and the sample backend.
const https=require('https'),http=require('http'),net=require('net'),fs=require('fs'),path=require('path'),{execFile}=require('child_process');
const HOST='https://game-night-web-test.vercel.app',C=process.env.WORK+'/app';fs.mkdirSync(C,{recursive:true});
const fl={};const get=p=>fl[p]||=new Promise(ok=>{const f=path.join(C,encodeURIComponent(p)),h=f+'.h';if(fs.existsSync(h))return ok(f);execFile('curl',['-s','--compressed','-m','60','-D',h+'.t','-o',f,HOST+p],e=>{if(e){console.log('ERR',p);delete fl[p];return ok(null)}fs.renameSync(h+'.t',h);ok(f)})});
const s=https.createServer({key:fs.readFileSync(process.env.WORK+'/k.pem'),cert:fs.readFileSync(process.env.WORK+'/c.pem')},async(q,r)=>{
 if(q.headers.host.includes('supabase')){ if(q.url.startsWith('/storage')){r.writeHead(404,{'access-control-allow-origin':'*','cross-origin-resource-policy':'cross-origin'});return r.end()}
  const p=http.request({port:54321,path:q.url,method:q.method,headers:q.headers},u=>{r.writeHead(u.statusCode,u.headers);u.pipe(r)});p.on('error',()=>{r.writeHead(502);r.end()});return q.pipe(p)}
 const P=new URL(q.url,'https://x').pathname;
 if(P.startsWith('/admin/')){let a=path.join(__dirname,'../../..',P);if(a.endsWith('/'))a+='index.html';if(!fs.existsSync(a)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'}[path.extname(a)]||'application/octet-stream'});return r.end(fs.readFileSync(a))}
 const f=await get(P);if(!f){r.writeHead(502);return r.end()}
 let st=200;const h={};for(const l of fs.readFileSync(f+'.h','utf8').split(/\r?\n/)){const m=l.match(/^HTTP\/\S+ (\d+)/);if(m){st=+m[1];continue}const i=l.indexOf(':');if(i>0){const k=l.slice(0,i).toLowerCase();if(['content-type','cross-origin-embedder-policy','cross-origin-opener-policy','cross-origin-resource-policy','cache-control'].includes(k))h[k]=l.slice(i+1).trim()}}
 if(st>=400)console.log(st,P);r.writeHead(st,h);r.end(fs.readFileSync(f))});
s.on('upgrade',(q,c,head)=>{const o=net.connect(54321,'127.0.0.1',()=>{o.write(`GET ${q.url} HTTP/1.1\r\n`+Object.entries(q.headers).map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n');o.write(head);o.pipe(c);c.pipe(o)});o.on('error',()=>c.destroy());c.on('error',()=>o.destroy())});
s.listen(8443);
// Sends every connection of the photo browser to this server, so nothing leaves the machine.
const px=http.createServer((q,r)=>{r.writeHead(502);r.end()});
px.on('connect',(q,c,h)=>{const o=net.connect(8443,'127.0.0.1',()=>{c.write('HTTP/1.1 200 OK\r\n\r\n');o.write(h);o.pipe(c);c.pipe(o)});o.on('error',()=>c.destroy());c.on('error',()=>o.destroy())});px.listen(8445);
