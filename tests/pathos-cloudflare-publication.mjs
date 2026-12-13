import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {buildReader} from '../cloudflare/pathos-publishing/build-reader.mjs';
import {servePublication,inviteHash,publicationId} from '../cloudflare/pathos-publishing/publication.mjs';
import {projectArchive} from '../public/pathos-personal/publish-core.mjs';
import {friendAddress} from '../public/pathos-personal/public-profile.mjs';
import {cloudflareOrigin,newRecoveryCode} from '../public/pathos-personal/publish-cloudflare.mjs';

const schema=await readFile(new URL('../cloudflare/pathos-publishing/migrations/0001_publications.sql',import.meta.url),'utf8');
const reader=await buildReader();
const invite='1234567890abcdef1234567890abcdef';
const otherInvite='abcdef1234567890abcdef1234567890';
const archive={
  schemaVersion:6,
  works:[
    {id:'public-work',title:'Pilot book',creator:'Example author',type:'Book',aliases:[],external:{isbn:'9780140328721'}},
    {id:'private-work',title:'Private reading',type:'Book',aliases:[]}
  ],
  experiences:[
    {id:'public-entry',workId:'public-work',status:'completed',rating:4.25,endDate:'2026-10-28',review:'A **public** review.',edition:{isbn:'9780140328721'},quotes:[],isPublic:false},
    {id:'private-entry',workId:'private-work',status:'completed',rating:3,endDate:'2026-10-27',review:'Selected entries only.',quotes:[],isPublic:false}
  ]
};
const snapshot=projectArchive(archive,['public-entry'],{title:'Synthetic public copy'});

test('the preview app only accepts a preview Worker and the production app only accepts a production Worker',()=>{
  const production='https://enricomattiasalonia.com';
  const preview='https://deploy-preview-52--astonishing-choux-4647df.netlify.app';
  const prodWorker='https://pathos-publishing.example.workers.dev';
  const previewWorker='https://pathos-publishing-preview.example.workers.dev';
  assert.equal(cloudflareOrigin(prodWorker,production),prodWorker);
  assert.equal(cloudflareOrigin(previewWorker,production),'');
  assert.equal(cloudflareOrigin(previewWorker,preview),previewWorker);
  assert.equal(cloudflareOrigin(prodWorker,preview),'');
});

async function database(){
  const raw=new DatabaseSync(':memory:');
  raw.exec(schema);
  const insert=raw.prepare('INSERT INTO publications (slot, invite_hash) VALUES (?, ?)');
  insert.run(1,await inviteHash(invite));
  insert.run(2,await inviteHash(otherInvite));
  assert.throws(()=>insert.run(21,'outside-the-pilot'),/CHECK constraint/);
  const DB={
    prepare(sql){
      const stmt=raw.prepare(sql);
      return {bind(...values){
        return {first:async()=>stmt.get(...values)??null,run:async()=>({meta:{changes:stmt.run(...values).changes}})};
      }};
    }
  };
  return {raw,DB};
}

