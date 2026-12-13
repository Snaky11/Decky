import { useConnected } from './connected-state';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ArrowDown, ArrowUp, Boxes, Download, ExternalLink, Heart, ImagePlus, LayoutTemplate, Palette, Pencil, Plus, Search, Upload, X } from 'lucide-react';
import { call, date, defaultWidgets, gamePlatform, sections, type Game, type NoticeKind, type Section, type Settings, type Snapshot } from './model';
import { Dialog, Empty } from './widgets';

export const categories={
  theme:'Themes',wallpaper:'Wallpapers',cover:'Game covers',background:'Game backgrounds',layout:'Dashboard layouts',
  widgets:'Widget configurations',icons:'Custom icons',collection:'Game collections','big-picture-theme':'Big Picture themes',
} as const;
type Kind=keyof typeof categories;
export type Notify=(message:string,error?:boolean,kind?:NoticeKind)=>void;
type Target={title:string;platform:string};
type Layout={widgets:Section[];sizes:Partial<Record<Section,1|2>>;limits:Partial<Record<Section,number>>};
const baseStyle={
  main:'#0a0a0a',secondary:'#141414',raised:'#1c1c1c',accent:'#cefa75',text:'#ffffff',muted:'#a0a0a0',
  sidebar:'#101010',button:'#1c1c1c',border:'#292929',bigBackground:'#0a0a0a',bigAccent:'#cefa75',
  radius:10,shadow:0,spacing:100,font:'system',card:'portrait',blur:8,opacity:25,
};
export type StudioStyle=typeof baseStyle;
type Content=
  | {type:'theme'|'big-picture-theme';style:StudioStyle;image?:string|null}
  | {type:'layout'|'widgets';layout:Layout}
  | {type:'wallpaper'|'cover'|'background';image:string;target?:Target}
  | {type:'icons';icons:Record<string,string>}
  | {type:'collection';games:Target[]};
