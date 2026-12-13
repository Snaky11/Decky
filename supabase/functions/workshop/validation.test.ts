import assert from "node:assert/strict";
import test from "node:test";
import { compare, validatePackage } from "./validation.ts";

const valid = () => ({
  format:1,id:"test-draft",name:"An example layout",description:"Test layout",creator:"QA",version:"1.2.0",
  minVersion:"0.5.0",maxVersion:null,rights:true,previews:[],
  content:{type:"layout",layout:{widgets:["recent","retro"],sizes:{"recent":2},limits:{"recent":3}}}
});
test("valid declarative package and numeric SemVer ordering",()=>{
  assert.equal(validatePackage(valid()).id,"test-draft");
  assert.equal(compare("0.5.10","0.5.9"),1);
  assert.equal(compare("0.6.0-beta.2","0.6.0-beta.11"),-1);
  assert.equal(compare("0.6.0","0.6.0-beta.11"),1);
  assert.equal(compare("0.6.0+other","0.6.0+metadata"),0);
  assert.throws(()=>compare("1.0.0-01","1.0.0"));
});
test("reject unrecognized fields, executable data, paths and missing asset rights",()=>{
  for(const patch of [
    {id:"../../../escape"},{id:"decky-pretend-official"},{rights:false},{minVersion:"x"},
    {previewPath:"C:\\secret"},{previews:[Buffer.from("MZ executable content").toString("base64")]},
    {content:{type:"layout",layout:{widgets:["customScript"]}}},
    {content:{type:"layout",layout:{widgets:["recent"],command:"launch"}}},
    {content:{type:"cover",image:"https://example.invalid/image.svg"}},
  ])assert.throws(()=>validatePackage({...valid(),...patch}));
});
test("Friends activity packages require a client that supports the widget",()=>{
  const pack={...valid(),content:{type:"layout",layout:{widgets:["friends"]}}};
  assert.equal(validatePackage(pack).minVersion,"0.6.0");
  assert.throws(()=>validatePackage({...pack,maxVersion:"0.5.1"}));
});
