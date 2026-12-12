import { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ArrowLeft, FolderOpen, Gamepad2, HardDrive, Plus, RefreshCw, Shuffle } from 'lucide-react';
import { call, canLaunch, playtime, type Emulation, type Emulator, type Game, type NoticeKind, type RetroGame, type Settings, type Snapshot } from './model';
import { Dialog, Empty, GameCard, SearchField } from './widgets';

export type Notify = (message:string, error?:boolean, kind?:NoticeKind)=>void;
type Save = (patch:Partial<Settings>)=>Promise<boolean>;
type Catalog = {kind:string;systems:string[];site:string}[];
type Report = {visited:number;added:number;skipped:number;unavailable:number;cancelled:boolean};
type Installation = {id:string;installed:boolean;version:string|null};
type Backup = {id:string;created:number;file:string;bytes:number};
type Saves = {saveFile:string|null;backups:Backup[]};
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const newId=()=>crypto.randomUUID();
const unique=(items:string[])=>[...new Set(items)].sort((a,b)=>a.localeCompare(b));
export function compatibleEmulator(emulator:Emulator,console:string) {
  return emulator.systems.includes(console);
}
export function gameEmulator(game:Game,prefs:Emulation) {
  return prefs.emulators.find(e=>e.id===game.retroEmulator);
}
function useCatalog(){
  const [catalog,setCatalog]=useState<{adapters:Catalog;consoles:string[]}>({adapters:[],consoles:[]});
  useEffect(()=>{void call<typeof catalog>('retro_catalog').then(setCatalog).catch(()=>{});},[]);
  return catalog;
}
const selectPath=(kind:'exe'|'core'|'file'|'folder')=>call<string|null>('retro_pick',{kind});
const items=(raw:string)=>unique(raw.split(',').map(s=>s.trim()).filter(Boolean));
export function useRetroScan(notify:Notify) {
  const [busy,setBusy]=useState(false);
  const [report,setReport]=useState<Report>();
  const running=useRef(false);
  useEffect(()=>{
    const cleanup=listen<Report>('retro-scan-progress',({payload})=>setReport(payload));
    return()=>{void cleanup.then(stop=>stop()).catch(()=>{});};
  },[]);
  async function scan() {
    if(running.current)return;
    running.current=true;setBusy(true);setReport(undefined);
    try {
      const result=await call<Report>('retro_scan');
      setReport(result);
      if(!result.cancelled) notify(`Retro scan complete. ${result.added} added.`,false,'scan');
      return result;
    }catch(e){notify(errorText(e),true);}
    finally{running.current=false;setBusy(false);}
  }
  return {busy,report,scan,cancel:()=>void call('retro_cancel').catch(e=>notify(errorText(e),true))};
}
function ScanProgress({scan}: {scan:ReturnType<typeof useRetroScan>}) {
  const {report,busy}=scan;
  const status=busy?`Scanning folders… ${report?.visited??0} entries checked`:report?(report.cancelled?'Scan cancelled.':`${report.added} added · ${report.visited} checked · ${report.skipped} skipped · ${report.unavailable} unavailable folders`):'';
  return <><button className="button" disabled={busy} onClick={()=>void scan.scan()}><RefreshCw size={16}/> Scan retro folders</button>
    {busy&&<button className="button" onClick={scan.cancel}>Cancel scan</button>}{status&&<span className="muted" role="status">{status}</span>}</>;
}

