// Real deploy-preview assets, synthetic archives and isolated browser contexts.
const assert=require('node:assert/strict');
const os=require('node:os');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const {checkEntryDetails}=require('./pathos-entry-details.cjs');
const {checkCoverAccents}=require('./pathos-cover-accent.cjs');
const {checkEpigraphs}=require('./pathos-epigraphs.cjs');
const {checkNavigation}=require('./pathos-navigation.cjs');
const {checkTimeline}=require('./pathos-timeline.cjs');
const {checkPreferences}=require('./pathos-preferences.cjs');
const {checkEntryImprovements}=require('./pathos-entry-improvements.cjs');
const {checkEntryRecall}=require('./pathos-entry-recall.cjs');
const {checkGenreVocabulary}=require('./pathos-genres.cjs');
const {checkReviewFormatting}=require('./pathos-review-browser.cjs');
const target=new URL(process.env.PATHOS_PREVIEW_URL||'https://invalid.invalid');
assert.match(target.hostname,/^deploy-preview-\d+--[a-z0-9-]+\.netlify\.app$/,'Only a Netlify PR preview is allowed');
const moduleSource=`export function createClient(){return {auth:{getUser:async()=>({data:{user:{id:window.PATHOS_CONFIG.ownerUserId}}})},rpc:async(name,args)=>{if(name==='pathos_replace_my_archive'){window.testCloud=JSON.parse(JSON.stringify(args.p_archive));sessionStorage.setItem('pathos-test-cloud',JSON.stringify(window.testCloud));return{};}return{data:window.testCloud};}}}`;
let browser;
async function backup(page){
  const waiting=page.waitForEvent('download');
  await page.evaluate(()=>document.getElementById('backupBtn').click());
  const chunks=[];
  for await(const chunk of await(await waiting).createReadStream())chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString());
}
async function restore(page,value){
  await page.locator('#restoreInput').setInputFiles({name:'preview.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
  await page.waitForFunction(()=>!document.getElementById('restoreInput').value&&(typeof pendingWrites==='undefined'||pendingWrites===0)&&!archiveBusy);
}
(async()=>{
  browser=await chromium.launch({headless:true,channel:process.env.PATHOS_BROWSER||'msedge'});
  const screenshots=await fs.mkdtemp(path.join(os.tmpdir(),'pathos-preview-details-'));
  for(const variant of ['personal','hosted']){
    const context=await browser.newContext({acceptDownloads:true});
    await context.addInitScript(origin=>{
      if(location.origin===origin)window.testCloud=JSON.parse(sessionStorage.getItem('pathos-test-cloud')||'null')||{schemaVersion:6,works:[],experiences:[]};
    },target.origin);
    // Netlify's deploy-preview drawer (absent in production) covers the phone bottom bar.
    await context.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{const style=document.createElement('style');style.textContent='[data-netlify-deploy-id]{display:none!important}';document.head.append(style);}));
    await context.route('**/*',route=>{
      const url=route.request().url();
      if(url.startsWith('https://cdn.jsdelivr.net/npm/@supabase/supabase-js'))return route.fulfill({contentType:'text/javascript',body:moduleSource});
      return url.startsWith(target.origin)||url.startsWith('data:')?route.continue():route.abort();
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    // Shared editor tests explicitly decline confirmations when exercising cancellation.
    page.on('dialog',dialog=>dialog.type()==='confirm'&&page.confirmRestore===false?dialog.dismiss():dialog.accept());
    await page.goto(target.origin+(variant==='personal'?'/pathos-personal/index.html':'/pathos/app.html'));
    await page.waitForFunction(()=>window.pathosCanEdit);
    await checkNavigation(page,process.env.PATHOS_UI_SCREENSHOTS);
    if(variant==='personal'){
      await page.evaluate(()=>navigator.serviceWorker.ready);
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
      const worker=await fs.readFile(path.join(__dirname,'../public/pathos-personal/sw.js'),'utf8');
      const expected=worker.match(/pathos-personal-shell-v\d+/)[0];
      assert((await page.evaluate(()=>caches.keys())).includes(expected),'Expected deployed '+expected);
    }
    assert.equal(await page.locator('#reviews,[data-view="reviews"]').count(),0);
    await page.evaluate(()=>showView('timeline'));
    assert(await page.locator('#home').isVisible());
    await checkEpigraphs(page,{backup,restore});
    await checkCoverAccents(page);
    await checkTimeline(page,process.env.PATHOS_UI_SCREENSHOTS);
    await checkPreferences(page,{backup,restore,outputDirectory:process.env.PATHOS_UI_SCREENSHOTS});
    await checkEntryDetails(page,{backup,restore});
    await checkEntryImprovements(page,{backup,restore});
    await checkEntryRecall(page,{backup,restore,outputDirectory:process.env.PATHOS_UI_SCREENSHOTS});
    await checkGenreVocabulary(page,{backup,restore,outputDirectory:process.env.PATHOS_UI_SCREENSHOTS});
    await checkReviewFormatting(page,{backup,restore,outputDirectory:process.env.PATHOS_UI_SCREENSHOTS});
    const stored=await page.evaluate(async url=>storedRemoteCover(url,new AbortController().signal),target.origin+'/pathos-personal/icon-192.png');
    assert.match(stored,/^data:image\/jpeg;base64,/,'Real preview endpoint copies, validates and decodes public raster artwork');
    await page.locator('#addBtn').click();
    await page.locator('[name="type"]').selectOption('Film');
    await page.locator('[name="title"]').fill('Preview film');
    await page.locator('[name="viewingLanguage"]').fill('Italian');
    await page.screenshot({path:path.join(screenshots,variant+'-film-desktop.png')});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('#entryDialog').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await page.screenshot({path:path.join(screenshots,variant+'-film-mobile.png')});
    assert.deepEqual(errors,[]);
    await page.locator('#cancelBtn').click();
    await page.goto(target.origin+'/pathos');
    await page.frameLocator('iframe[title="Πathos"]').locator('.pathos-wordmark').waitFor();
    assert.equal(await page.locator('body>header,body>footer').count(),0);
    await page.goto(target.origin+'/research');
    assert(await page.locator('body>footer').isVisible());
    await context.close();
    console.log('PASS real '+variant+' preview: navigation, new fields, backups, private/public defaults and offline Personal');
  }
  console.log('Screenshots: '+screenshots);
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>browser?.close());
