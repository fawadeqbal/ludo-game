const W=require('./phone.cjs'),L=require('./lib.cjs'),fs=require('fs');const {sql}=L,U=L.users(),OUT=process.argv[2];fs.mkdirSync(OUT,{recursive:true});
(async()=>{sql(`insert into admin_staff(user_id,role_id) select '${U[0].id}',id from admin_roles where key='owner' on conflict do nothing`);
 const b=await W.open();
 for(const [name,size] of [['desktop',[1280,900]],['phone',[390,844]]]){const p=await W.page(b,U[0],{size,dpr:name==='phone'?2:1,ls:{'gn-admin-auth':JSON.stringify({...U[0].s,expires_at:Math.floor(Date.now()/1000)+300000})}});
  await p.goto('https://gamenight.fawadiqbal.dev/admin/website/');await p.waitForTimeout(6000);
  if(name==='phone'){const c=p.getByRole('radiogroup',{name:'Board'});await c.scrollIntoViewIfNeeded().catch(e=>console.log('NOCARD',String(e).slice(0,200)));}
  await p.getByRole('radio',{name:name==='phone'?'Ocean':'Midnight'}).click({timeout:8000}).catch(e=>console.log('NOCLICK',String(e).slice(0,300)));
  await p.getByRole('radio',{name:name==='phone'?'Like the visitor':'Dark'}).last().click({timeout:8000}).catch(e=>console.log('NOMODE',String(e).slice(0,300)));
  await p.waitForTimeout(400);await p.screenshot({path:`${OUT}/${name}-1.png`,fullPage:name==='desktop'});
  console.log('try',await p.getByRole('link',{name:'Try it'}).getAttribute('href').catch(()=>null));
  const s=p.locator('div:has(> div[role=radiogroup][aria-label=Board])').getByRole('button',{name:'Save'});await s.click({timeout:8000}).catch(e=>console.log('NOSAVE',String(e).slice(0,300)));
  await p.waitForTimeout(1500);await p.screenshot({path:`${OUT}/${name}-2.png`});console.log(name,sql("select site_config()->'theme'"),'wide',await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),p.errs.slice(0,6));await p.context().close()}
 await b.close()})();