export function RetroScreen({data,open,like,shuffle,manage,back,notify,big=false}:{
  data:Snapshot;open:(g:Game)=>void;like:(g:Game)=>void;shuffle:(scope:string)=>void;manage?:()=>void;back?:()=>void;notify:Notify;big?:boolean;
}) {
  const [consoleName,setConsole]=useState('');
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(30);
  const [mode,setMode]=useState<'console'|'recent'|'favorites'|'added'>('console');
  const scan=useRetroScan(notify);
  const retro=useMemo(()=>data.games.filter(g=>g.retro),[data.games]);
  const counts=useMemo(()=>{
    const map=new Map<string,number>();
    retro.forEach(g=>{const key=g.retro!.console;map.set(key,(map.get(key)??0)+1);});
    return [...map].sort(([a],[b])=>a.localeCompare(b));
  },[retro]);
  const filtered=useMemo(()=>retro.filter(game=>{
    if(mode==='recent'&&!game.lastPlayed || mode==='favorites'&&!game.favorite || mode==='console'&&consoleName&&game.retro?.console!==consoleName)return false;
    const term=query.toLocaleLowerCase().trim();
    return !term||[game.name,game.retro?.console??'',game.retro?.metadata.title??'',...game.tags,...game.collections].some(t=>t.toLocaleLowerCase().includes(term));
  }).sort((a,b)=>(mode==='recent'?(b.lastPlayed??0)-(a.lastPlayed??0):mode==='added'?b.added-a.added:0)||a.name.localeCompare(b.name)),[retro,mode,consoleName,query]);
  const heading=mode==='recent'?'Recently played':mode==='favorites'?'Favorites':mode==='added'?'Recently imported':consoleName||'All retro games';
  const choice=(kind:typeof mode,name='')=>{setMode(kind);setConsole(name);setLimit(30);};
  return <div className={big?'bp-pane bp-shelves retro-screen':'screen retro-screen'}>
    <header className="page-heading"><div>{back&&<button className="text-btn" onClick={back}><ArrowLeft size={16}/> Library</button>}
      <h1>Retro</h1><p>{retro.length} games · {playtime([...retro,...data.hidden.filter(g=>g.retro)].reduce((sum,g)=>sum+g.played,0))} played</p></div>
      <div className="buttons">{manage&&<button className="button" onClick={manage}>Emulator Manager</button>}
        <button className="button" onClick={()=>shuffle(consoleName?'console:'+consoleName:'retro')} disabled={!retro.some(g=>canLaunch(g)&&(!consoleName||g.retro?.console===consoleName))}><Shuffle size={18}/> Retro Shuffle</button>
        {!big&&<ScanProgress scan={scan}/>}</div>
    </header>
    <div className="tabs" aria-label="Retro views">
      <button data-pad-initial aria-pressed={mode==='console'&&!consoleName} onClick={()=>choice('console')}>Consoles</button>
      <button aria-pressed={mode==='recent'} onClick={()=>choice('recent')}>Recently played</button>
      <button aria-pressed={mode==='favorites'} onClick={()=>choice('favorites')}>Favorites</button>
      <button aria-pressed={mode==='added'} onClick={()=>choice('added')}>Recently imported</button>
    </div>
    {mode==='console'&&counts.length>0&&<div className="retro-consoles" aria-label="Console collections">
      {counts.map(([name,count])=><button key={name} className="button retro-console" aria-pressed={name===consoleName} onClick={()=>choice('console',name===consoleName?'':name)}>
        <Gamepad2 size={21}/><span><strong>{name}</strong><small>{count} {count===1?'game':'games'}</small></span>
      </button>)}
    </div>}
    {retro.length>0&&<><div className="section-heading"><h2>{heading}</h2>{!big&&<SearchField value={query} set={value=>{setQuery(value);setLimit(30);}}/>}</div>
      {filtered.length>0?<div className="game-grid retro-grid">{filtered.slice(0,limit).map(game=><GameCard key={game.id} game={game}
        art={data.settings.artwork} running={data.running.includes(game.id)} open={()=>open(game)} like={()=>like(game)}/>)}</div>:<Empty title="No games in this view" description="Choose another console or filter."/>}
      {limit<filtered.length&&<button className="button" onClick={()=>setLimit(limit+30)}>Show more games</button>}</>}
    {!retro.length&&<Empty title="Your retro library is empty" description="Use the Emulator Manager to configure an emulator and import games." action={manage&&<button className="button" onClick={manage}>Open Emulator Manager</button>}/>}
  </div>;
}

