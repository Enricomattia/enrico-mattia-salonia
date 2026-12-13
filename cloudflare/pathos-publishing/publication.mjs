import {digest,jsonForHtml,publicImage} from '../../public/pathos-personal/publish-core.mjs';
import {profilePhoto,publicProfile} from '../../public/pathos-personal/public-profile.mjs';

const byteLimit=1_000_000;
const encoder=new TextEncoder();
const keyPattern=/^[a-f0-9]{64}$/;
const invitePattern=/^[a-f0-9]{32}$/;
const uuidPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const privateHeaders={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const headers=(values={})=>({...privateHeaders,...values});
const json=(value,status=200,extra={})=>Response.json(value,{status,headers:headers(extra)});
const plain=(text,status)=>new Response(text,{status,headers:headers()});
const conflict='Your public copy changed. Check its status before trying again.';
const tooLarge='The public copy is too large. Share fewer entries or turn off covers.';
const invalid='The selected entries could not be published. Reload Πathos and try again.';

class InputError extends Error{
  constructor(message,status=400){super(message);this.status=status;}
}

export const publicationId=async key=>(await digest('pathos-cloudflare-publication:'+key)).slice(0,32);
export const inviteHash=code=>digest('pathos-cloudflare-invite:'+code);
const shape=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const field=(value,size)=>typeof value==='string'&&value.length<=size;
const validDate=value=>value===''||typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value);
const editionFields={title:500,publisher:500,publishYear:10,language:100,format:100,series:500,seriesNumber:30};

// Match the public projection. Reject private archive fields and arbitrary HTML.
export function validSnapshot(snapshot){
  if(!shape(snapshot,['format','title','username','photo','works','experiences'])||snapshot.format!=='pathos-publication-v1'
    ||!field(snapshot.title,120)||!snapshot.title.trim()||!field(snapshot.username,40)||snapshot.photo!==profilePhoto(snapshot.photo)
    ||!Array.isArray(snapshot.works)||!Array.isArray(snapshot.experiences)
    ||snapshot.works.length>snapshot.experiences.length||snapshot.experiences.length>10000)return false;
  const unused=new Set();
  if(!snapshot.works.every((work,index)=>{
    if(!shape(work,['id','title','creator','type','year'])||work.id!=='w'+(index+1)
      ||!field(work.title,500)||!field(work.creator,500)||!field(work.type,30)||!field(work.year,10))return false;
    unused.add(work.id);
    return true;
  }))return false;
  const workIds=new Set(unused);
  return snapshot.experiences.every((entry,index)=>{
    if(!shape(entry,['id','workId','startDate','endDate','status','rating','review','quotes','cover','edition'])
      ||entry.id!=='e'+(index+1)||!workIds.has(entry.workId)||!validDate(entry.startDate)||!validDate(entry.endDate)
      ||!['completed','planned','in-progress','dnf'].includes(entry.status)
      ||!(entry.rating===''||typeof entry.rating==='number'&&entry.rating>=0&&entry.rating<=5)
      ||!field(entry.review,100000)||!Array.isArray(entry.quotes)||entry.cover!==publicImage(entry.cover))return false;
    unused.delete(entry.workId);
    return (entry.edition===null||shape(entry.edition,Object.keys(editionFields))&&Object.entries(editionFields)
      .every(([key,limit])=>field(entry.edition[key],limit)))
      &&entry.quotes.every(quote=>shape(quote,['text','note','featured'])&&field(quote.text,20000)
        &&field(quote.note,500)&&typeof quote.featured==='boolean');
  })&&unused.size===0;
}

async function parseBody(request){
  if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json')throw new InputError(invalid,415);
  if(Number(request.headers.get('Content-Length'))>byteLimit)throw new InputError(tooLarge,413);
  const reader=request.body?.getReader();
  if(!reader)throw new InputError(invalid);
  let length=0,raw='';
  const decoder=new TextDecoder('utf-8',{fatal:true});
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>byteLimit)throw new InputError(tooLarge,413);
      raw+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(raw+decoder.decode());
  }catch(error){
    if(error instanceof InputError)throw error;
    throw new InputError(invalid);
  }finally{await reader.cancel().catch(()=>{});}
}

