import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const workshopWebhook=process.env.DECKY_WORKSHOP_WEBHOOK_URL;
const releaseWebhook=process.env.DECKY_RELEASE_WEBHOOK_URL;
if(!workshopWebhook&&!releaseWebhook)throw Error("Configure at least one announcement channel on the server.");
function webhook(value){
  const url=new URL(value);
  if(url.origin!=="https://discord.com"||!/^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)||url.search||url.hash||url.username||url.password) {
    throw Error("Expected an official Discord HTTPS webhook URL.");
  }
  return url;
}
async function send(channel,title,url){
  const result=await fetch(webhook(channel),{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({allowed_mentions:{parse:[]},embeds:[{title:title.slice(0,240),url}]})
  });
  if(!result.ok)throw Error(`Discord delivery failed with status ${result.status}`);
}

if(workshopWebhook){
  const base=new URL(process.env.SUPABASE_URL??"");
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(base.protocol!=="https:"||base.username||base.password||!key)throw Error("Configure the Supabase server URL and service role.");
  const headers={apikey:key,Authorization:`Bearer ${key}`};
  const endpoint=new URL("/rest/v1/workshop_announcements",base);
  endpoint.search=new URLSearchParams({sent_at:"is.null",select:"id,version_id,workshop_entries(id,name,status,current_version_id)",order:"id.asc",limit:"15"});
  const pending=await fetch(endpoint,{headers,redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!pending.ok)throw Error("Could not read the Workshop announcement queue.");
  for(const row of await pending.json()){
    const entry=row.workshop_entries;
    if(entry?.status==="approved"&&entry.current_version_id===row.version_id){
      await send(workshopWebhook,`Decky Workshop · ${entry.name}`,new URL(`/functions/v1/workshop?id=${encodeURIComponent(entry.id)}`,base).href);
    }
    const completion=new URL("/rest/v1/workshop_announcements",base);
    completion.search=new URLSearchParams({id:`eq.${row.id}`,sent_at:"is.null"});
    const saved=await fetch(completion,{method:"PATCH",redirect:"error",headers:{...headers,"Content-Type":"application/json"},
      signal:AbortSignal.timeout(10000),body:JSON.stringify({sent_at:new Date().toISOString()})});
    if(!saved.ok)throw Error("Could not acknowledge the Workshop announcement.");
  }
}
if(releaseWebhook){
  const repository=process.env.DECKY_GITHUB_REPOSITORY??"";
  if(!/^[-\w.]+\/[-\w.]+$/.test(repository))throw Error("Set the official GitHub repository in OWNER/REPOSITORY form.");
  const stateFile=resolve(process.env.DECKY_ANNOUNCE_STATE??"decky-announce-state.json");
  let state={};
  try{state=JSON.parse(await readFile(stateFile,"utf8"));}catch(error){if(error.code!=="ENOENT")throw error;}
  const response=await fetch(`https://api.github.com/repos/${repository}/releases/latest`,{redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error("The official stable release could not be read.");
  const entry=await response.json();
  if(typeof entry.tag_name!=="string"||entry.draft||entry.prerelease)throw Error("Expected a published stable release.");
  if(state.tag!==entry.tag_name){
    const url=`https://github.com/${repository}/releases/tag/${encodeURIComponent(entry.tag_name)}`;
    await send(releaseWebhook,`Decky ${entry.tag_name} is available`,url);
    await writeFile(`${stateFile}.tmp`,JSON.stringify({tag:entry.tag_name}),{mode:0o600});
    await rename(`${stateFile}.tmp`,stateFile);
  }
}