function EmulatorEditor({initial,catalog,consoles,save,close,notify}:{
  initial:Emulator;catalog:Catalog;consoles:string[];save:(emulator:Emulator)=>Promise<boolean>;close:()=>void;notify:Notify;
}) {
  const [draft,setDraft]=useState(initial);
  const [saving,setSaving]=useState(false);
  const change=(patch:Partial<Emulator>)=>setDraft(current=>({...current,...patch}));
  async function pick(kind:'exe'|'core'|'folder',key:'exe'|'core'|'saveDir'|'configDir'){
    try{const path=await selectPath(kind);if(path)change({[key]:path});}catch(e){notify(errorText(e),true);}
  }
  function kind(value:string){
    const preset=catalog.find(a=>a.kind===value);
    change({kind:value,name:draft.name===draft.kind||!draft.name?value:draft.name,systems:preset?.systems??[],
      args:['Custom','Citron'].includes(value)?['{game}']:[],core:''});
  }
  return <Dialog title={initial.exe?'Edit emulator':'Add emulator'} className="controller-dialog retro-dialog" close={close}>
    <form onSubmit={async e=>{e.preventDefault();setSaving(true);if(await save(draft))close();else setSaving(false);}}>
      <label className="field">Emulator<select value={draft.kind} onChange={e=>kind(e.target.value)}>{[...catalog.map(a=>a.kind),'Custom'].map(name=><option key={name}>{name}</option>)}</select></label>
      <label className="field">Display name<input value={draft.name} maxLength={90} required onChange={e=>change({name:e.target.value})}/></label>
      <div className="setting-row"><span><strong>Windows executable</strong><p className="retro-path">{draft.exe||'Choose an installed or portable executable.'}</p></span><button type="button" className="button" onClick={()=>void pick('exe','exe')}>Choose executable</button></div>
      {!!catalog.find(a=>a.kind===draft.kind)?.site&&<button type="button" className="text-btn" onClick={()=>void call('retro_open',{id:draft.kind,action:'website'}).catch(e=>notify(errorText(e),true))}>Official emulator site</button>}
      {draft.kind==='RetroArch'||draft.kind==='Custom'?<div className="field"><strong>Compatible systems</strong><div className="buttons retro-checks">
        {consoles.map(c=><label className="chip" key={c}><input type="checkbox" checked={draft.systems.includes(c)} onChange={e=>change({systems:e.target.checked?[...draft.systems,c]:draft.systems.filter(s=>s!==c)})}/> {c}</label>)}
      </div></div>:<p className="muted">{draft.systems.join(' · ')}</p>}
      {draft.kind==='RetroArch'&&<div className="setting-row"><span><strong>Libretro core</strong><p className="retro-path">{draft.core||'Choose an installed core DLL compatible with these systems.'}</p></span><button type="button" className="button" onClick={()=>void pick('core','core')}>Choose core</button></div>}
      <label className="field">Launch arguments<textarea rows={4} value={draft.args.join('\n')} onChange={e=>change({args:e.target.value.split('\n')})}/>
        <small>One argument per line. {['Custom','Citron'].includes(draft.kind)?'Put {game} on its own line where the emulator expects the game path.':'Decky adds the game path and built-in launch flags.'}</small></label>
      {(['configDir','saveDir'] as const).map(key=><div className="setting-row" key={key}><span><strong>{key==='configDir'?'Configuration directory':'Save directory'}</strong><p className="retro-path">{draft[key]||'Default location'}</p></span><div className="buttons"><button type="button" className="button" onClick={()=>void pick('folder',key)}>Choose</button>{draft[key]&&<button type="button" className="button" onClick={()=>change({[key]:''})}>Clear</button>}</div></div>)}
      <div className="dialog-actions"><button type="button" className="button" onClick={close}>Cancel</button>
        <button className="button primary" disabled={saving||!draft.exe||!draft.name.trim()||!draft.systems.length||draft.kind==='RetroArch'&&!draft.core}>Save emulator</button></div>
    </form>
  </Dialog>;
}