async function manage(request,env,id){
  const origin=request.headers.get('Origin');
  if(!origin||origin!==env.PATHOS_APP_ORIGIN)return json({error:'Open Πathos Personal to manage your public copy.'},403);
  const cors={'Access-Control-Allow-Origin':origin,'Vary':'Origin'};
  const respond=(value,status)=>json(value,status,cors);
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:headers({
    ...cors,'Access-Control-Allow-Methods':'GET, PUT, DELETE','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Pathos-Revision'
  })});
  const key=request.headers.get('Authorization')?.slice(7);
  if(!request.headers.get('Authorization')?.startsWith('Bearer ')||!keyPattern.test(key)||await publicationId(key)!==id)
    return respond({error:'The private recovery code is invalid.'},403);

  const db=env.DB;
  try{
    if(request.method==='GET'){
      const row=await db.prepare('SELECT revision, snapshot IS NOT NULL AS published FROM publications WHERE publication_id = ?')
        .bind(id).first();
      return respond({published:Boolean(row?.published),revision:row?.revision??null});
    }
    const expected=request.headers.get('X-Pathos-Revision');
    const revision=crypto.randomUUID();
    if(request.method==='DELETE'){
      if(!uuidPattern.test(expected))return respond({error:conflict},409);
      const result=await db.prepare('UPDATE publications SET snapshot = NULL, profile = NULL, revision = ? WHERE publication_id = ? AND revision = ? AND snapshot IS NOT NULL')
        .bind(revision,id,expected).run();
      return result.meta.changes===1?respond({published:false,revision}):respond({error:conflict},409);
    }
    if(request.method!=='PUT')return respond({error:'Method not allowed.'},405);
    const create=expected==='new';
    if(!create&&!uuidPattern.test(expected))return respond({error:conflict},409);
    const body=await parseBody(request);
    if(!shape(body,create?['snapshot','invite']:['snapshot'])||!validSnapshot(body.snapshot))return respond({error:invalid},400);
    if(!body.snapshot.experiences.length)return respond({error:'Choose at least one entry to publish.'},400);
    const snapshot=jsonForHtml(body.snapshot);
    if(encoder.encode(snapshot).byteLength>byteLimit)return respond({error:tooLarge},413);
    const profile=JSON.stringify(publicProfile(body.snapshot));
    if(create){
      if(typeof body.invite!=='string'||!invitePattern.test(body.invite))return respond({error:'Enter your invitation code.'},400);
      const result=await db.prepare('UPDATE OR IGNORE publications SET publication_id = ?, revision = ?, snapshot = ?, profile = ? WHERE invite_hash = ? AND publication_id IS NULL')
        .bind(id,revision,snapshot,profile,await inviteHash(body.invite)).run();
      return result.meta.changes===1?respond({published:true,revision},201):respond({error:'That invitation is invalid or has already been used.'},409);
    }
    const result=await db.prepare('UPDATE publications SET revision = ?, snapshot = ?, profile = ? WHERE publication_id = ? AND revision = ?')
      .bind(revision,snapshot,profile,id,expected).run();
    return result.meta.changes===1?respond({published:true,revision}):respond({error:conflict},409);
  }catch(error){
    if(error instanceof InputError)return respond({error:error.message},error.status);
    return respond({error:'Publishing is temporarily unavailable. Check your public link before retrying.'},503);
  }
}

async function read(request,env,reader,id,isProfile){
  if(!['GET','HEAD'].includes(request.method))return plain('Method not allowed.',405);
  const head=request.method==='HEAD';
  const column=head?'1 AS content':isProfile?'profile AS content':'snapshot AS content';
  try{
    const row=await env.DB.prepare('SELECT '+column+' FROM publications WHERE publication_id = ? AND snapshot IS NOT NULL')
      .bind(id).first();
    if(!row)return plain('This Πathos page is unavailable.',404);
    const extra=isProfile?{'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*'}:
      {'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':reader.csp,'X-Pathos-Publication':'v1'};
    const body=head?null:isProfile?row.content:[reader.before,row.content,reader.after].join('');
    return new Response(body,{headers:headers(extra)});
  }catch{return plain('This Πathos page is temporarily unavailable.',503);}
}

export function servePublication(request,env,reader){
  const path=new URL(request.url).pathname;
  const edit=path.match(/^\/publication\/([a-f0-9]{32})$/);
  if(edit)return manage(request,env,edit[1]);
  const view=path.match(/^\/diary\/([a-f0-9]{32})(\/pathos-profile\.json)?\/?$/);
  if(view)return read(request,env,reader,view[1],Boolean(view[2]));
  if(path==='/robots.txt'&&request.method==='GET')return plain('User-agent: *\nDisallow: /',200);
  return plain('This Πathos page is unavailable.',404);
}
