import {compare,kinds,limit,Problem,requireValid,uuid,validatePackage} from "./validation.ts";

function apiKey(dictionary:string,legacy:string,prefix:string):string {
  const raw=Deno.env.get(dictionary);
  if(raw){
    try{
      const key=JSON.parse(raw)?.default;
      if(typeof key==="string"&&key.startsWith(prefix))return key;
    }catch{
      // Hosted projects may still use the legacy key variables.
    }
  }
  return Deno.env.get(legacy)??"";
}
const base = Deno.env.get("SUPABASE_URL")!;
const serviceKey=apiKey("SUPABASE_SECRET_KEYS","SUPABASE_SERVICE_ROLE_KEY","sb_secret_");
const publishable=apiKey("SUPABASE_PUBLISHABLE_KEYS","SUPABASE_ANON_KEY","sb_publishable_");
const publicFields = "id,name,description,creator,kind,version,min_version,max_version,updated_at,published_at,downloads,rating,rating_count,featured";
const bucket = "decky-workshop";
const requiredAuth = new Set(["publish","private","rate","report","remove"]);
type Row = Record<string, unknown>;
const body = (value:unknown, status=200) => new Response(JSON.stringify(value),{
  status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
});
function fail(status:number,message:string):never {throw new Problem(status,message);}
async function service(path:string,options:RequestInit={}){
  const headers=new Headers(options.headers);
  headers.set("apikey",serviceKey);
  if(!serviceKey.startsWith("sb_secret_"))headers.set("Authorization",`Bearer ${serviceKey}`);
  if(options.body&&!headers.has("Content-Type"))headers.set("Content-Type","application/json");
  const result=await fetch(new URL(path,base),{...options,headers,redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!result.ok){
    if([400,401,403,409,429].includes(result.status))fail(result.status,"Workshop request rejected");
    fail(502,"Workshop storage is unavailable");
  }
  return result;
}
function database(table:string,params:Record<string,string>={},options:RequestInit={}){
  return service(`/rest/v1/${table}?${new URLSearchParams(params)}`,options);
}
async function rpc(name:string,payload:Row){
  return database(`rpc/${name}`,{},{method:"POST",body:JSON.stringify(payload)});
}
async function getUser(request:Request):Promise<string>{
  const authorization=request.headers.get("authorization");
  if(!authorization||authorization.length>8192||!authorization.startsWith("Bearer "))fail(401,"Sign in");
  const response=await fetch(new URL("/auth/v1/user",base),{headers:{apikey:publishable,authorization},redirect:"error",signal:AbortSignal.timeout(8000)});
  if(!response.ok)fail(401,"Sign in");
  const user=await response.json();if(!uuid(user.id))fail(401,"Sign in");return user.id;
}
async function requestBody(request:Request):Promise<{action:string;input:Row}>{
  const reader=request.body?.getReader();
  requireValid(reader);
  const length=Number(request.headers.get("content-length")??0);
  if(length>limit+8192)fail(413,"Request too large");
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let got=0,text="";
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      got+=value.byteLength;
      if(got>limit+8192){await reader.cancel();fail(413,"Request too large");}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    const result=JSON.parse(text);
    requireValid(result&&typeof result.action==="string"&&result.input&&typeof result.input==="object"&&!Array.isArray(result.input));
    return result;
  }catch(error){if(error instanceof Problem)throw error;fail(400,"Invalid Workshop request");}
}
async function rate(identity:string,operation:string,max:number){
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(identity));
  const bucketKey=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
  const result=await rpc("workshop_take_rate",{p_bucket:`${operation}:${bucketKey}`,p_limit:max});
  if(!await result.json())fail(429,"Rate limited");
}
async function item(id:unknown,fields=publicFields):Promise<Row>{
  requireValid(uuid(id));
  const rows=await (await database("workshop_entries",{id:`eq.${id}`,status:"eq.approved",select:fields,limit:"1"})).json();
  if(!rows[0])fail(404,"Creation unavailable");return rows[0];
}
function escape(value:unknown){
  return String(value??"").replace(/[&<>"']/g,(ch)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]!);
}
async function share(url:URL){
  const listing=await item(url.searchParams.get("id"));
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(listing.name)} · Decky Workshop</title><main><p>Decky Workshop</p><h1>${escape(listing.name)}</h1><p>${escape(listing.creator)} · v${escape(listing.version)}</p><p>${escape(listing.description)}</p><p>Find this creation in Decky → Workshop → Community.</p></main></html>`;
  return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'","X-Content-Type-Options":"nosniff","Cache-Control":"no-store"}});
}
const orders:Record<string,string>={
  featured:"featured.desc,updated_at.desc,id.asc",trending:"trend_week.desc.nullslast,trend_count.desc,id.asc",
  downloads:"downloads.desc,id.asc",latest:"published_at.desc.nullslast,id.asc",rating:"rating.desc.nullslast,rating_count.desc,id.asc",
};
async function publish(input:Row,owner:string,username?:string){
  const checked=validatePackage(input.pack);
  requireValid(input.listingId==null||uuid(input.listingId));
  const content=checked.content as Row;
  const local=checked.id as string;
  const listing=input.listingId as string|null;
  if(listing){
    const rows=await (await database("workshop_entries",{id:`eq.${listing}`,owner_id:`eq.${owner}`,local_id:`eq.${local}`,select:"version,kind,status",limit:"1"})).json();
    if(!rows[0]||rows[0].status==="removed")fail(403,"Listing ownership required");
    if(rows[0].kind!==content.type||compare(checked.version,rows[0].version)<=0)fail(409,"Submit a newer version of the same category");
  }
  const id=crypto.randomUUID();
  const entry=listing??id;
  const objectKey=`${owner}/${id}.deckypack`;
  const creator=username??checked.creator;
  const bytes=new TextEncoder().encode(JSON.stringify({...checked,id:entry,creator}));
  if(bytes.length>limit)fail(413,"Package too large");
  await service(`/storage/v1/object/${bucket}/${objectKey}`,{method:"POST",headers:{"Content-Type":"application/json","x-upsert":"false"},body:bytes});
  try{
    const result=await rpc("workshop_submit",{p_id:id,p_entry:listing,p_owner:owner,p_local:local,
      p_metadata:{name:checked.name,description:checked.description,creator,version:checked.version,
        min_version:checked.minVersion,max_version:checked.maxVersion??null,kind:content.type},p_object:objectKey});
    return body({id:await result.json(),status:"pending"},201);
  }catch(error){
    // The data row may already exist after a network timeout. Preserve any object
    // attached to a committed version.
    try{
      const attached=await (await database("workshop_versions",{id:`eq.${id}`,select:"id"})).json();
      if(!attached.length)await service(`/storage/v1/object/${bucket}/${objectKey}`,{method:"DELETE"});
    }catch{/* The private object can be inspected during maintenance. */}
    throw error;
  }
}

Deno.serve(async(request)=>{
  try{
    const address=request.headers.get("cf-connecting-ip")??request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()??"unidentified";
    if(request.method==="GET"){await rate(address,"share",60);return await share(new URL(request.url));}
    if(request.method!=="POST")return body({error:"Unsupported method"},405);
    const {action,input}=await requestBody(request);
    const user=requiredAuth.has(action)?await getUser(request):null;
    await rate(user??address,action==="download"?"download":user?"write":"read",action==="download"?12:user?15:60);
    const identity:Row=user?await (await rpc("decky_workshop_identity",{p_owner:user})).json():{};
    if(identity.suspended===true)fail(403,"Account suspended");
    if(action==="list"){
      const page=Number(input.page??0);requireValid(Number.isInteger(page)&&page>=0&&page<=200);
      const order=orders[String(input.sort??"featured")]??orders.featured;
      const filter:Record<string,string>={status:"eq.approved",select:publicFields,order,limit:"24",offset:String(page*24)};
      if(input.creator){
        requireValid(typeof input.creator==="string"&&/^[a-z][a-z0-9_]{2,23}$/.test(input.creator));
        filter.creator='eq.'+input.creator;
      }
      if(input.kind){requireValid(typeof input.kind==="string"&&kinds.includes(input.kind));filter.kind=`eq.${input.kind}`;}
      if(typeof input.search==="string"){
        const term=input.search.trim().slice(0,75).replace(/[^\p{L}\p{N} '\-]/gu,"");
        if(term)filter.name=`ilike.*${term}*`;
      }
      return body({items:await (await database("workshop_entries",filter)).json()});
    }
    if(action==="download"){
      const listing=await item(input.id,`${publicFields},current_version_id`);
      requireValid(uuid(listing.current_version_id));
      const rows=await (await database("workshop_versions",{id:`eq.${listing.current_version_id}`,entry_id:`eq.${listing.id}`,status:"eq.approved",select:"object_key",limit:"1"})).json();
      const key=rows[0]?.object_key;
      if(typeof key!=="string"||!/^[-a-f0-9]+\/[-a-f0-9]+\.deckypack$/.test(key))fail(404,"Package unavailable");
      const response=await service(`/storage/v1/object/${bucket}/${key}`);
      const data=await response.json();
      await rpc("workshop_downloaded",{p_id:listing.id});
      return body({pack:data});
    }
    if(action==="updates"){
      requireValid(Array.isArray(input.installed)&&input.installed.length<=40);
      const installed=new Map<string,unknown>();
      for(const row of input.installed){
        requireValid(row&&uuid(row.id));compare(row.version,row.version);installed.set(row.id,row.version);
      }
      if(!installed.size)return body({items:[]});
      const rows:Row[]=await (await database("workshop_entries",{id:`in.(${[...installed.keys()].join(",")})`,status:"eq.approved",select:publicFields,limit:"40"})).json();
      return body({items:rows.filter(row=>compare(row.version,installed.get(String(row.id)))>0)});
    }
    if(action==="publish"&&user)return await publish(input,user,typeof identity.username==="string"?identity.username:undefined);
    if(action==="private"&&user){
      const entries:Row[]=await (await database("workshop_entries",{owner_id:`eq.${user}`,select:`${publicFields},status,local_id`,order:"updated_at.desc",limit:"100"})).json();
      const versions:Row[]=entries.length?await (await database("workshop_versions",{entry_id:`in.(${entries.map(e=>e.id).join(",")})`,select:"entry_id,status,version",order:"created_at.desc",limit:"250"})).json():[];
      return body({items:entries.map(entry=>{
        const latest=versions.find(v=>v.entry_id===entry.id);
        return latest&&entry.status!=="removed"?{...entry,status:latest.status,version:latest.version}:entry;
      })});
    }
    if(action==="remove"&&user){
      requireValid(uuid(input.id));
      const result=await database("workshop_entries",{id:`eq.${input.id}`,owner_id:`eq.${user}`},
        {method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({status:"removed",featured:false,updated_at:new Date().toISOString()})});
      if(!(await result.json()).length)fail(403,"Listing ownership required");
      return body({ok:true});
    }
    if(action==="rate"&&user){
      requireValid(uuid(input.id)&&[1,2,3,4,5].includes(Number(input.rating)));
      await rpc("workshop_rate_item",{p_id:input.id,p_user:user,p_rating:input.rating});
      return body({ok:true});
    }
    if(action==="report"&&user){
      requireValid(uuid(input.id)&&["inappropriate","copyright","malicious","other"].includes(String(input.reason)));
      await item(input.id,"id");
      await database("workshop_reports",{},{method:"POST",headers:{Prefer:"resolution=ignore-duplicates"},body:JSON.stringify({entry_id:input.id,reporter:user,reason:input.reason})});
      return body({ok:true});
    }
    return body({error:"Unknown Workshop action"},400);
  }catch(error){
    if(error instanceof Problem)return body({error:error.message},error.status);
    return body({error:"Workshop service unavailable"},503);
  }
});
