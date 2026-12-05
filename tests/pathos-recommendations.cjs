
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const Module=require('node:module');
const {buildSync}=require('esbuild');
const root=path.join(__dirname,'..');
const {outputFiles}=buildSync({
  stdin:{contents:'export {POST} from "./src/app/api/pathos/catalogue/route"; export {recommend} from "./src/lib/pathos-recommendations";',resolveDir:root},
  bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent',
});
const integration=new Module(path.join(root,'tests/recommendations-test.cjs'),module);
integration.paths=module.paths;
integration._compile(outputFiles[0].text,integration.id);
const {POST,recommend}=integration.exports;
const cfToken='synthetic-cloudflare-token';
const tmdbToken='synthetic-tmdb-token-for-catalogue';
const ownerToken='Bearer synthetic-owner-token-for-testing';
const accountId='1'.repeat(32);
const options={accountId,apiToken:cfToken,tmdbToken,googleKey:'',referrer:'https://pathos.example/',signal:new AbortController().signal};
const recognized={title:'Solaris',creator:'Andrei Tarkovsky',year:'1972',reason:'A quiet film about memory.'};
const prompt={action:'recommend',type:'Film',question:'Suggest films about memory.',profile:'Thoughtful science fiction. '.repeat(30)+'思索的なSF小説。'.repeat(145)};
const completion=(picks)=>Response.json({choices:[{message:{content:JSON.stringify({picks})}}]});

test('owner authorization precedes recommendations and provider requests stay isolated',async t=>{
  const fetched=[];
  const request = (authorization,origin='https://pathos.example') => new Request('https://pathos.example/api/pathos/catalogue',{
    method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...(authorization?{Authorization:authorization}:{}),'X-Pathos-TMDB':tmdbToken},
    body:JSON.stringify({...prompt,archive:'not a model field'}),
  });
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const target=new URL(url);
    fetched.push(target.hostname);
    if(target.hostname.endsWith('.supabase.co')){
      assert.equal(init.headers.Authorization,ownerToken);
      return Response.json({id:'cd30e74f-50ab-4c88-857a-581b94b2eb9a'});
    }
    if(target.hostname==='api.cloudflare.com'){
      assert.equal(init.headers.Authorization,'Bearer '+cfToken);
      assert.equal(init.redirect,'error');
      const payload=JSON.parse(init.body);
      assert.deepEqual(JSON.parse(payload.messages[1].content),{type:'Film',question:prompt.question,profile:prompt.profile});
      assert.equal(payload.store,false);
      return completion([recognized,{...recognized,title:'An invented film'}]);
    }
    assert.equal(target.hostname,'api.themoviedb.org');
    assert.equal(init.headers.Authorization,'Bearer '+tmdbToken);
    assert.deepEqual([...target.searchParams.keys()],['query','include_adult','language']);
    return Response.json({results:[{id:593,title:'Solaris',release_date:'1972-03-20'}, {id:2103,title:'Solaris',release_date:'2002-11-27'}]});
  });
  const oldId=process.env.PATHOS_CLOUDFLARE_ACCOUNT_ID,oldToken=process.env.PATHOS_CLOUDFLARE_API_TOKEN;
  process.env.PATHOS_CLOUDFLARE_ACCOUNT_ID=accountId;process.env.PATHOS_CLOUDFLARE_API_TOKEN=cfToken;
  try {
    assert.equal((await POST(request())).status,401);
    assert.equal((await POST(request(ownerToken,'https://elsewhere.example'))).status,403);
    assert.deepEqual(fetched,[]);
    const result=await POST(request(ownerToken));
    assert.equal(result.status,200);
    assert.match(result.headers.get('cache-control'),/no-store/);
    const {items}=await result.json();
    assert.deepEqual(items.map(item=>[item.id,item.year,item.recommendationReason]),[['593','1972',recognized.reason]]);
    assert.equal(fetched.filter(host=>host==='api.cloudflare.com').length,1);
  } finally {
    if(oldId===undefined)delete process.env.PATHOS_CLOUDFLARE_ACCOUNT_ID;else process.env.PATHOS_CLOUDFLARE_ACCOUNT_ID=oldId;
    if(oldToken===undefined)delete process.env.PATHOS_CLOUDFLARE_API_TOKEN;else process.env.PATHOS_CLOUDFLARE_API_TOKEN=oldToken;
  }
});

test('disambiguates books by author and deduplicates model picks',async()=>{
  let lookups=0;
  const pick={title:'Crossing',creator:'Sofia Rossi',year:'2022',reason:'A reflective novel.'};
  const {items}=await recommend({...prompt,type:'Book'},options,async url=>{
    if(new URL(url).hostname==='api.cloudflare.com')return completion([pick,pick]);
    lookups++;
    return Response.json({docs:[
      {key:'/works/OL1W',title:'Crossing',author_name:['A different author']},
      {key:'/works/OL2W',title:'Crossing',author_name:['Sofia Rossi'],first_publish_year:2022},
    ]});
  });
  assert.equal(lookups,1);
  assert.deepEqual(items.map(item=>item.id),['/works/OL2W']);
});

test('configuration, daily quota and unreadable responses produce actionable errors',async()=>{
  const shouldNotRun=()=>{throw new Error('unexpected network call')};
  await assert.rejects(recommend(prompt,{...options,apiToken:''},shouldNotRun),error=>error.status===503);
  await assert.rejects(recommend(prompt,{...options,tmdbToken:''},shouldNotRun),error=>error.status===428);
  await assert.rejects(recommend(prompt,options,async()=>Response.json({errors:[{code:3036,message:cfToken}]},{status:429})),error=>error.status===429&&error.message.includes('for today')&&!error.message.includes(cfToken));
  await assert.rejects(recommend(prompt,options,async()=>Response.json({choices:[{message:{content:'unreadable'}}]})),error=>error.status===502);
});
