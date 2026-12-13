export const kinds = ["theme", "big-picture-theme", "wallpaper", "cover", "background", "layout", "widgets", "icons", "collection"];
const widgets = ["continue", "recent", "favorites", "added", "statistics", "hardware", "quick", "shuffle", "retro", "friends"];
const iconSlots = ["Home", "Library", "Statistics", "Performance", "Workshop", "Friends", "Settings", "Updates", "Big Picture", "Retro"];
const colors = ["main", "secondary", "raised", "accent", "text", "muted", "sidebar", "button", "border", "bigBackground", "bigAccent"];
export const limit = 8 * 1024 * 1024;
export const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);

export class Problem extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export function requireValid(value: unknown, message = "Invalid Workshop input"): asserts value {
  if (!value) throw new Problem(400, message);
}
type ObjectData = Record<string, unknown>;
function object(value: unknown): ObjectData {
  requireValid(value && typeof value === "object" && !Array.isArray(value));
  return value as ObjectData;
}
function keys(value: ObjectData, allowed: string[]) {
  requireValid(Object.keys(value).every((key) => allowed.includes(key)));
}
function bounded(value: unknown, max: number, required = true, multiline = false): value is string {
  return typeof value === "string" && new TextEncoder().encode(value).length <= max
    && (!required || value.trim().length > 0)
    && !(multiline ? /[\x00-\x08\x0b-\x1f\x7f-\x9f]/ : /[\x00-\x1f\x7f-\x9f]/).test(value);
}
function integer(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}
function versionParts(value: unknown): [bigint[], string[]] {
  requireValid(typeof value === "string" && value.length <= 60);
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/.exec(value);
  requireValid(match,"Use semantic versions");
  const pre = match[4]?.split(".") ?? [];
  requireValid(pre.every((part) => !/^0\d+$/.test(part)));
  return [match.slice(1,4).map(BigInt), pre];
}
export function compare(a:unknown, b:unknown): number {
  const [av, ap]=versionParts(a);
  const [bv, bp]=versionParts(b);
  for (let i=0;i<3;i++) if(av[i]!==bv[i]) return av[i]>bv[i]?1:-1;
  if(!ap.length||!bp.length)return Number(bp.length>0)-Number(ap.length>0);
  for(let i=0;i<Math.min(ap.length,bp.length);i++){
    if(ap[i]===bp[i])continue;
    const an=/^\d+$/.test(ap[i]),bn=/^\d+$/.test(bp[i]);
    if(an&&bn)return BigInt(ap[i])>BigInt(bp[i])?1:-1;
    if(an!==bn)return an?-1:1;
    return ap[i]>bp[i]?1:-1;
  }
  return Math.sign(ap.length-bp.length);
}
function validateImage(value: unknown) {
  // Decky re-encodes selected images locally before publishing. Only accept bounded
  // baseline/progressive JPEG containers here. Desktop clients decode them again.
  requireValid(typeof value === "string" && value.length>16 && value.length <= 2796208 && /^[A-Za-z0-9+/]+={0,2}$/.test(value));
  let raw: string;
  try {raw=atob(value);} catch {throw new Problem(400,"Invalid package image");}
  const byte=(n:number)=>raw.charCodeAt(n);
  requireValid(byte(0)===255&&byte(1)===216&&byte(raw.length-2)===255&&byte(raw.length-1)===217);
  let dimensions=false, scan=false;
  for(let p=2;p+3<raw.length;){
    requireValid(byte(p)===255);
    const marker=byte(p+1);
    if(marker===255){p++;continue;}
    const length=(byte(p+2)<<8)|byte(p+3);
    requireValid(length>=2&&p+2+length<=raw.length);
    if([192,193,194].includes(marker)){
      requireValid(length>=8);
      const h=(byte(p+5)<<8)|byte(p+6), w=(byte(p+7)<<8)|byte(p+8);
      requireValid(w>0&&h>0&&w<=1600&&h<=900);
      dimensions=true;
    }
    if(marker===218){scan=true;break;}
    p+=2+length;
  }
  requireValid(dimensions&&scan);
}
function target(value:unknown){
  const v=object(value);keys(v,["title","platform"]);
  requireValid(bounded(v.title,300)&&bounded(v.platform??"",90,false));
}
function layout(value:unknown){
  const v=object(value);keys(v,["widgets","sizes","limits"]);
  requireValid(Array.isArray(v.widgets)&&v.widgets.length<=widgets.length&&v.widgets.every(x=>typeof x==="string"&&widgets.includes(x))&&new Set(v.widgets).size===v.widgets.length);
  const selected=v.widgets as string[];
  for(const [id,size] of Object.entries(object(v.sizes??{})))requireValid(selected.includes(id)&&integer(size,1,2));
  for(const [id,n] of Object.entries(object(v.limits??{})))requireValid(selected.includes(id)&&["continue","recent","favorites","added"].includes(id)&&integer(n,1,12));
  return selected;
}
export function validatePackage(value: unknown): ObjectData{
  const pack=object(value);keys(pack,["format","id","name","description","creator","version","minVersion","maxVersion","rights","previews","content"]);
  requireValid(pack.format===1&&typeof pack.id==="string"&&/^(?!decky-)[a-z0-9-]{1,80}$/.test(pack.id)&&pack.rights===true);
  requireValid(bounded(pack.name,120)&&bounded(pack.description,4000,false,true)&&bounded(pack.creator,60));
  versionParts(pack.version);versionParts(pack.minVersion);
  if(pack.maxVersion!=null)requireValid(compare(pack.maxVersion,pack.minVersion)>=0);
  requireValid(Array.isArray(pack.previews)&&pack.previews.length<=3);
  for(const preview of pack.previews)validateImage(preview);
  const content=object(pack.content);
  requireValid(typeof content.type==="string"&&kinds.includes(content.type));
  switch(content.type){
    case "theme":case "big-picture-theme":{
      keys(content,["type","style","image"]);
      const style=object(content.style);
      keys(style,[...colors,"radius","shadow","spacing","font","card","blur","opacity"]);
      for(const key of colors) requireValid(typeof style[key]==="string"&&/^#[0-9A-Fa-f]{6}$/.test(style[key] as string));
      requireValid(integer(style.radius,0,24)&&integer(style.shadow,0,32)&&integer(style.spacing,75,130)&&integer(style.blur,0,32)&&integer(style.opacity,0,80)
        &&["system","serif","mono"].includes(String(style.font))&&["portrait","square","landscape"].includes(String(style.card)));
      if(content.image!=null)validateImage(content.image);
      break;
    }
    case "wallpaper":
      keys(content,["type","image"]);validateImage(content.image);break;
    case "cover":case "background":
      keys(content,["type","image","target"]);validateImage(content.image);
      if(content.target!=null)target(content.target);
      break;
    case "layout":case "widgets":{
      keys(content,["type","layout"]);
      if(layout(content.layout).includes("friends")&&compare(pack.minVersion,"0.6.0")<0){
        if(pack.maxVersion!=null)requireValid(compare(pack.maxVersion,"0.6.0")>=0,"Friends activity requires Decky 0.6.0.");
        return {...pack,minVersion:"0.6.0"};
      }
      break;
    }
    case "icons":{
      keys(content,["type","icons"]);const icons=object(content.icons);keys(icons,iconSlots);
      requireValid(Object.keys(icons).length>0);
      for(const icon of Object.values(icons))validateImage(icon);
      break;
    }
    case "collection":
      keys(content,["type","games"]);requireValid(Array.isArray(content.games)&&content.games.length>0&&content.games.length<=500);
      for(const game of content.games)target(game);
      break;
  }
  return pack;
}
