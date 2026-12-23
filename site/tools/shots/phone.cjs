// Opens the app like a phone does, signed in as a sample player.
const {chromium}=require('playwright');const fs=require('fs'),path=require('path'),{execFile}=require('child_process');
const {ANON}=require('./gateway.cjs'),L=require('./lib.cjs');
const BASE='https://gamenight.fawadiqbal.dev';
exports.open=async()=>{const b=await chromium.launch({proxy:{server:'http://127.0.0.1:8445'},args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});return b};
exports.page=async(b,u,{mode='light',size=[390,844],dpr=2,ls={}}={})=>{
 const x=await b.newContext({viewport:{width:size[0],height:size[1]},deviceScaleFactor:dpr,isMobile:true,hasTouch:true,ignoreHTTPSErrors:true,timezoneId:'Asia/Karachi',locale:'en-GB',colorScheme:mode,serviceWorkers:'block'});
 const sess=u&&{...u.s,expires_at:Math.floor(Date.now()/1000)+300000};
 await x.addInitScript(([s,m,e])=>{if(location.protocol!=='https:')return;if(s)localStorage.setItem('sb-idbnrpfrdznyaiggncnx-auth-token',s);localStorage.setItem('gn_mode',m);for(const k in e)localStorage.setItem(k,e[k])},[sess&&JSON.stringify(sess),mode,ls]);
 const p=await x.newPage();p.errs=[];p.on('console',m=>{if(['error','warning'].includes(m.type()))p.errs.push(m.text().slice(0,200))});p.on('pageerror',e=>p.errs.push('PE '+String(e).slice(0,300)));p.miss=new Set();
 p.go=async(h,ms=2500)=>{await p.goto('about:blank');await p.goto(BASE+'/#'+h);await p.waitForFunction(()=>!document.getElementById('opening'),null,{timeout:45000});await p.waitForTimeout(ms)};
 return p};
