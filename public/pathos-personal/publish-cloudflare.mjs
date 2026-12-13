import {digest} from './publish-core.mjs';

export const validRecoveryCode=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const validInviteCode=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
export const newRecoveryCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');

export function cloudflareOrigin(value,appOrigin){
  if(!value)return '';
  try{
    const url=new URL(value),app=new URL(appOrigin);
    if(url.origin!==value)return '';
    if(app.hostname==='127.0.0.1'&&url.protocol==='http:'&&url.hostname==='127.0.0.1')return url.origin;
    if(url.protocol!=='https:'||url.port)return '';
    const appIsPreview=app.protocol==='https:'&&!app.port&&/^deploy-preview-\d+--astonishing-choux-4647df\.netlify\.app$/.test(app.hostname);
    if(appIsPreview)return /^pathos-publishing-preview\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname)?url.origin:'';
    if(url.hostname==='share.enricomattiasalonia.com'||/^pathos-publishing\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname))return url.origin;
  }catch{/* An invalid service origin leaves direct publishing unavailable. */}
  return '';
}

export function cloudflarePublication(origin,key,fetcher=fetch){
  if(!validRecoveryCode(key))throw new Error('Enter a valid private recovery code.');
  const id=digest('pathos-cloudflare-publication:'+key).then(value=>value.slice(0,32));
  const website=id.then(value=>origin+'/diary/'+value);
  async function request(method,revision,value){
    const headers={Authorization:'Bearer '+key};
    if(revision)headers['X-Pathos-Revision']=revision;
    if(value)headers['Content-Type']='application/json';
    let response;
    try{
      response=await fetcher(origin+'/publication/'+await id,{method,headers,body:value&&JSON.stringify(value),
        credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});
    }catch{throw new Error('The connection was interrupted. Check status before trying again.');}
    const data=await response.json().catch(()=>null);
    if(!response.ok)throw new Error(typeof data?.error==='string'?data.error:'Publishing is temporarily unavailable. Check status before trying again.');
    const revisionValid=typeof data?.revision==='string'&&/^[a-f0-9-]{36}$/.test(data.revision);
    if(typeof data?.published!=='boolean'||(!revisionValid&&(method!=='GET'||data.published||data.revision!==null)))
      throw new Error('Πathos could not confirm the public copy. Check status before trying again.');
    return data;
  }
  return {
    website,
    status:()=>request('GET'),
    publish:(snapshot,revision,invite)=>request('PUT',revision||'new',revision?{snapshot}:{snapshot,invite}),
    unpublish:revision=>request('DELETE',revision)
  };
}