test('Cloudflare publication accepts one invite, serves only its public copy and checks every change against the previous revision',async()=>{
  const {raw,DB}=await database();
  try{
    const origin='https://pathos.example';
    const service='https://pathos-publishing.example.workers.dev';
    const env={PATHOS_APP_ORIGIN:origin,DB};
    const key=newRecoveryCode(),id=await publicationId(key);
    const manage=(method,expected,value,{access=key,caller=origin,target=id}={})=>servePublication(new Request(service+'/publication/'+target,{
      method,headers:{Origin:caller,Authorization:'Bearer '+access,'Content-Type':'application/json','X-Pathos-Revision':expected||''},
      body:value&&JSON.stringify(value)
    }),env,reader);
    const read=(suffix='',method='GET')=>servePublication(new Request(service+'/diary/'+id+suffix,{method}),env,reader);
    assert.deepEqual(await (await manage('GET')).json(),{published:false,revision:null});
    assert.equal((await manage('PUT','new',{snapshot,invite},{caller:'https://other.example'})).status,403);
    assert.equal((await manage('PUT','new',{snapshot,invite},{access:newRecoveryCode()})).status,403);
    assert.equal((await manage('PUT','new',{snapshot:{...snapshot,archive},invite})).status,400);
    const oversized={...snapshot,experiences:[{...snapshot.experiences[0],review:'x'.repeat(1_000_000)}]};
    assert.equal((await manage('PUT','new',{snapshot:oversized,invite})).status,413);
    assert.equal((await read()).status,404);
    const created=await manage('PUT','new',{snapshot,invite});
    assert.equal(created.status,201);
    assert.equal(created.headers.get('Access-Control-Allow-Origin'),origin);
    const original=await created.json();
    assert.equal((await manage('PUT','new',{snapshot,invite})).status,409);
    const nextKey=newRecoveryCode();
    assert.equal((await manage('PUT','new',{snapshot,invite},{access:nextKey,target:await publicationId(nextKey)})).status,409);

    const publicPage=await read();
    assert.match(publicPage.headers.get('Content-Security-Policy'),/sandbox allow-scripts/);
    assert.match(publicPage.headers.get('X-Robots-Tag'),/noindex/);
    assert.equal(publicPage.headers.get('Cache-Control'),'no-store');
    const html=await publicPage.text();
    assert.match(html,/Pilot book/);
    assert.doesNotMatch(html,/Private reading|9780140328721|public-entry|private-entry/);
    assert.equal(await (await read('','HEAD')).text(),'');
    assert.deepEqual(await (await read('/pathos-profile.json')).json(),{format:'pathos-profile-v1',name:'Synthetic public copy',photo:''});
    assert.equal(friendAddress(service+'/diary/'+id),service+'/diary/'+id);
    assert.equal(friendAddress('https://other.example/diary/'+id),'');

    const modified={...snapshot,title:'Updated title'};
    const attempt=await Promise.all([manage('PUT',original.revision,{snapshot:modified}),manage('PUT',original.revision,{snapshot})]);
    assert.deepEqual(attempt.map(response=>response.status).sort(),[200,409]);
    const current=await (await manage('GET')).json();
    assert.equal((await manage('DELETE',original.revision)).status,409);
    assert.equal((await manage('DELETE',current.revision)).status,200);
    assert.equal((await read()).status,404);
    assert.equal((await read('/pathos-profile.json')).status,404);
    const offline=await (await manage('GET')).json();
    assert.equal(offline.published,false);
    assert.equal((await manage('PUT',offline.revision,{snapshot})).status,200,'Republishing reuses the same invitation and address');
    assert.equal((await read()).status,200);
  }finally{raw.close();}
});

const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port)));
const close=server=>new Promise(resolve=>server.close(resolve));
const staticTypes={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png','.css':'text/css',
  '.woff2':'font/woff2','.txt':'text/plain','.webmanifest':'application/manifest+json'};