export function EmulationPanel({data,save,notify,launch}:{
  data:Snapshot;save:Save;notify:Notify;launch:(g:Game)=>void;
}) {
  const prefs=data.settings.emulation;
  const {adapters,consoles:stock}=useCatalog();
  const consoles=unique([...stock,...Object.keys(prefs.formats)]);
  const scan=useRetroScan(notify);
  const [editor,setEditor]=useState<Emulator>();
  const [detected,setDetected]=useState<Emulator[]>([]);
  const [installations,setInstallations]=useState<Installation[]>([]);
  const [detecting,setDetecting]=useState(false);
  const [wizard,setWizard]=useState(false);
  const [importConsole,setImportConsole]=useState('');
  const [chosen,setChosen]=useState('');
  const [addFormat,setAddFormat]=useState(false);
  const [system,setSystem]=useState('');
  const [extensions,setExtensions]=useState('');
  const [directory,setDirectory]=useState('');
  const [removeId,setRemoveId]=useState('');
  const savePrefs=(patch:Partial<Emulation>)=>save({emulation:{...prefs,...patch}});
  const installKey=prefs.emulators.map(e=>e.id+'='+e.exe).join('\n');
  useEffect(()=>{
    let live=true;
    void call<Installation[]>('retro_installations').then(rows=>{if(live)setInstallations(rows);}).catch(()=>{});
    return()=>{live=false;};
  },[installKey]);
  const preset=(kind:string):Emulator=>({id:newId(),kind,name:kind,exe:'',systems:adapters.find(a=>a.kind===kind)?.systems??[],
    args:['Custom','Citron'].includes(kind)?['{game}']:[],core:'',saveDir:'',configDir:''});
  async function saveEmulator(input:Emulator){
    const e={...input,name:input.name.trim(),args:input.args.filter(Boolean)};
    if(prefs.emulators.some(item=>item.id!==e.id&&item.exe.toLocaleLowerCase()===e.exe.toLocaleLowerCase()&&item.name.toLocaleLowerCase()===e.name.toLocaleLowerCase()&&item.core===e.core)){
      notify('This emulator configuration is already in Decky.',true);return false;
    }
    const emulators=prefs.emulators.some(x=>x.id===e.id)?prefs.emulators.map(x=>x.id===e.id?e:x):[...prefs.emulators,e];
    const defaults=Object.fromEntries(Object.entries(prefs.defaults).filter(([system,id])=>id!==e.id||e.systems.includes(system)));
    return savePrefs({emulators,defaults});
  }
  async function detect(pick=false) {
    setDetecting(true);
    try {
      const root=pick?await selectPath('folder'):null;
      if(pick&&!root)return;
      const found=await call<Emulator[]>('retro_detect',{root});
      setDetected(found);
      if(!found.length)notify('No supported emulator executable was found. You can add one manually.');
    }catch(e){notify(errorText(e),true);}
    finally{setDetecting(false);}
  }
  async function chooseDirectory(){
    try{
      const path=await selectPath('folder');
      if(path)setDirectory(path);
    }catch(e){notify(errorText(e),true);}
  }
  async function importGame(kind:'file'|'folder'){
    try {
      const path=await selectPath(kind);
      if(!path)return;
      await call<string>('retro_import',{path,console:importConsole});
      notify('Retro game added to the library.',false,'games');
    }catch(e){notify(errorText(e),true);}
  }
  function action(e:Emulator,action:string){void call('retro_open',{id:e.id,action}).catch(ex=>notify(errorText(ex),true));}
  return <div className="retro-settings">
    <section className="experience-panel"><header className="section-heading"><h2>Emulator Manager</h2><div className="buttons">
      <button className="button primary" onClick={()=>setWizard(true)} disabled={!adapters.length}>Setup wizard</button>
      <button className="button" onClick={()=>setEditor(preset(adapters[0]?.kind??'Custom'))}><Plus size={17}/> Add emulator</button>
    </div></header>
      <div className="buttons"><button className="button" disabled={detecting} onClick={()=>void detect()}>Detect installed emulators</button>
        <button className="button" disabled={detecting} onClick={()=>void detect(true)}>Find portable emulators</button></div>
      {detecting&&<p className="muted" role="status">Looking for emulator executables…</p>}
      {detected.map(e=><div className="setting-row" key={e.id}><span><strong>{e.name}</strong><p className="retro-path">{e.exe}</p></span>
        <button className="button" onClick={()=>setEditor({...e,id:newId(),args:e.kind==='Citron'?['{game}']:[]})}>Configure {e.name}</button></div>)}
      {!prefs.emulators.length&&<p className="muted">Add an emulator already installed on this PC or select a portable executable.</p>}
      {prefs.emulators.map(e=>{
        const status=installations.find(i=>i.id===e.id);
        return <div className="setting-row" key={e.id}><span><strong>{e.name}</strong><p>{e.kind} · {status?status.installed?status.version?`v${status.version}`:'Installed':'Executable missing':'Checking installation…'}</p><p className="retro-path">{e.exe}</p></span>
          <div className="buttons"><button className="button" onClick={()=>setEditor(e)}>Edit</button><button className="button" disabled={!status?.installed} onClick={()=>action(e,'open')}>Open</button>
            <button className="button" onClick={()=>action(e,'config')}>Config folder</button><button className="button danger" onClick={()=>setRemoveId(e.id)}>Remove</button></div></div>;
      })}
    </section>
    <section className="experience-panel"><h2>Game folders and defaults</h2>
      <div className="buttons"><button className="button" onClick={()=>void chooseDirectory()}><FolderOpen size={17}/> Add game folder</button>
        <ScanProgress scan={scan}/></div>
      {prefs.directories.map(d=><div key={d.path} className="setting-row"><span className="retro-path">{d.path}<small>{d.console||'Auto-detect unambiguous formats'}</small></span>
        <button className="button" onClick={()=>void savePrefs({directories:prefs.directories.filter(v=>v.path!==d.path)})}>Remove folder</button></div>)}
      <div className="buttons"><label className="field">Import console<select value={importConsole} onChange={e=>setImportConsole(e.target.value)}>
        <option value="">Automatic</option>{consoles.map(c=><option key={c}>{c}</option>)}</select></label>
        <button className="button" onClick={()=>void importGame('file')}>Import game file</button><button className="button" onClick={()=>void importGame('folder')}>Import game directory</button></div>
      <div className="setting-row"><label className="field">Console default<select value={chosen} onChange={e=>setChosen(e.target.value)}>
        <option value="">Choose console</option>{consoles.map(c=><option key={c}>{c}</option>)}</select></label>
        {chosen&&<label className="field">Default emulator<select value={prefs.defaults[chosen]??''} onChange={e=>{
          const defaults={...prefs.defaults};if(e.target.value)defaults[chosen]=e.target.value;else delete defaults[chosen];void savePrefs({defaults});
        }}><option value="">First compatible installation</option>{prefs.emulators.filter(e=>compatibleEmulator(e,chosen)).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
      </div>
      <button className="button" onClick={()=>setAddFormat(true)}>Add custom formats</button>
      {Object.entries(prefs.formats).map(([name,exts])=><p key={name} className="muted">{name} · {exts.join(', ')}</p>)}
    </section>
    <section className="experience-panel"><h2>Retro preferences</h2>
      {([
        ['autoscan','Scan configured folders on startup'],['fullscreen','Launch in fullscreen where supported'],
        ['metadata','Look up game titles and metadata online'],['backupAfterPlay','Back up supported saves after sessions'],
        ['minimize','Minimize Decky during emulation'],['restore','Restore Decky when the emulator closes'],
      ] as const).map(([key,label])=><label className="setting-row" key={key}><strong>{label}</strong><input aria-label={label} type="checkbox" role="switch" checked={prefs[key]} onChange={e=>void savePrefs({[key]:e.target.checked})}/></label>)}
      <p className="muted">Online lookups send game titles to Wikidata and, when configured, SteamGridDB. Configure the optional SteamGridDB key with DECKY_STEAMGRIDDB_KEY before starting Decky.</p>
      <label className="setting-row"><strong>Show retro games in</strong><select value={prefs.visibility} onChange={e=>void savePrefs({visibility:e.target.value as Emulation['visibility']})}><option value="both">Library and Retro</option><option value="library">Library only</option><option value="retro">Retro only</option></select></label>
      <label className="setting-row"><strong>Save backups per game</strong><select value={prefs.retain} onChange={e=>void savePrefs({retain:Number(e.target.value)})}>{unique(['1','3','5','10','20','30',String(prefs.retain)]).sort((a,b)=>Number(a)-Number(b)).map(n=><option key={n}>{n}</option>)}</select></label>
      <div className="setting-row"><span><strong>Backup storage</strong><p className="retro-path">{prefs.backupDir||'Decky profile'}</p></span><div className="buttons">
        <button className="button" onClick={()=>void selectPath('folder').then(path=>{if(path)void savePrefs({backupDir:path});}).catch(e=>notify(errorText(e),true))}>Choose backup folder</button>
        {prefs.backupDir&&<button className="button" onClick={()=>void savePrefs({backupDir:''})}>Use default</button>}</div></div>
    </section>
    {editor&&<EmulatorEditor key={editor.id} initial={editor} catalog={adapters} consoles={consoles} save={saveEmulator} close={()=>setEditor(undefined)} notify={notify}/>}
    {directory&&<Dialog title="Add game folder" close={()=>setDirectory('')} className="controller-dialog">
      <p className="muted retro-path">{directory}</p><label className="field">Folder console<select value={importConsole} onChange={e=>setImportConsole(e.target.value)}>
        <option value="">Automatic</option>{consoles.map(c=><option key={c}>{c}</option>)}</select></label>
      <p className="muted">Choose a console for ambiguous formats such as ISO and CHD.</p>
      <div className="dialog-actions"><button className="button primary" onClick={async()=>{
        const directories=[...prefs.directories.filter(d=>d.path.toLocaleLowerCase()!==directory.toLocaleLowerCase()),{path:directory,console:importConsole}];
        if(await savePrefs({directories}))setDirectory('');
      }}>Save folder</button></div></Dialog>}
    {addFormat&&<Dialog title="Custom console formats" close={()=>setAddFormat(false)} className="controller-dialog">
      <form onSubmit={async event=>{event.preventDefault();const formats=items(extensions.toLocaleLowerCase().replaceAll('.',''));
        if(formats.length&&await savePrefs({formats:{...prefs.formats,[system.trim()]:formats}}))setAddFormat(false);
      }}><label className="field">Console name<input value={system} onChange={e=>setSystem(e.target.value)} maxLength={90} required/></label>
        <label className="field">File extensions<input value={extensions} onChange={e=>setExtensions(e.target.value)} placeholder="e.g. a26, rom" required/></label>
        <div className="dialog-actions"><button className="button primary">Save formats</button></div></form></Dialog>}
    {removeId&&<Dialog title="Remove emulator configuration?" close={()=>setRemoveId('')} className="controller-dialog">
      <p>Games assigned to this installation will need a new emulator. Decky will keep their files and playtime.</p><div className="dialog-actions"><button className="button" onClick={()=>setRemoveId('')}>Cancel</button>
      <button className="button danger" onClick={async()=>{if(await savePrefs({emulators:prefs.emulators.filter(e=>e.id!==removeId),defaults:Object.fromEntries(Object.entries(prefs.defaults).filter(([,id])=>id!==removeId))}))setRemoveId('');}}>Remove configuration</button></div></Dialog>}
    {wizard&&<SetupWizard data={data} catalog={adapters} create={preset} savePrefs={savePrefs} notify={notify} launch={launch} close={()=>setWizard(false)}/>}
  </div>;
}

function SetupWizard({data,catalog,create,savePrefs,notify,launch,close}:{
  data:Snapshot;catalog:Catalog;create:(kind:string)=>Emulator;savePrefs:(p:Partial<Emulation>)=>Promise<boolean>;
  notify:Notify;launch:(g:Game)=>void;close:()=>void;
}) {
  const [step,setStep]=useState(0);
  const [emulator,setEmulator]=useState(()=>create(catalog[0]?.kind??'Custom'));
  const [directory,setDirectory]=useState('');
  const [consoleName,setConsole]=useState(emulator.systems[0]??'');
  const [test,setTest]=useState('');
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState('');
  const [metadataDone,setMetadataDone]=useState(false);
  const scan=useRetroScan(notify);
  const prefs=data.settings.emulation;
  const allowed=unique([...catalog.flatMap(a=>a.systems),...Object.keys(prefs.formats)]);
  const games=data.games.filter(game=>game.retro?.console===consoleName&&directory&&game.retro.path.toLocaleLowerCase().startsWith(directory.replace(/[\\/]$/,'').toLocaleLowerCase()+'\\'));
  const sample=games.find(game=>game.id===test)??games[0];
  const steps=['Choose an emulator','Locate its executable','Choose a game folder','Scan for games','Review games','Find metadata','Test launch','Finish'];
  async function pick(kind:'folder'|'exe'|'core'){
    try{
      const path=await selectPath(kind);
      if(!path)return;
      if(kind==='folder')setDirectory(path);
      else setEmulator(e=>({...e,[kind]:path}));
    }catch(e){notify(errorText(e),true);}
  }
  async function scanSetup(){
    setBusy(true);
    try{
      const emulators=[...prefs.emulators.filter(e=>e.id!==emulator.id),{...emulator,systems:emulator.systems.length?emulator.systems:[consoleName]}];
      const defaults={...prefs.defaults,[consoleName]:emulator.id};
      const directories=[...prefs.directories.filter(d=>d.path.toLocaleLowerCase()!==directory.toLocaleLowerCase()),{path:directory,console:consoleName}];
      if(!await savePrefs({emulators,defaults,directories}))return;
      const result=await scan.scan();
      if(result&&!result.cancelled){setProgress(`${result.added} new games added.`);setStep(4);}
    }finally{setBusy(false);}
  }
  async function lookup() {
    if(!prefs.metadata)return;
    setBusy(true);
    try{
      let found=0;
      for(const game of games.slice(0,12)){
        if(await call<boolean>('retro_metadata',{id:game.id,force:false}))found++;
      }
      setProgress(`Found metadata or artwork for ${found} of ${Math.min(12,games.length)} games checked.`);
      setMetadataDone(true);
    }catch(e){notify(errorText(e),true);}
    finally{setBusy(false);}
  }
  return <Dialog title={steps[step]} close={close} className="controller-dialog retro-dialog">
    <p className="muted">Emulator setup · Step {step+1} of {steps.length}</p>
    {step===0&&<><label className="field">Emulator<select value={emulator.kind} onChange={e=>{const value=create(e.target.value);setEmulator(value);setConsole(value.systems[0]??'');}}>
      {[...catalog.map(a=>a.kind),'Custom'].map(k=><option key={k}>{k}</option>)}</select></label>
      {catalog.find(a=>a.kind===emulator.kind)?.site&&<button className="text-btn" onClick={()=>void call('retro_open',{id:emulator.kind,action:'website'}).catch(e=>notify(errorText(e),true))}>Official emulator documentation</button>}</>}
    {step===1&&<><p className="muted">Select the Windows executable for your installed or portable emulator.</p><div className="buttons"><button className="button" onClick={()=>void pick('exe')}>Choose executable</button>
      {emulator.kind==='RetroArch'&&<button className="button" onClick={()=>void pick('core')}>Choose core DLL</button>}</div>
      <p className="retro-path">{emulator.exe}</p>{emulator.core&&<p className="retro-path">{emulator.core}</p>}
      {['Citron','Custom'].includes(emulator.kind)&&<label className="field">Launch arguments<textarea rows={3} value={emulator.args.join('\n')} onChange={e=>setEmulator({...emulator,args:e.target.value.split('\n').filter(Boolean)})}/><small>Follow the emulator's supported CLI. Use a single line containing {'{game}'} for the content path.</small></label>}</>}
    {step===2&&<><button className="button" onClick={()=>void pick('folder')}>Choose game folder</button><p className="retro-path">{directory}</p>
      <label className="field">Original console<select value={consoleName} onChange={e=>setConsole(e.target.value)}><option value="">Choose console</option>
        {(emulator.systems.length?emulator.systems:allowed).map(c=><option key={c}>{c}</option>)}</select></label></>}
    {step===3&&<><p>Decky will save this emulator and scan the selected folder for {consoleName} games.</p>
      {scan.busy&&<div className="buttons"><span role="status">{scan.report?.visited??0} entries checked</span><button className="button" onClick={scan.cancel}>Cancel scan</button></div>}
      <button className="button primary" disabled={busy} onClick={()=>void scanSetup()}>Save and scan</button></>}
    {step===4&&<><p className="muted">{progress} {games.length} matching games in the folder.</p>
      <ul className="retro-results">{games.slice(0,40).map(game=><li key={game.id}>{game.name}</li>)}</ul>
      {!games.length&&<p>Check the folder and its console if you expected to find games.</p>}</>}
    {step===5&&<><p className="muted">Decky can look up available metadata by title for the first 12 games. You can look up other titles from their game settings.</p>
      {!prefs.metadata&&<button className="button" onClick={()=>void savePrefs({metadata:true})}>Enable online metadata</button>}
      {prefs.metadata&&<button className="button" disabled={busy||!games.length||metadataDone} onClick={()=>void lookup()}>Retrieve available metadata</button>}
      {metadataDone&&<p className="muted" role="status">{progress}</p>}</>}
    {step===6&&<>{sample?<><label className="field">Test game<select value={sample.id} onChange={e=>setTest(e.target.value)}>{games.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <button className="button primary" disabled={!canLaunch(sample)||data.running.includes(sample.id)} onClick={()=>launch(sample)}>Test launch</button>
      <p className="muted">Close the emulator after confirming the game opens.</p></>:<p className="muted">Add a compatible game before testing the launch configuration.</p>}</>}
    {step===7&&<p>{emulator.name} and your {consoleName} folder are configured. Your games are available in Decky.</p>}
    <div className="dialog-actions"><button className="button" onClick={step===0?close:()=>setStep(step-1)} disabled={busy}>{step===0?'Cancel':'Back'}</button>
      {step!==3&&<button className="button primary" disabled={busy||step===1&&(!emulator.exe||emulator.kind==='RetroArch'&&!emulator.core)||step===2&&(!directory||!consoleName)}
        onClick={step===7?close:()=>setStep(step+1)}>{step===7?'Finish':'Continue'}</button>}</div>
  </Dialog>;
}

export function RetroGameOptions({game,prefs,active,notify,compact=false,updateArtwork}:{
  game:Game;prefs:Emulation;active:boolean;notify:Notify;compact?:boolean;updateArtwork:()=>void;
}) {
  const retro=game.retro!;
  const [emulator,setEmulator]=useState(retro.emulator);
  const [path,setPath]=useState(retro.path);
  const [saveFile,setSaveFile]=useState(retro.saveFile);
  const [fullscreen,setFullscreen]=useState(retro.fullscreen===null?'default':String(retro.fullscreen));
  const [metadata,setMetadata]=useState(retro.metadata);
  const [args,setArgs]=useState(game.args.join('\n'));
  const [busy,setBusy]=useState(false);
  const [backups,setBackups]=useState<Saves>();
  const [restore,setRestore]=useState<Backup>();
  const [showSaves,setShowSaves]=useState(false);
  const installed=prefs.emulators.filter(e=>compatibleEmulator(e,retro.console));
  const loadSaves=()=>call<Saves>('retro_saves',{id:game.id}).then(setBackups);
  useEffect(()=>{if(showSaves)void loadSaves().catch(e=>notify(errorText(e),true));},[game.id,showSaves,retro.saveFile,active]);
  useEffect(()=>{setMetadata(retro.metadata);},[JSON.stringify(retro.metadata)]);
  async function picker(selection:'game'|'directory'|'save') {
    try{
      const selected=await selectPath(selection==='directory'?'folder':'file');
      if(selected){if(selection==='save')setSaveFile(selected);else setPath(selected);}
    }catch(e){notify(errorText(e),true);}
  }
  async function save() {
    setBusy(true);
    try{
      const options: Omit<RetroGame,'console'>&{args:string[]}={emulator,path,saveFile,fullscreen:fullscreen==='default'?null:fullscreen==='true',metadata,args:args.split('\n').filter(Boolean)};
      await call('retro_edit',{id:game.id,options});
      notify('Retro game settings saved.');
    }catch(e){notify(errorText(e),true);}
    finally{setBusy(false);}
  }
  async function lookup(){
    setBusy(true);
    try{
      const found=await call<boolean>('retro_metadata',{id:game.id,force:true});
      updateArtwork();
      notify(found?'Metadata lookup complete.':'No unambiguous metadata match was found.');
    }catch(e){notify(errorText(e),true);}
    finally{setBusy(false);}
  }
  async function saveOperation(action:string, item?:Backup) {
    setBusy(true);
    try{
      const result=await call<boolean>('retro_backup',{id:game.id,action,versionId:item?.id??null,confirmed:action==='restore'});
      if(result){await loadSaves();notify(action==='restore'?'Save restored.':action==='create'?'Save backup created.':'Save backup exported.',false,'backup');}
    }catch(e){notify(errorText(e),true);}
    finally{setBusy(false);setRestore(undefined);}
  }
  return <div className="retro-game-settings">
    <p className="muted">{retro.console}{gameEmulator(game,prefs)?` · ${gameEmulator(game,prefs)?.name}`:''}</p>
    {retro.metadata.title&&retro.metadata.title!==game.name&&<p className="muted">Catalog title · {retro.metadata.title}</p>}
    {retro.metadata.description&&<p>{retro.metadata.description}</p>}
    {[retro.metadata.year,retro.metadata.developer,retro.metadata.publisher,retro.metadata.genre].filter(Boolean).length>0&&<p className="muted">{unique([retro.metadata.year,retro.metadata.developer,retro.metadata.publisher,retro.metadata.genre].filter(Boolean)).join(' · ')}</p>}
    <label className="field">Emulator<select value={emulator} onChange={e=>setEmulator(e.target.value)}><option value="">Console default</option>
      {emulator&&!installed.some(e=>e.id===emulator)&&<option value={emulator}>Unavailable configuration</option>}
      {installed.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
    <label className="field">Fullscreen<select value={fullscreen} onChange={e=>setFullscreen(e.target.value)}><option value="default">Follow Decky settings</option><option value="true">Fullscreen</option><option value="false">Windowed</option></select></label>
    <label className="field">Per-game launch arguments<textarea value={args} onChange={e=>setArgs(e.target.value)} rows={2} placeholder="One argument per line"/></label>
    {!compact&&<><p className="muted retro-path">{path}</p><div className="buttons">
      <button type="button" className="button" onClick={()=>void picker('game')}>Locate game file</button><button type="button" className="button" onClick={()=>void picker('directory')}>Locate game directory</button>
    </div><details className="experience-panel"><summary>Edit metadata</summary>
      {(['title','year','developer','publisher','genre','description'] as const).map(key=><label className="field" key={key}>{key[0].toUpperCase()+key.slice(1)}
        {key==='description'?<textarea value={metadata[key]} onChange={e=>setMetadata({...metadata,[key]:e.target.value})} rows={3} maxLength={3000}/>:<input value={metadata[key]} onChange={e=>setMetadata({...metadata,[key]:e.target.value})} maxLength={key==='year'?8:240}/>}</label>)}
      {metadata.source&&<p className="muted">Source: Wikidata {metadata.source}</p>}
      <button type="button" className="button" disabled={!prefs.metadata||busy} onClick={()=>void lookup()}>Retrieve online metadata</button>
      {!prefs.metadata&&<p className="muted">Enable online metadata in Emulation settings to retrieve it.</p>}</details></>}
    <button type="button" className="button primary" disabled={busy} onClick={()=>void save()}>Save retro settings</button>
    {!compact&&<details className="experience-panel" onToggle={e=>setShowSaves(e.currentTarget.open)}><summary>Save backups</summary>
      <p className="muted retro-path">{saveFile||backups?.saveFile||'No supported save detected.'}</p>
      <div className="buttons"><button type="button" className="button" onClick={()=>void picker('save')}>Choose save file</button>
      {saveFile&&<button type="button" className="button" onClick={()=>setSaveFile('')}>Use detected save</button>}
      <button type="button" className="button" disabled={!backups?.saveFile||active||busy} onClick={()=>void saveOperation('create')}><HardDrive size={16}/> Back up save</button></div>
      {saveFile!==retro.saveFile&&<p className="muted">Save retro settings to use the selected file.</p>}
      {backups?.backups.map(item=><div className="setting-row" key={item.id}><span><strong>{new Date(item.created*1000).toLocaleString()}</strong><p>{item.file} · {new Intl.NumberFormat().format(item.bytes)} bytes</p></span><div className="buttons">
        <button type="button" className="button" disabled={busy||active} onClick={()=>setRestore(item)}>Restore</button>
        <button type="button" className="button" disabled={busy} onClick={()=>void saveOperation('export',item)}>Export</button>
      </div></div>)}
    </details>}
    {restore&&<Dialog title="Replace the current save?" close={()=>setRestore(undefined)} className="controller-dialog">
      <p>Decky will overwrite the configured save with the backup from {new Date(restore.created*1000).toLocaleString()}.</p>
      {(retro.saveFile||backups?.saveFile)&&<p className="muted retro-path">{retro.saveFile||backups?.saveFile}</p>}
      <div className="dialog-actions"><button className="button" onClick={()=>setRestore(undefined)}>Cancel</button>
        <button className="button danger" disabled={busy} onClick={()=>void saveOperation('restore',restore)}>Replace save</button></div></Dialog>}
  </div>;
}