type Pack={format:1;id:string;name:string;description:string;creator:string;version:string;minVersion:string;maxVersion?:string|null;rights:boolean;previews:string[];content:Content};
type Listing={id:string;name:string;description:string;creator:string;version:string;minVersion:string;maxVersion:string|null;kind:Kind;official:boolean;installed:boolean;active:boolean;draft:boolean;favorite:boolean;rollback:boolean;hasPreview:boolean;updated:number;bytes:number};
type History={action:string;name:string;time:number};
export type WorkshopEffects={theme:StudioStyle|null;bigTheme:StudioStyle|null;wallpaper:string|null;bigWallpaper:string|null;layout:Layout|null;icons:Record<string,string>;art:[string,'cover'|'background'][]};
export const emptyEffects:WorkshopEffects={theme:null,bigTheme:null,wallpaper:null,bigWallpaper:null,layout:null,icons:{},art:[]};
const text=(error:unknown)=>error instanceof Error?error.message:String(error);
const image=(encoded:string)=>`data:image/jpeg;base64,${encoded}`;
const editorIcons=['Home','Library','Statistics','Performance','Workshop','Friends','Settings','Updates','Big Picture','Retro'];
const creationId=()=>crypto.randomUUID();
const isArtwork=(content:Content):content is Extract<Content,{image:string}>=>['wallpaper','cover','background'].includes(content.type);
function contrastFor(color:string) {
  const [r,g,b]=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b>.179?'#101010':'#ffffff';
}
export function studioVariables(style?:StudioStyle|null,big=false){
  if(!style)return {} as CSSProperties;
  const accent=big?style.bigAccent:style.accent;
  return {
    '--bg':big?style.bigBackground:style.main,'--side':style.sidebar,'--panel':style.secondary,'--raised':style.raised,
    '--hover':`color-mix(in srgb, ${style.raised}, ${style.text} 7%)`,'--text':style.text,'--muted':style.muted,'--quiet':style.muted,
    '--line':style.border,'--accent':accent,'--accent-ink':contrastFor(accent),'--studio-button':style.button,
    '--decky-radius':`${style.radius}px`,'--studio-radius':`${style.radius}px`,
    '--studio-shadow':style.shadow?`0 6px ${style.shadow}px #0005`:'none','--studio-space':`${style.spacing/100}rem`,
    '--studio-card':style.card==='square'?'1 / 1':style.card==='landscape'?'16 / 10':'2 / 3',
    fontFamily:style.font==='serif'?'Georgia, serif':style.font==='mono'?'Consolas, monospace':undefined,
    colorScheme:contrastFor(big?style.bigBackground:style.main)==='#101010'?'light':'dark',
  } as CSSProperties;
}
function blank(kind:Kind,data:Snapshot):Content{
  switch(kind){
    case 'theme': case 'big-picture-theme':return {type:kind,style:{...baseStyle,accent:data.settings.accent,bigAccent:data.settings.accent,radius:data.settings.appearance.radius}};
    case 'layout': case 'widgets':return {type:kind,layout:{widgets:data.settings.dashboard,sizes:data.settings.widgetSizes,limits:{}}};
    case 'wallpaper': case 'cover': case 'background':return {type:kind,image:''};
    case 'icons':return {type:kind,icons:{}};
    case 'collection':return {type:kind,games:[]};
  }
}
function newPack(kind:Kind,data:Snapshot):Pack{
  return {format:1,id:creationId(),name:'',description:'',creator:'',version:'1.0.0',minVersion:'0.5.0',maxVersion:null,rights:false,previews:[],content:blank(kind,data)};
}
function Preview({content}:{content:Content}){
  if(isArtwork(content)&&content.image)return <img className="work-preview-image" src={image(content.image)} alt="Creation preview"/>;
  if(content.type==='theme'||content.type==='big-picture-theme'){
    const style=content.style;
    return <div className="work-theme-preview" style={studioVariables(style,content.type==='big-picture-theme')}>
      {content.image&&<img aria-hidden="true" src={image(content.image)} style={{opacity:style.opacity/100,filter:`blur(${style.blur}px)`}} alt=""/>}
      <aside><span className="mark-mini"/><span>Home</span><span>Library</span><span>Settings</span></aside>
      <section><small>Decky</small><h3>Game library</h3><div className="work-preview-cards"><i/><i/><i/></div><span className="button primary">Play</span></section>
    </div>;
  }
  if(content.type==='layout'||content.type==='widgets')return <div className="work-layout-preview">
    {content.layout.widgets.map(w=><div key={w} className={content.layout.sizes[w]===2?'wide':''}><LayoutTemplate size={16}/><span>{sections[w]}{content.layout.limits[w]&&` · ${content.layout.limits[w]} items`}</span></div>)}
  </div>;
  if(content.type==='icons')return <div className="work-icon-preview">{Object.entries(content.icons).map(([key,value])=><span key={key}><img src={image(value)} alt=""/>{key}</span>)}</div>;
  if(content.type==='collection')return <ul className="work-targets">{content.games.slice(0,12).map((game,index)=><li key={index}>{game.title} {game.platform&&<small>{game.platform}</small>}</li>)}</ul>;
  return <div className="work-placeholder"><ImagePlus size={26}/></div>;
}
const colors:[keyof StudioStyle,string][]=[
  ['main','Main background'],['secondary','Secondary background'],['raised','Game cards'],['accent','Accent'],['text','Primary text'],
  ['muted','Secondary text'],['sidebar','Sidebar'],['button','Buttons'],['border','Borders'],['bigBackground','Big Picture background'],['bigAccent','Big Picture accent'],
];
const ranges:[keyof StudioStyle,string,number,number][]=[
  ['radius','Corner radius',0,24],['shadow','Shadow',0,32],['spacing','Spacing',75,130],['blur','Background blur',0,32],['opacity','Background opacity',0,80],
];
function ThemeEditor({style,set,background,pick,clear,data,notify}:{
  style:StudioStyle;set:(style:StudioStyle)=>void;background?:string|null;pick:()=>void;clear:()=>void;data:Snapshot;notify:Notify;
}){
  const [legacy,setLegacy]=useState<{name:string}[]>([]);
  useEffect(()=>{void call<{name:string}[]>('themes').then(setLegacy).catch(()=>{});},[]);
  return <>
    <div className="buttons">{legacy.length>0&&<label className="field">Start from a saved theme<select value="" onChange={e=>{
      if(e.target.value)void call<StudioStyle>('workshop_legacy_theme',{name:e.target.value}).then(set).catch(error=>notify(text(error),true));
    }}><option value="">Choose theme</option>{legacy.map(t=><option key={t.name}>{t.name}</option>)}</select></label>}
      <button className="button" onClick={()=>set({...baseStyle,accent:data.settings.accent,bigAccent:data.settings.accent})}>Restore default palette</button>
      <button className="button" onClick={pick}>Choose background image</button>{background&&<button className="button" onClick={clear}>Remove background</button>}
    </div>
    <div className="work-controls">
      {colors.map(([key,label])=><div className="work-field" key={key}><label>{label}<input type="color" value={String(style[key])} onChange={e=>set({...style,[key]:e.target.value})}/></label>
        <button className="text-btn" aria-label={`Reset ${label}`} onClick={()=>set({...style,[key]:baseStyle[key]})}>Reset</button></div>)}
      {ranges.map(([key,label,min,max])=><div className="work-field" key={key}><label>{label} <small>{style[key]}</small><input type="range" min={min} max={max} value={style[key]} onChange={e=>set({...style,[key]:Number(e.target.value)})}/></label>
        <button className="text-btn" aria-label={`Reset ${label}`} onClick={()=>set({...style,[key]:baseStyle[key]})}>Reset</button></div>)}
      <label className="field">Typography<select value={style.font} onChange={e=>set({...style,font:e.target.value})}><option value="system">Windows system</option><option value="serif">Georgia</option><option value="mono">Consolas</option></select></label>
      <label className="field">Game card shape<select value={style.card} onChange={e=>set({...style,card:e.target.value})}><option value="portrait">Portrait</option><option value="square">Square</option><option value="landscape">Landscape</option></select></label>
    </div>
  </>;
}
function LayoutEditor({layout,set}:{layout:Layout;set:(layout:Layout)=>void}){
  const grabbed=useRef<Section|undefined>(undefined);
  const move=(from:number,to:number)=>{
    if(from<0||to<0||to>=layout.widgets.length||from===to)return;
    const widgets=[...layout.widgets];const [item]=widgets.splice(from,1);widgets.splice(to,0,item);set({...layout,widgets});
  };
  const remove=(id:Section)=>{
    const sizes={...layout.sizes},limits={...layout.limits};delete sizes[id];delete limits[id];
    set({widgets:layout.widgets.filter(w=>w!==id),sizes,limits});
  };
  return <><div className="buttons">
    <label className="field">Layout preset<select value="" onChange={e=>{
      if(e.target.value==='default')set({widgets:[...defaultWidgets],sizes:{},limits:{}});
      if(e.target.value==='retro')set({widgets:['continue','retro','favorites','shuffle'],sizes:{retro:2},limits:{favorites:6}});
      if(e.target.value==='monitor')set({widgets:['hardware','statistics','recent'],sizes:{hardware:2},limits:{}});
    }}><option value="">Choose preset</option><option value="default">Decky default</option><option value="retro">Retro session</option><option value="monitor">System monitor</option></select></label>
    <label className="field">Add widget<select value="" onChange={e=>{if(e.target.value)set({...layout,widgets:[...layout.widgets,e.target.value as Section]});}}><option value="">Choose widget</option>{Object.entries(sections).filter(([w])=>!layout.widgets.includes(w as Section)).map(([w,name])=><option value={w} key={w}>{name}</option>)}</select></label>
  </div>
  {layout.widgets.map((w,index)=><div className="setting-row" key={w} draggable onDragStart={()=>{grabbed.current=w;}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(grabbed.current)move(layout.widgets.indexOf(grabbed.current),index);grabbed.current=undefined;}}>
    <strong>{sections[w]}</strong><div className="buttons">
      <select aria-label={`${sections[w]} width`} value={layout.sizes[w]??1} onChange={e=>set({...layout,sizes:{...layout.sizes,[w]:Number(e.target.value) as 1|2}})}><option value="1">Half width</option><option value="2">Full width</option></select>
      {['continue','recent','favorites','added'].includes(w)&&<select aria-label={`${sections[w]} item limit`} value={layout.limits[w]??(w==='continue'?1:4)} onChange={e=>set({...layout,limits:{...layout.limits,[w]:Number(e.target.value)}})}>{Array.from({length:12},(_,i)=>i+1).map(n=><option value={n} key={n}>{n} items</option>)}</select>}
      <button className="icon-btn" aria-label={`Move ${sections[w]} up`} disabled={index===0} onClick={()=>move(index,index-1)}><ArrowUp size={17}/></button>
      <button className="icon-btn" aria-label={`Move ${sections[w]} down`} disabled={index===layout.widgets.length-1} onClick={()=>move(index,index+1)}><ArrowDown size={17}/></button>
      <button className="icon-btn danger" aria-label={`Remove ${sections[w]}`} onClick={()=>remove(w)}><X size={17}/></button>
    </div></div>)}</>;
}
function Editor({initial,data,notify,close,saved,online}:{initial:Pack;data:Snapshot;notify:Notify;close:()=>void;saved:(id:string)=>void;online:boolean}){
  const [pack,setPack]=useState(initial);
  const [game,setGame]=useState('');
  const [slot,setSlot]=useState(editorIcons[0]);
  const [stage,setStage]=useState(0);
  const [busy,setBusy]=useState(false);
  const patch=(value:Partial<Pack>)=>setPack(current=>({...current,...value}));
  const content=(value:Content)=>patch({content:value});
  const choose=async(apply:(value:string)=>void)=>{
    try{const value=await call<string|null>('workshop_image');if(value)apply(value);}catch(error){notify(text(error),true);}
  };
  async function saveDraft(){
    setBusy(true);
    try{saved(await call<string>('workshop_save',{pack,draft:true}));close();notify('Workshop draft saved.');}
    catch(error){notify(text(error),true);}finally{setBusy(false);}
  }
  const target=data.games.find(g=>g.id===game);
  const c=pack.content;
  const updateTitle=c.type==='theme'||c.type==='big-picture-theme'?'Theme Studio':c.type==='layout'||c.type==='widgets'?'Dashboard Studio':'Create a package';
  return <Dialog title={updateTitle} close={close} className="controller-dialog workshop-dialog">
    <div className="work-editor-grid"><div>
      <div className="tabs"><button aria-pressed={stage===0} onClick={()=>setStage(0)}>Create</button><button aria-pressed={stage===1} onClick={()=>setStage(1)}>Listing preview</button></div>
      {stage===0?<><label className="field">Category<select value={c.type} onChange={e=>content(blank(e.target.value as Kind,data))}>{Object.entries(categories).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
      <label className="field">Title<input value={pack.name} onChange={e=>patch({name:e.target.value})} maxLength={120}/></label>
      <label className="field">Creator display name<input value={pack.creator} onChange={e=>patch({creator:e.target.value})} maxLength={80}/></label>
      <label className="field">Description<textarea value={pack.description} onChange={e=>patch({description:e.target.value})} rows={3} maxLength={3000}/></label>
      <div className="experience-columns">
        <label className="field">Package version<input value={pack.version} onChange={e=>patch({version:e.target.value})} maxLength={40}/></label>
        <label className="field">Minimum Decky version<input value={pack.minVersion} onChange={e=>patch({minVersion:e.target.value})} maxLength={40}/></label>
        <label className="field">Maximum Decky version<input placeholder="Any newer version" value={pack.maxVersion??''} onChange={e=>patch({maxVersion:e.target.value||null})} maxLength={40}/></label>
      </div>
      {(c.type==='theme'||c.type==='big-picture-theme')&&<ThemeEditor style={c.style} set={style=>content({...c,style})} background={c.image} data={data} notify={notify} pick={()=>void choose(v=>content({...c,image:v}))} clear={()=>content({...c,image:null})}/>}
      {(c.type==='layout'||c.type==='widgets')&&<LayoutEditor layout={c.layout} set={layout=>content({...c,layout})}/>}
      {isArtwork(c)&&<div className="buttons"><button className="button" onClick={()=>void choose(v=>content({...c,image:v}))}><ImagePlus size={16}/> {c.image?'Change image':'Choose image'}</button>
        {c.type!=='wallpaper'&&<label className="field">Suggested game<select value={c.target?data.games.find(g=>g.name===c.target?.title&&gamePlatform(g)===c.target?.platform)?.id??'':''} onChange={e=>{
          const g=data.games.find(g=>g.id===e.target.value);content({...c,target:g?{title:g.name,platform:gamePlatform(g)}:undefined});
        }}><option value="">Any game</option>{data.games.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}</div>}
      {c.type==='icons'&&<><div className="buttons"><select aria-label="Navigation icon" value={slot} onChange={e=>setSlot(e.target.value)}>{editorIcons.map(icon=><option key={icon}>{icon}</option>)}</select>
        <button className="button" onClick={()=>void choose(v=>content({...c,icons:{...c.icons,[slot]:v}}))}>Choose icon image</button>
        {c.icons[slot]&&<button className="button" onClick={()=>{const icons={...c.icons};delete icons[slot];content({...c,icons});}}>Remove icon</button>}</div></>}
      {c.type==='collection'&&<><div className="buttons"><select aria-label="Collection game" value={game} onChange={e=>setGame(e.target.value)}><option value="">Choose game</option>{data.games.map(g=><option value={g.id} key={g.id}>{g.name} · {gamePlatform(g)}</option>)}</select>
        <button className="button" disabled={!target||c.games.some(g=>g.title===target.name&&g.platform===gamePlatform(target))} onClick={()=>{if(target)content({...c,games:[...c.games,{title:target.name,platform:gamePlatform(target)}]});}}>Add game</button></div>
        {c.games.map((g,i)=><div className="setting-row" key={i}><span>{g.title} · {g.platform}</span><button className="icon-btn" aria-label={`Remove ${g.title}`} onClick={()=>content({...c,games:c.games.filter((_,index)=>index!==i)})}><X size={16}/></button></div>)}</>}
      <div className="buttons"><button className="button" disabled={pack.previews.length>=3} onClick={()=>void choose(v=>patch({previews:[...pack.previews,v]}))}>Add preview image</button>
        {pack.previews.map((_,i)=><button className="text-btn" key={i} onClick={()=>patch({previews:pack.previews.filter((_,n)=>n!==i)})}>Remove preview {i+1}</button>)}</div>
      <label className="check-label work-rights"><input type="checkbox" checked={pack.rights} onChange={e=>patch({rights:e.target.checked})}/> I have permission to distribute the included assets.</label></>:
      <div className="work-listing-preview"><h3>{pack.name||'Untitled creation'}</h3><p className="muted">{categories[c.type]} · v{pack.version}{pack.creator&&` · ${pack.creator}`}</p><p>{pack.description}</p>
        {pack.previews.map((asset,i)=><img className="work-preview-image" key={i} src={image(asset)} alt={`Preview ${i+1}`}/>)}</div>}
      <div className="dialog-actions"><button className="button" onClick={close}>Cancel</button><button className="button primary" disabled={busy||!pack.name.trim()} onClick={()=>void saveDraft()}>Save draft</button></div>
      {stage===1&&!online&&<p className="muted">Online publishing is unavailable. Export the saved draft to share it as a file.</p>}
    </div><div className="work-live-preview"><h3>Live preview</h3><Preview content={c}/></div></div>
  </Dialog>;
}

type Catalog={items:Listing[];history:History[];storage:number};
const previews=new Map<string,Promise<string|null>>();
function previewFor(item:Listing){
  const key=`${item.id}:${item.version}:${item.updated}`;
  const old=previews.get(key);
  if(old)return old;
  const request=call<string|null>('workshop_preview',{id:item.id}).catch(()=>null);
  if(previews.size>=48){const first=previews.keys().next().value;if(first)previews.delete(first);}
  previews.set(key,request);
  return request;
}
function Card({item,open}:{item:Listing;open:()=>void}){
  const ref=useRef<HTMLButtonElement>(null);
  const [preview,setPreview]=useState<string|null>(null);
  useEffect(()=>{
    if(!item.hasPreview||!ref.current)return;
    let live=true;
    const observer=new IntersectionObserver(entries=>{
      if(entries[0]?.isIntersecting){observer.disconnect();void previewFor(item).then(src=>{if(live)setPreview(src);});}
    },{rootMargin:'160px'});
    observer.observe(ref.current);return()=>{live=false;observer.disconnect();};
  },[item.id,item.updated,item.hasPreview]);
  const Icon=item.kind==='theme'||item.kind==='big-picture-theme'?Palette:item.kind==='layout'||item.kind==='widgets'?LayoutTemplate:Boxes;
  return <button ref={ref} className="work-card" onClick={open}>
    <div className={`work-card-image art-${item.id.startsWith('decky-')?item.id.slice(6):'generic'}`}>{preview?<img src={preview} loading="lazy" alt=""/>:<Icon size={36} strokeWidth={1.25}/>}</div>
    <div className="work-card-text"><strong>{item.name}</strong><span>{categories[item.kind]}{item.creator&&` · ${item.creator}`}</span>
      {item.active&&<small>Applied</small>}{item.draft&&<small>Draft</small>}{item.installed&&!item.active&&<small>Installed</small>}</div>
  </button>;
}

function ArtworkManager({items,data,open,create,notify}:{items:Listing[];data:Snapshot;open:(id:string)=>void;create:(kind:Kind)=>void;notify:Notify}){
  const [selected,setSelected]=useState('');
  const game=data.games.find(g=>g.id===selected);
  const [query,setQuery]=useState('');
  const list=data.games.filter(g=>g.name.toLowerCase().includes(query.toLowerCase())).slice(0,100);
  async function reset(kind:'cover'|'background'){
    if(!game)return;
    try{await call('workshop_restore_art',{gameId:game.id,kind});notify('Original artwork restored.');}catch(error){notify(text(error),true);}
  }
  return <section className="section"><header className="section-heading"><h2>Game artwork</h2><div className="buttons">
    <button className="button" onClick={()=>create('cover')}>Import cover</button><button className="button" onClick={()=>create('background')}>Import background</button></div></header>
    <div className="buttons"><label className="field">Find a game<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <label className="field">Game<select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose a game</option>{list.map(g=><option value={g.id} key={g.id}>{g.name} · {gamePlatform(g)}</option>)}</select></label>
      <button className="button" disabled={!game} onClick={()=>void reset('cover')}>Restore original cover</button>
      <button className="button" disabled={!game} onClick={()=>void reset('background')}>Restore original background</button>
    </div>
    {!items.length?<Empty title="No artwork packages yet" description="Import an image, save an artwork draft, and install it from My Workshop."/>:<div className="work-grid">{items.map(item=><Card key={item.id} item={item} open={()=>open(item.id)}/>)}</div>}
  </section>;
}
function Creation({item,pack,data,action,exportPack,edit,duplicate,close,notify,busy,online,onPublish}:{
  item?:Listing;pack:Pack;data:Snapshot;action:(id:string,action:string)=>void;exportPack:()=>void;edit:()=>void;duplicate:()=>void;close:()=>void;notify:Notify;
  busy:boolean;online:boolean;onPublish:()=>void;
}){
  const [game,setGame]=useState('');
  const [preview,setPreview]=useState(-1);
  const [confirm,setConfirm]=useState(false);
  const c=pack.content;
  const art=c.type==='cover'||c.type==='background';
  const suggested=art&&c.target?data.games.find(g=>g.name===c.target?.title&&gamePlatform(g)===c.target?.platform):undefined;
  const id=game||suggested?.id||'';
  const [applied,setApplied]=useState(false);
  async function applyArt(){
    try{await call('workshop_art',{id:pack.id,gameId:id,kind:c.type});setApplied(true);notify('Artwork applied.');}
    catch(error){notify(text(error),true);}
  }
  return <Dialog title={pack.name} close={close} className="controller-dialog workshop-dialog">
    <div className="work-detail-grid"><div>{preview<0?<Preview content={c}/>:<img className="work-preview-image" src={image(pack.previews[preview])} alt={`Preview ${preview+1}`}/>}
      {!!pack.previews.length&&<div className="buttons"><button className="button" onClick={()=>setPreview(-1)}>Creation preview</button>{pack.previews.map((_,i)=><button className="button" key={i} onClick={()=>setPreview(i)}>Image {i+1}</button>)}</div>}</div>
      <div><p className="muted">{categories[c.type]} · v{pack.version}{pack.creator&&` · ${pack.creator}`}</p>
        <p>{pack.description}</p><p className="muted">Decky {pack.minVersion}{pack.maxVersion?`–${pack.maxVersion}`:' or newer'}{item?.updated?` · Updated ${date(item.updated)}`:''}</p>
        {item?.official&&<p className="muted">Official Decky creation</p>}
        <div className="buttons">
          {!item?.installed&&<button className="button primary" data-pad-initial disabled={busy} onClick={()=>action(pack.id,'install')}>Install</button>}
          {item?.installed&&!art&&<button className="button primary" data-pad-initial disabled={busy} onClick={()=>action(pack.id,item.active?'disable':'enable')}>{item.active?'Disable':'Apply'}</button>}
          {item&&<button className="button" onClick={()=>action(pack.id,'favorite')}><Heart size={16}/>{item.favorite?'Unfavorite':'Favorite'}</button>}
          {item?.draft&&<button className="button" onClick={edit}><Pencil size={16}/> Edit draft</button>}
          <button className="button" onClick={duplicate}>Duplicate</button>
          {!item?.official&&item&&<button className="button" onClick={exportPack}><Download size={16}/> Export package</button>}
          {online&&!item?.official&&item&&<button className="button" onClick={onPublish}>Publish draft</button>}
          {item?.rollback&&<button className="button" onClick={()=>action(pack.id,'rollback')}>Restore previous version</button>}
          {(item?.installed||item?.draft)&&<button className="button danger" onClick={()=>setConfirm(true)}>{item.draft?'Delete draft':'Uninstall'}</button>}
        </div>
        {art&&item?.installed&&<div className="buttons section"><label className="field">Apply to a game<select value={id} onChange={e=>{setGame(e.target.value);setApplied(false);}}>
          <option value="">Choose a game</option>{data.games.map(g=><option key={g.id} value={g.id}>{g.name} · {gamePlatform(g)}</option>)}</select></label>
          <button className="button primary" disabled={!id||applied} onClick={()=>void applyArt()}>{applied?'Applied':'Apply artwork'}</button></div>}
      </div></div>
    {confirm&&<Dialog title="Remove this creation?" close={()=>setConfirm(false)} className="controller-dialog">
      <p>Decky will remove the package and its applied customization. Your game data and saved preferences will remain available.</p>
      <div className="dialog-actions"><button className="button" data-pad-initial onClick={()=>setConfirm(false)}>Cancel</button><button className="button danger" onClick={()=>{setConfirm(false);action(pack.id,'remove');}}>Remove creation</button></div>
    </Dialog>}
  </Dialog>;
}
type RemoteStatus={configured:boolean;displayName:string|null};
export function Workshop({data,notify,save,discord,big=false,manage=false,studioActive}:{
  studioActive?:(active:boolean)=>void;
  data:Snapshot;notify:Notify;save:(patch:Partial<Settings>)=>Promise<boolean>;discord:()=>void;big?:boolean;manage?:boolean;
}) {
  const [catalog,setCatalog]=useState<Catalog>({items:[],history:[],storage:0});
  const [loaded,setLoaded]=useState(false);
  const [page,setPage]=useState<'discover'|'mine'|'artwork'|'community'>(manage?'mine':'discover');
  const [kind,setKind]=useState<Kind|'all'>('all');
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(24);
  const [selected,setSelected]=useState<Pack>();
  const [editing,setEditing]=useState<Pack>();
  useEffect(()=>{
    studioActive?.(editing?.content.type==='theme'||editing?.content.type==='big-picture-theme');
    return ()=>studioActive?.(false);
  },[editing?.content.type,studioActive]);
  const [incoming,setIncoming]=useState<Pack>();
  const [publish,setPublish]=useState<Pack>();
  const [reset,setReset]=useState(false);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState<RemoteStatus>({configured:false,displayName:null});
  const [filter,setFilter]=useState<'all'|'installed'|'drafts'|'favorites'>('all');
  const [updates,setUpdates]=useState<Remote[]>([]);
  const run=async(job:()=>Promise<unknown>,message?:string)=>{
    setBusy(true);
    try{await job();if(message)notify(message,false,'updates');return true;}catch(error){notify(text(error),true);return false;}finally{setBusy(false);}
  };
  useEffect(()=>{
    let live=true;
    const refresh=()=>void call<Catalog>('workshop_list').then(result=>{if(live){setCatalog(result);setLoaded(true);}}).catch(e=>{if(live){setLoaded(true);notify(text(e),true);}});
    refresh();
    void call<RemoteStatus>('workshop_online_status').then(result=>{if(live)setStatus(result);}).catch(()=>{});
    const sub=listen('workshop-changed',()=>{previews.clear();refresh();});
    const account=listen('decky-account-changed',()=>{void call<RemoteStatus>('workshop_online_status').then(result=>{if(live)setStatus(result);}).catch(()=>{});});
    return()=>{live=false;void sub.then(stop=>stop()).catch(()=>{});void account.then(stop=>stop()).catch(()=>{});};
  },[notify]);
  const show=(id:string)=>void run(async()=>setSelected(await call<Pack>('workshop_get',{id})));
  const create=(category:Kind)=>setEditing(newPack(category,data));
  const action=(id:string,action:string)=>void run(async()=>{
    await call('workshop_action',{id,action});
    if(action==='remove')setSelected(undefined);
    if(action==='rollback')setSelected(await call('workshop_get',{id}));
  },action==='install'?'Workshop creation installed.':undefined);
  const matches=useMemo(()=>catalog.items.filter(item=>{
    if(kind!=='all'&&item.kind!==kind)return false;
    if(query&&![item.name,item.description,item.creator,categories[item.kind]].some(value=>value.toLowerCase().includes(query.toLowerCase().trim())))return false;
    if(page==='discover')return item.official||item.installed;
    if(!item.installed&&!item.draft&&!item.favorite)return false;
    return filter==='all'||filter==='installed'&&item.installed||filter==='drafts'&&item.draft||filter==='favorites'&&item.favorite;
  }),[catalog,kind,query,page,filter]);
  const current=catalog.items.find(item=>item.id===selected?.id);
  return <div className={big?'bp-pane bp-shelves workshop-screen':'screen workshop-screen'}>
    <header className="page-heading"><div><h1>Workshop</h1><p>{status.configured?'Browse free Decky creations.':'Official Decky creations and your local packages.'}</p></div>
      <div className="buttons">{!big&&<><button className="button" disabled={busy} onClick={()=>void run(async()=>{const pack=await call<Pack|null>('workshop_file',{action:'import'});if(pack)setIncoming(pack);})}><Upload size={17}/> Import package</button>
        <button className="button primary" onClick={()=>create('theme')}><Plus size={18}/> {status.configured?'Create and publish':'Create a package'}</button></>}</div>
    </header>
    <div className="tabs" aria-label="Workshop pages">
      <button aria-pressed={page==='discover'} data-pad-initial onClick={()=>setPage('discover')}>Discover</button>
      <button aria-pressed={page==='mine'} onClick={()=>setPage('mine')}>My Workshop</button>
      {!big&&<button aria-pressed={page==='artwork'} onClick={()=>setPage('artwork')}>Artwork manager</button>}
      {status.configured&&<button aria-pressed={page==='community'} onClick={()=>setPage('community')}>Community</button>}
    </div>
    {page==='discover'&&<><section className="work-feature">
      <div><span>Official Decky creations</span><h2>Make Decky yours</h2><p>Browse built-in themes and layouts, or import a package of your own.</p>
        <div className="buttons"><button className="button" onClick={()=>setPage('mine')}>Installed content</button>
          {!!data.settings.discord&&<button className="button" onClick={discord}><ExternalLink size={16}/> Discord community</button>}</div></div>
      <div className="work-feature-art" aria-hidden="true"><div/><div/><div/></div>
    </section>{!status.configured&&<p className="muted work-offline">Online publishing and community rankings are unavailable. Local previews, installation, and file sharing work offline.</p>}</>}
    {(page==='discover'||page==='mine')&&<>
      <div className="library-controls work-search"><label className="searchbox"><Search size={17}/><input type="search" placeholder="Search creations" aria-label="Search creations" value={query} onChange={e=>{setQuery(e.target.value);setLimit(24);}}/></label>
        <select aria-label="Workshop category" value={kind} onChange={e=>{setKind(e.target.value as Kind|'all');setLimit(24);}}><option value="all">All categories</option>{Object.entries(categories).map(([key,name])=><option value={key} key={key}>{name}</option>)}</select>
        {page==='mine'&&<select aria-label="My Workshop filter" value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="all">All saved content</option><option value="installed">Installed</option><option value="drafts">Drafts</option><option value="favorites">Favorites</option></select>}
      </div>
      {matches.length>0?<div className="work-grid">{matches.slice(0,limit).map(item=><Card key={item.id} item={item} open={()=>show(item.id)}/>)}</div>:
        <Empty title={loaded?'No creations in this view':'Loading Workshop'} description={loaded?'Change the category or create, import, or install a package.':'Reading your local catalog.'}/>}
      {limit<matches.length&&<button className="button" onClick={()=>setLimit(limit+24)}>Show more creations</button>}
    </>}
    {page==='mine'&&<section className="experience-panel section"><h2>Workshop storage</h2><p className="muted">{(catalog.storage/1048576).toFixed(2)} MiB of local packages and saved versions.</p>
      <div className="buttons">
        {!big&&<><button className="button" onClick={()=>create('theme')}>Theme Studio</button><button className="button" onClick={()=>create('layout')}>Dashboard Studio</button></>}
        <button className="button" onClick={()=>setReset(true)}>Restore saved appearance and layouts</button>
        {status.configured&&!big&&<label className="check-label"><input type="checkbox" checked={data.settings.workshopAutoUpdates} onChange={e=>void save({workshopAutoUpdates:e.target.checked})}/> Download compatible Workshop updates automatically</label>}
      </div>
      {catalog.history.length>0&&<details className="work-history"><summary>Import and export history</summary>{catalog.history.slice(0,30).map((row,index)=><div className="rank-row" key={index}><span>{row.action} · {row.name}</span><span>{date(row.time)}</span></div>)}</details>}
      {!big&&<div className="buttons"><button className="text-btn" onClick={()=>void run(()=>call('workshop_storage'))}>Open Workshop storage</button><button className="text-btn" onClick={()=>{previews.clear();notify('Workshop preview cache cleared.');}}>Clear preview cache</button></div>}
      {status.configured&&<div className="section"><h3>Content updates</h3><button className="button" disabled={busy} onClick={()=>void run(async()=>{
        const items=await checkWorkshopUpdates(false);setUpdates(items);notify(items.length?`${items.length} Workshop updates available.`:'Your installed Workshop content is up to date.',false,'updates');
      })}>Check for content updates</button>{updates.map(item=><div className="setting-row" key={item.id}><strong>{item.name} · v{item.version}</strong><button className="button" disabled={busy} onClick={()=>void run(async()=>setIncoming(await onlineCall<Pack>('download',{id:item.id})))}>Preview update</button></div>)}</div>}
    </section>}
    {page==='artwork'&&<ArtworkManager items={catalog.items.filter(i=>i.kind==='cover'||i.kind==='background')} data={data} open={show} create={create} notify={notify}/>}
    {page==='community'&&status.configured&&<OnlineWorkshop catalog={catalog} status={status} setStatus={setStatus} notify={notify} install={setIncoming} data={data} offered={big}/>}
    {selected&&<Creation item={current} pack={selected} data={data} action={action} edit={()=>{setEditing(selected);setSelected(undefined);}} duplicate={()=>{
      setEditing({...selected,id:creationId(),name:`${selected.name.slice(0,110)} copy`,creator:'',rights:false});setSelected(undefined);
    }} exportPack={()=>void run(()=>call('workshop_file',{action:'export',id:selected.id}))} close={()=>setSelected(undefined)} notify={notify} busy={busy} online={status.configured} onPublish={()=>{setPublish(selected);setSelected(undefined);}}/>}
    {editing&&<Editor key={editing.id} initial={editing} data={data} close={()=>setEditing(undefined)} saved={show} notify={notify} online={status.configured}/>}
    {incoming&&<Dialog title={`Install ${incoming.name}?`} close={()=>setIncoming(undefined)} className="controller-dialog">
      <Preview content={incoming.content}/><p>{categories[incoming.content.type]} · v{incoming.version} · Decky {incoming.minVersion} or newer</p>
      <p className="muted">The package is stored locally. Apply it from My Workshop when you’re ready.</p>
      <div className="dialog-actions"><button className="button" onClick={()=>setIncoming(undefined)}>Cancel</button><button className="button primary" disabled={busy} onClick={()=>{
        void run(async()=>{const existed=catalog.items.some(x=>x.id===incoming.id);const id=await call<string>('workshop_save',{pack:incoming,draft:false});setIncoming(undefined);show(id);notify(existed?'Workshop package updated.':'Workshop package imported.',false,'updates');});
      }}>Install package</button></div></Dialog>}
    {publish&&<Publish pack={publish} status={status} close={()=>setPublish(undefined)} notify={notify}/>}
    {reset&&<Dialog title="Disable all Workshop customizations?" close={()=>setReset(false)} className="controller-dialog">
      <p>Your saved themes, layouts, packages, and game artwork will remain available.</p><div className="dialog-actions"><button className="button" onClick={()=>setReset(false)}>Cancel</button><button className="button danger" onClick={()=>{setReset(false);action('','reset');}}>Disable customizations</button></div>
    </Dialog>}
  </div>;
}

type Remote={
  id:string;name:string;description:string;creator:string;kind:Kind;version:string;min_version:string;
  updated_at:string;published_at:string|null;downloads:number;rating:number|null;rating_count:number;featured:boolean;status?:string;local_id?:string;
};
const onlineCall=<T,>(action:string,payload:Record<string,unknown>={})=>call<T>('workshop_online',{action,payload});
export async function checkWorkshopUpdates(apply:boolean){
  const online=await call<RemoteStatus>('workshop_online_status');
  if(!online.configured)return [];
  const {items}=await call<Catalog>('workshop_list');
  const installed=items.filter(i=>i.installed&&!i.official).slice(0,40).map(i=>({id:i.id,version:i.version}));
  if(!installed.length)return [];
  const {items:updates}=await onlineCall<{items:Remote[]}>('updates',{installed});
  if(!apply)return updates;
  const complete:Remote[]=[];
  for(const entry of updates.slice(0,8)){
    try{const pack=await onlineCall<Pack>('download',{id:entry.id});await call('workshop_save',{pack,draft:false});complete.push(entry);}catch{/* Preserve the installed version when an update is unavailable. */}
  }
  return complete;
}
function Publish({pack,status,close,notify}:{pack:Pack;status:RemoteStatus;close:()=>void;notify:Notify}){
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [entries,setEntries]=useState<Remote[]>([]);
  const [listingId,setListingId]=useState('');
  useEffect(()=>{if(status.displayName)void onlineCall<{items:Remote[]}>('private').then(v=>setEntries(v.items.filter(i=>i.local_id===pack.id))).catch(e=>notify(text(e),true));},[status.displayName,pack.id,notify]);
  return <Dialog title="Submit for Workshop review" close={close} className="controller-dialog workshop-dialog">
    {!status.displayName?<p>Sign in from the Community tab to publish a creation.</p>:<>
      <div className="work-detail-grid"><Preview content={pack.content}/><div><h3>{pack.name}</h3><p>{pack.description}</p>
        <p className="muted">{status.displayName} · {categories[pack.content.type]} · v{pack.version}</p>
        {entries.length>0&&<label className="field">Published listing<select value={listingId} onChange={e=>setListingId(e.target.value)}><option value="">Create a listing</option>{entries.map(item=><option key={item.id} value={item.id}>{item.name} · {item.status}</option>)}</select></label>}
        <label className="check-label"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I have permission to share this content and all included assets.</label>
        {!pack.rights&&<p className="muted">Save the draft with its distribution confirmation before submitting.</p>}
      </div></div>
      <div className="dialog-actions"><button className="button" onClick={close}>Cancel</button><button className="button primary" disabled={!confirmed||!pack.rights||busy} onClick={async()=>{
        setBusy(true);try{await onlineCall('publish',{id:pack.id,listingId:listingId||null,rights:true});notify('Creation submitted for moderation.');close();}
        catch(e){notify(text(e),true);}finally{setBusy(false);}
      }}>Submit for review</button></div></>}
  </Dialog>;
}

function OnlineWorkshop({catalog,status,setStatus,notify,install,data,offered=false}:{
  catalog:Catalog;status:RemoteStatus;setStatus:(status:RemoteStatus)=>void;notify:Notify;install:(pack:Pack)=>void;data?:Snapshot;offered?:boolean;
}){
  const connected=useConnected();
  const [items,setItems]=useState<Remote[]>([]);
  const [mine,setMine]=useState<Remote[]>([]);
  const [sort,setSort]=useState('featured');
  const [kind,setKind]=useState('');
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  const [page,setPage]=useState(0);
  const [shareBase,setShareBase]=useState('');
  const [selected,setSelected]=useState<Remote>();
  const [busy,setBusy]=useState(false);
  const [email,setEmail]=useState('');
  const [display,setDisplay]=useState('');
  const [code,setCode]=useState('');
  const [signing,setSigning]=useState(false);
  const [rating,setRating]=useState(5);
  const [report,setReport]=useState('inappropriate');
  const [showShare,setShowShare]=useState(false);
  const [message,setMessage]=useState('');
  const [remove,setRemove]=useState<Remote>();
  const [owned,setOwned]=useState(false);
  const [favoritesOnly,setFavoritesOnly]=useState(false);
  const [creator,setCreator]=useState('');
  const input={sort,kind,search,page,creator};
  function refreshMine(){if(status.displayName)void onlineCall<{items:Remote[]}>('private').then(v=>setMine(v.items)).catch(e=>notify(text(e),true));}
  useEffect(()=>{
    let live=true;
    setMessage('Loading community creations…');
    const fetchItems=favoritesOnly&&connected
      ?connected.execute<{items:Remote[];shareBase?:string}>('workshopFavorites',{},false)
      :onlineCall<{items:Remote[];shareBase?:string}>('list',input);
    void fetchItems.then(result=>{
      if(live){setItems(result.items);if(result.shareBase)setShareBase(result.shareBase);setMessage(result.items.length?'':favoritesOnly?'No account favorites yet.':'No approved creations match this view.');}
    }).catch(error=>{if(live){setItems([]);setMessage(text(error));}});
    return()=>{live=false;};
  },[sort,kind,search,page,creator,favoritesOnly,connected?.community?.workshopFavorites.join(',')]);
  useEffect(()=>{refreshMine();},[status.displayName]);
  async function perform(job:()=>Promise<void>){setBusy(true);try{await job();}catch(e){notify(text(e),true);}finally{setBusy(false);}}
  const share=selected&&shareBase?`${shareBase}?id=${encodeURIComponent(selected.id)}`:'';
  const installed=catalog.items.find(i=>i.id===selected?.id&&i.installed);
  return <section className="section">
    <div className="buttons">{!offered&&(status.displayName?<><span className="muted">Signed in as {status.displayName}</span><button className="button" onClick={()=>void perform(async()=>{setStatus(await onlineCall('logout'));setMine([]);setOwned(false);})}>Sign out</button>
      <button className="button" aria-pressed={owned} onClick={()=>setOwned(!owned)}>My submissions</button></>:<button className="button" onClick={()=>setSigning(true)}>Creator sign-in</button>)}
      {!offered&&connected?.community?.profile&&<button className="button" aria-pressed={favoritesOnly} onClick={()=>{setOwned(false);setFavoritesOnly(!favoritesOnly);setPage(0);}}>Account favorites</button>}
      {!!data?.settings.discord&&<button className="button" onClick={()=>void call('open_discord').catch(e=>notify(text(e),true))}>Community showcase and support</button>}</div>
    {owned?<div className="experience-panel section"><h2>My submissions</h2>{!mine.length&&<p className="muted">No submissions yet.</p>}{mine.map(entry=><div className="setting-row" key={entry.id}><span><strong>{entry.name}</strong><p>{entry.status} · v{entry.version}</p></span><button className="button danger" disabled={entry.status==='removed'} onClick={()=>setRemove(entry)}>Remove listing</button></div>)}</div>:<>
      {!favoritesOnly&&<form className="library-controls" onSubmit={e=>{e.preventDefault();setSearch(query);setPage(0);}}>
        <label className="searchbox"><Search size={17}/><input aria-label="Search community creations" value={query} type="search" onChange={e=>setQuery(e.target.value)}/></label>
        <button className="button">Search</button>
        <select aria-label="Community ordering" value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}><option value="featured">Featured</option><option value="trending">Trending</option><option value="downloads">Most downloaded</option><option value="latest">Recently published</option><option value="rating">Top rated</option></select>
        <select aria-label="Community category" value={kind} onChange={e=>{setKind(e.target.value);setPage(0);}}><option value="">All categories</option>{Object.entries(categories).map(([key,name])=><option value={key} key={key}>{name}</option>)}</select>
      </form>}
      {creator&&<button className="button" onClick={()=>{setCreator('');setPage(0);}}>Clear creator filter for @{creator}</button>}
      {message&&<p className="muted" role="status">{message}</p>}
      <div className="work-grid">{items.map(item=><button key={item.id} className="work-card" onClick={()=>{setSelected(item);setShowShare(false);}}>
        <div className="work-card-image art-generic"><Boxes size={36}/></div>
        <div className="work-card-text"><strong>{item.name}</strong><span>{item.creator} · {categories[item.kind]}</span>{item.featured&&<small>Featured</small>}</div>
      </button>)}</div>
      {!favoritesOnly&&<div className="buttons"><button className="button" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</button><button className="button" disabled={items.length!==24} onClick={()=>setPage(page+1)}>Next</button></div>}
    </>}
    {selected&&<Dialog title={selected.name} close={()=>setSelected(undefined)} className="controller-dialog workshop-dialog">
      <p className="muted">{selected.creator} · {categories[selected.kind]} · v{selected.version} · Decky {selected.min_version} or newer</p>
      {/^[a-z][a-z0-9_]{2,23}$/.test(selected.creator)&&<button className="button" onClick={()=>{setCreator(selected.creator);setPage(0);setSelected(undefined);}}>Browse this creator</button>}
      <p>{selected.description}</p><p className="muted">{selected.published_at&&`Published ${new Date(selected.published_at).toLocaleDateString()} · `}Updated {new Date(selected.updated_at).toLocaleDateString()}</p>
      {connected?.community?.profile&&<button className="button" disabled={busy} onClick={()=>void perform(async()=>{await connected.execute('workshopFavorite',{entry:selected.id,favorite:!connected.community?.workshopFavorites.includes(selected.id)});})}>{connected.community.workshopFavorites.includes(selected.id)?'Remove account favorite':'Save to account favorites'}</button>}
      <p className="muted">{selected.downloads} downloads{selected.rating!==null&&` · ${selected.rating.toFixed(1)} / 5 from ${selected.rating_count} ratings`}</p>
      <div className="buttons"><button className="button primary" disabled={busy||installed?.version===selected.version} onClick={()=>void perform(async()=>{install(await onlineCall<Pack>('download',{id:selected.id}));setSelected(undefined);})}>
        {installed?installed.version===selected.version?'Installed':'Preview update':'Download and preview'}</button>
        {share&&<button className="button" onClick={()=>{setShowShare(true);void navigator.clipboard?.writeText(share).then(()=>notify('Workshop link copied.')).catch(()=>{});}}>Share creation</button>}</div>
      {showShare&&<label className="field">Listing link<input readOnly value={share} onFocus={e=>e.target.select()}/></label>}
      {!offered&&status.displayName&&<div className="buttons section">
        <select aria-label="Rating" value={rating} onChange={e=>setRating(Number(e.target.value))}>{[1,2,3,4,5].map(n=><option value={n} key={n}>{n} / 5</option>)}</select>
        <button className="button" disabled={busy} onClick={()=>void perform(async()=>{await onlineCall('rate',{id:selected.id,rating});notify('Rating saved.');})}>Rate</button>
        <select aria-label="Report reason" value={report} onChange={e=>setReport(e.target.value)}><option value="inappropriate">Inappropriate text or images</option><option value="copyright">Copyright violation</option><option value="malicious">Malicious package</option><option value="other">Other violation</option></select>
        <button className="button" disabled={busy} onClick={()=>void perform(async()=>{await onlineCall('report',{id:selected.id,reason:report});notify('Report submitted for review.');})}>Report</button>
      </div>}
    </Dialog>}
    {signing&&<Dialog title="Creator sign-in" close={()=>setSigning(false)} className="controller-dialog">
      <p className="muted">Publishing, ratings, and reports require sign-in. Your email stays private. Public browsing stays available without an account.</p>
      <label className="field">Email<input value={email} type="email" onChange={e=>setEmail(e.target.value)}/></label>
      <div className="buttons"><button className="button" disabled={!email||busy} onClick={()=>void perform(async()=>{await onlineCall('otp',{email});notify('Check your email for the sign-in code.');})}>Send sign-in code</button></div>
      <label className="field">Display name<input value={display} maxLength={60} onChange={e=>setDisplay(e.target.value)}/></label>
      <label className="field">Email code<input value={code} inputMode="numeric" onChange={e=>setCode(e.target.value)}/></label>
      <div className="dialog-actions"><button className="button primary" disabled={!email||!code||!display||busy} onClick={()=>void perform(async()=>{setStatus(await onlineCall('login',{email,code,displayName:display}));setCode('');setEmail('');setSigning(false);})}>Sign in</button></div>
    </Dialog>}
    {remove&&<Dialog title="Remove this public listing?" close={()=>setRemove(undefined)} className="controller-dialog">
      <p>{remove.name} will be withdrawn from public browsing. Installed copies will remain on the devices where they were saved.</p>
      <div className="dialog-actions"><button className="button" onClick={()=>setRemove(undefined)}>Cancel</button><button className="button danger" onClick={()=>void perform(async()=>{await onlineCall('remove',{id:remove.id});setRemove(undefined);refreshMine();})}>Remove listing</button></div>
    </Dialog>}
  </section>;
}