test('a publisher stays in Personal for publication, offline restart, updates, recovery and takedown',async()=>{
  const {raw,DB}=await database();
  const env={DB};
  let host,service,browser;
  const worker=createServer(async(req,res)=>{
    try{
      const body=['PUT','POST'].includes(req.method)?Readable.toWeb(req):undefined;
      const response=await servePublication(new Request(service+req.url,{method:req.method,headers:req.headers,body,duplex:'half'}),env,reader);
      res.writeHead(response.status,Object.fromEntries(response.headers));
      if(response.body)Readable.fromWeb(response.body).pipe(res);else res.end();
    }catch{res.writeHead(500).end();}
  });
  const app=createServer(async(req,res)=>{
    try{
      const path=new URL(host+req.url).pathname;
      if(!/^\/pathos-personal\/(?:fonts\/)?[a-z0-9.-]+$/i.test(path))return res.writeHead(404).end();
      const content=path.endsWith('/publish-config.js')?'window.PATHOS_PUBLISH_CONFIG={cloudflareOrigin:'+JSON.stringify(service)+'}':
        await readFile(new URL('../public'+path,import.meta.url));
      const type=staticTypes[path.slice(path.lastIndexOf('.'))]||'application/octet-stream';
      res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'}).end(content);
    }catch{res.writeHead(404).end();}
  });
  try{
    service=await listen(worker);
    host=await listen(app);
    env.PATHOS_APP_ORIGIN=host;
    const channel=process.env.PATHOS_BROWSER||'msedge';
    browser=await chromium.launch({headless:true,...(channel==='chromium'?{}:{channel})});
    const editor=await browser.newContext({viewport:{width:1280,height:840}});
    const page=await editor.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(host+'/pathos-personal/index.html');
    await page.waitForFunction(()=>window.pathosPersonalReady&&navigator.serviceWorker.controller);
    assert.equal(await page.evaluate(async()=>Boolean(await caches.match('/pathos-personal/publish-cloudflare.mjs'))),true);
    await page.evaluate(async value=>{
      const canvas=document.createElement('canvas');
      canvas.width=400;canvas.height=600;
      const ctx=canvas.getContext('2d'),image=ctx.createImageData(canvas.width,canvas.height);
      let noise=42;
      for(let offset=0;offset<image.data.length;offset+=4){
        noise=(Math.imul(noise,1664525)+1013904223)>>>0;
        image.data[offset]=noise&255;image.data[offset+1]=noise>>>8&255;image.data[offset+2]=noise>>>16&255;
        image.data[offset+3]=255;
      }
      ctx.putImageData(image,0,0);
      value.experiences[0].edition.cover=canvas.toDataURL('image/jpeg',0.78);
      db=migrateDatabase(value).database;
      await saveDb();
    },archive);
    const before=await page.evaluate(()=>structuredClone(db));
    await page.locator('#openPublishingBtn').click();
    assert.equal(await page.locator('#publishConnectBtn').isVisible(),false);
    assert.equal(await page.locator('[data-publish-entry]:checked').count(),0);
    await page.locator('[data-publish-entry="public-entry"]').check();
    await page.getByLabel('Invitation code').fill(invite);
    await page.getByRole('button',{name:'Publish',exact:true}).click();
    await page.getByRole('button',{name:'Copy link',exact:true}).waitFor();
    assert.equal(editor.pages().length,1,'Publishing stays in the app');
    const url=await page.locator('#publishDirectLink').getAttribute('href');
    assert.match(url,/\/diary\/[a-f0-9]{32}$/);
    const stored=raw.prepare('SELECT snapshot FROM publications WHERE slot = 1').get();
    const publicCover=JSON.parse(stored.snapshot).experiences[0].cover;
    assert(publicCover.startsWith('data:image/jpeg')&&publicCover.length<before.experiences[0].edition.cover.length);
    const visitor=await browser.newPage();
    await visitor.goto(url);
    await visitor.getByText('Pilot book',{exact:true}).first().waitFor();
    assert.doesNotMatch(await visitor.locator('body').innerText(),/Private reading|9780140328721/);

    await editor.setOffline(true);
    await page.reload();
    await page.waitForFunction(()=>window.pathosPersonalReady);
    await page.locator('#openPublishingBtn').click();
    await page.getByRole('button',{name:'Preview website',exact:true}).click();
    await page.frameLocator('#publishPreview').getByText('Pilot book',{exact:true}).first().waitFor();
    assert.deepEqual(await page.evaluate(()=>db),before);
    await editor.setOffline(false);
    await page.reload();
    await page.waitForFunction(()=>window.pathosPersonalReady);
    await page.locator('#openPublishingBtn').click();
    await page.getByRole('button',{name:'Update',exact:true}).waitFor();
    await page.getByLabel('Website title').fill('Revised public copy');
    await page.getByRole('button',{name:'Update',exact:true}).click();
    await page.getByText('Your public link is ready to copy.').waitFor();
    assert.equal(await page.locator('#publishDirectLink').getAttribute('href'),url);
    await visitor.reload();
    await visitor.getByText('Revised public copy',{exact:true}).first().waitFor();
    await page.locator('#publishDirectRecovery summary').click();
    await page.getByRole('button',{name:'Show recovery code'}).click();
    const code=await page.getByLabel('Private recovery code',{exact:true}).inputValue();
    assert.match(code,/^[a-f0-9]{64}$/);
    assert(!url.includes(code));
    assert.deepEqual(await page.evaluate(()=>db),before);

    const recovered=await browser.newPage({viewport:{width:1280,height:840}});
    recovered.on('dialog',dialog=>dialog.accept());
    await recovered.goto(host+'/pathos-personal/index.html');
    await recovered.waitForFunction(()=>window.pathosPersonalReady);
    await recovered.locator('#openPublishingBtn').click();
    await recovered.locator('#publishDirectRecovery summary').click();
    await recovered.getByLabel('Saved recovery code').fill(code);
    await recovered.getByRole('button',{name:'Use recovery code',exact:true}).click();
    await recovered.getByRole('button',{name:'Take offline',exact:true}).click();
    await recovered.getByText('Your public copy is offline.',{exact:true}).waitFor();
    assert.equal((await visitor.reload()).status(),404);
    assert.equal(await recovered.evaluate(()=>db.experiences.length),0,'Publishing recovery does not sync the diary');
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();
    await Promise.all([close(app),close(worker)]);
    raw.close();
  }
});
