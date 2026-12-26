// For isolated Personal and mocked hosted editor contexts only.
const assert=require('node:assert/strict');

async function checkEpigraphs(page,{backup,restore}){
  const original=await page.evaluate(()=>db);
  const fixture={schemaVersion:6,works:[{id:'work',type:'Book',title:'Epigraphs',creator:'Test'}],experiences:[
    {id:'reading',workId:'work',status:'completed',endDate:'2025-01-03',createdAt:'2025-02-01',isPublic:true,
      edition:{sourceId:'first-edition'},quotes:[{id:'first',text:'First passage',note:'p. 10',featured:false}]}
  ]};
  const view=async text=>{
    await page.evaluate(()=>openWork('work'));
    const epigraph=page.locator('.work-epigraph');
    if(text)assert.equal(await epigraph.evaluate(el=>el.firstChild.textContent),text);
    else assert.equal(await epigraph.count(),0);
    await page.locator('#closeWorkDialog').click();
  };
  const edit=id=>page.evaluate(id=>openExperience(id),id);
  const save=async()=>{
    await page.locator('#entryForm button[type=submit]').click();
    await page.locator('#entryDialog').waitFor({state:'hidden'});
    await page.waitForFunction(()=>typeof pendingWrites==='undefined'?
      document.querySelector('.pathos-sync-status').textContent==='Saved online':pendingWrites===0&&!lastSaveFailed);
  };
  const options=page.getByRole('radio',{name:'Use as epigraph'});
  const snapshot=()=>page.evaluate(()=>db.experiences.map(e=>e.quotes.map(q=>[q.id,q.featured])));
  await restore(page,fixture);
  await view('First passage');
  await edit('reading');
  assert.equal(await options.count(),0);
  await page.locator('#addQuoteBtn').click();
  assert.equal(await options.count(),0,'An empty row is not a passage');
  await page.locator('.quote-text').last().fill('Another passage');
  assert.equal(await options.count(),2);
  assert(await options.first().isChecked());
  await options.last().check();
  await page.locator('#cancelBtn').click();
  assert.deepEqual(await snapshot(),[[['first',false]]]);
  await edit('reading');
  await page.locator('#addQuoteBtn').click();
  await page.locator('.quote-text').last().fill('Another passage');
  await save();
  assert.equal((await snapshot())[0][0][1],false,'The automatic default is never written as a choice');
  await view('First passage');
  await edit('reading');
  await options.last().check();
  await save();
  await view('Another passage');
  const exported=await backup(page);
  assert.equal(exported.experiences[0].quotes[1].featured,true);
  await restore(page,exported);
  await view('Another passage');
  await page.evaluate(()=>showView('passages'));
  assert.equal(await page.locator('#passageFeaturedFilter').count(),0);
  assert.deepEqual(await page.locator('.passage-card .eyebrow').allTextContents(),['BOOK','BOOK']);
  await page.locator('#passageYearFilter').selectOption('2025');
  assert.equal(await page.locator('.passage-card').count(),2);
  await page.locator('#passageYearFilter').selectOption('');
  await page.evaluate(()=>showView('home'));
  await edit('reading');
  await page.locator('.quote-remove').last().click();
  assert.equal(await options.count(),0);
  await save();
  await view('First passage');
  await edit('reading');
  await page.locator('.quote-remove').click();
  await save();
  await view(null);

  // Two readings, one passage each. The order of the archive can differ from save order.
  fixture.experiences.unshift({id:'repeat',workId:'work',status:'completed',endDate:'2026-04-04',createdAt:'2026-04-05',
    isPublic:true,edition:{sourceId:'other-edition'},quotes:[{id:'later',text:'Later passage',note:'',featured:false}]});
  await restore(page,fixture);
  await view('First passage');
  fixture.experiences[0].quotes[0].featured=true;
  await restore(page,fixture);
  await view('Later passage');
  await edit('repeat');
  assert(await options.isChecked());
  await save();
  await view('Later passage');
  await edit('reading');
  assert.equal(await options.count(),1);
  assert.equal(await options.isChecked(),false);
  await options.check();
  await save();
  await view('First passage');
  assert.deepEqual(await snapshot(),[[['later',false]],[['first',true]]]);
  assert.deepEqual(await page.evaluate(()=>db.experiences.map(e=>e.edition.sourceId)),['other-edition','first-edition']);
  // Old archives allowed a separate selection for each reading. An ordinary edit preserves both.
  fixture.experiences[1].quotes[0].presentation=true;
  await restore(page,fixture);
  await view('Later passage');
  await edit('reading');
  await page.locator('.quote-note').fill('p. 12');
  await save();
  assert.deepEqual(await snapshot(),[[['later',true]],[['first',true]]]);
  await view('Later passage');
  await restore(page,original);
}
module.exports={checkEpigraphs};
