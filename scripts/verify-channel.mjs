import { readFile } from "node:fs/promises";
import { compare } from "../supabase/functions/workshop/validation.ts";

const [previous, next] = process.argv.slice(2);
const json=async file=>JSON.parse(await readFile(file,"utf8"));
if(compare((await json(next)).version,(await json(previous)).version)<=0){
  throw Error("The beta manifest must move forward. The rolling feed was left unchanged.");
}
