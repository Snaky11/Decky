import assert from "node:assert/strict";
import test from "node:test";

const host="https://test-workshop.example";
const listingId="00000000-0000-4000-8000-000000000001";
const userId="00000000-0000-4000-8000-000000000002";
const entry={
  id:listingId,name:"Example",description:"Approved example",creator:"Creator",kind:"layout",version:"1.0.0",
  min_version:"0.5.0",published_at:"2025-01-01T12:00:00Z",downloads:0,rating:null,rating_count:0,
};
let handler: (request:Request)=>Promise<Response>;
const seen:URL[]=[];
const mock = globalThis as typeof globalThis & { Deno: unknown };
mock.Deno={
  env:{get:(key:string)=>({
    SUPABASE_URL:host,
    SUPABASE_SECRET_KEYS:'{"default":"sb_secret_test_only"}',
    SUPABASE_PUBLISHABLE_KEYS:'{"default":"sb_publishable_test_only"}',
  } as Record<string,string>)[key]},
  serve:(receive:typeof handler)=>{handler=receive;},
};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
const original=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const url=new URL(String(input));seen.push(url);
  if(url.pathname==="/auth/v1/user"){
    const headers=new Headers(init?.headers);
    assert.equal(headers.get("apikey"),"sb_publishable_test_only");
    const ok=headers.get("authorization")==="Bearer example-user";
    return ok?json({id:userId}):json({},401);
  }
  const headers=new Headers(init?.headers);
  assert.equal(headers.get("apikey"),"sb_secret_test_only");
  assert.equal(headers.has("authorization"),false);
  if(url.pathname==="/rest/v1/rpc/workshop_take_rate")return json(true);
  if(url.pathname==="/rest/v1/rpc/decky_workshop_identity")return json({username:"test_creator",suspended:false});
  if(url.pathname==="/rest/v1/workshop_entries"){
    if(init?.method==="PATCH"){
      assert.equal(url.searchParams.get("owner_id"),`eq.${userId}`);
      return json([]);
    }
    if(url.searchParams.has("owner_id"))return json([]);
    assert.equal(url.searchParams.get("status"),"eq.approved");
    return json([entry]);
  }
  throw Error(`Unexpected fixture URL ${url.pathname}`);
};
await import("./index.ts");
const api=(action:string,input:unknown={},token?:string)=>handler(new Request(`${host}/functions/v1/workshop`,{
  method:"POST",body:JSON.stringify({action,input}),
  headers:token?{authorization:`Bearer ${token}`}:{},
}));
test("public browse returns only approved items and hides owner identity",async()=>{
  const response=await api("list",{sort:"rating"});
  assert.equal(response.status,200);
  assert.equal((await response.json()).items[0].id,listingId);
  assert(!seen.find(url=>url.pathname==="/rest/v1/workshop_entries")!.searchParams.get("select")!.includes("owner_id"));
});
test("moderated writes require a verified user and removal requires ownership",async()=>{
  for(const action of ["publish","rate","report","remove","private"])assert.equal((await api(action,{id:listingId})).status,401);
  assert.equal((await api("remove",{id:listingId},"invalid-token")).status,401);
  assert.equal((await api("remove",{id:listingId},"example-user")).status,403);
});
test.after(()=>{globalThis.fetch=original;});
