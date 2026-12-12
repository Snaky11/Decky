import { useEffect, useState } from 'react';
import { call, type Appearance, type NoticeKind, type Settings } from './model';
import { Dialog } from './widgets';

type Theme = {version:1;name:string;accent:string;theme:Settings['theme'];scale:number;appearance:Appearance};
type Notify = (message:string,error?:boolean,kind?:NoticeKind)=>void;
const palettes = {original:'Original',midnight:'Midnight',graphite:'Graphite',frost:'Frost',oled:'OLED'} as const;
const paletteAccents:Record<Appearance['palette'],string>={original:'#ededed',midnight:'#90b4f5',graphite:'#dedee3',frost:'#315f93',oled:'#ffffff'};

function Slider({name,value,min,max,unit,change}:{name:string;value:number;min:number;max:number;unit:string;change:(value:number)=>void}) {
  const [draft,setDraft]=useState(value);
  useEffect(()=>setDraft(value),[value]);
  function commit(n:number) {if(n!==value)change(n);}
  return <label className="setting-row"><strong>{name}</strong><span className="buttons"><input aria-label={name} type="range" min={min} max={max} value={draft}
    onChange={e=>setDraft(Number(e.target.value))} onPointerUp={e=>commit(Number(e.currentTarget.value))}
    onKeyUp={e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))commit(Number(e.currentTarget.value));}}
    onBlur={()=>commit(draft)}/><span className="range-label">{draft}{unit}</span></span></label>;
}

export function AppearanceControls({settings,save,chooseBackground,notify}:{settings:Settings;save:(patch:Partial<Settings>)=>Promise<boolean>;chooseBackground:()=>void;notify:Notify}) {
  const [themes,setThemes]=useState<Theme[]>([]);
  const [choice,setChoice]=useState('');
  const [dialog,setDialog]=useState<'save'|'rename'|'duplicate'|'delete'|null>(null);
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const appearance=settings.appearance;
  const selected=themes.find(t=>t.name===choice);
  const update=(patch:Partial<Appearance>)=>void save({appearance:{...appearance,...patch}});
  function list() {void call<Theme[]>('themes').then(setThemes).catch(err=>notify(String(err),true));}
  useEffect(list,[]);
  const current=(label:string):Theme=>({version:1,name:label,accent:settings.accent,theme:settings.theme,scale:settings.scale,appearance:{...appearance,backgroundEnabled:false}});
  const apply=(theme:Theme)=>save({accent:theme.accent,theme:theme.theme,scale:theme.scale,appearance:{...theme.appearance,backgroundEnabled:appearance.backgroundEnabled}});
  async function archive(theme:Theme,previous?:string) {
    await call('store_theme',{theme,previous:previous??null});
    list();
    setChoice(theme.name);
  }
  const edit=(operation:'save'|'rename'|'duplicate')=>{
    setName(operation==='save'?'':operation==='rename'?choice:`${choice} copy`);
    setDialog(operation);
  };
  return <>
    <div className="setting-subgroup"><h3>Decky themes</h3><div className="buttons theme-presets">{Object.entries(palettes).map(([key,label])=>
      <button key={key} className="button" aria-pressed={appearance.palette===key} onClick={()=>void save({
        appearance:{...appearance,palette:key as Appearance['palette']},theme:key==='frost'?'light':'dark',accent:paletteAccents[key as Appearance['palette']],
      })}><span className={`theme-dot ${key}`}/>{label}</button>)}</div></div>
    <Slider name="Game cover size" value={appearance.coverSize} min={104} max={256} unit=" px" change={coverSize=>update({coverSize})}/>
    <Slider name="Sidebar width" value={appearance.sidebarWidth} min={152} max={310} unit=" px" change={sidebarWidth=>update({sidebarWidth})}/>
    <Slider name="Animation speed" value={appearance.speed} min={50} max={200} unit="%" change={speed=>update({speed})}/>
    <Slider name="Corner rounding" value={appearance.radius} min={0} max={24} unit=" px" change={radius=>update({radius})}/>
    <div className="setting-row"><strong>Compact interface</strong><button className="switch" role="switch" aria-label="Compact interface" aria-checked={appearance.compact} onClick={()=>update({compact:!appearance.compact})}><span/></button></div>
    <div className="setting-row"><strong>Application background</strong><div className="buttons"><button className="button" onClick={chooseBackground}>Choose image</button>{appearance.backgroundEnabled&&<button className="button" onClick={()=>update({backgroundEnabled:false})}>Remove image</button>}</div></div>
    <Slider name="Background blur" value={appearance.backgroundBlur} min={0} max={32} unit=" px" change={backgroundBlur=>update({backgroundBlur})}/>
    <Slider name="Background opacity" value={appearance.backgroundOpacity} min={0} max={80} unit="%" change={backgroundOpacity=>update({backgroundOpacity})}/>
    <div className="setting-subgroup"><h3>Saved themes</h3><div className="buttons theme-presets">
      <select aria-label="Saved theme" value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Select a saved theme</option>{themes.map(theme=><option key={theme.name}>{theme.name}</option>)}</select>
      <button className="button" onClick={()=>edit('save')}>Save current</button>
      <button className="button" disabled={!selected} onClick={()=>selected&&void apply(selected)}>Apply</button>
      <button className="button" disabled={!selected} onClick={()=>edit('rename')}>Rename</button>
      <button className="button" disabled={!selected} onClick={()=>edit('duplicate')}>Duplicate</button>
      <button className="button" disabled={!selected} onClick={()=>setDialog('delete')}>Delete</button>
      <button className="button" disabled={!selected} onClick={()=>selected&&void call('export_theme',{theme:selected}).catch(err=>notify(String(err),true))}>Export theme</button>
      <button className="button" onClick={async()=>{
        try {
          const imported=await call<Theme|null>('import_theme');
          if(imported){await archive(imported);notify(`Imported ${imported.name}.`,false,'themes');}
        }catch(err){notify(String(err),true);}
      }}>Import theme</button>
    </div></div>
    {dialog&&<Dialog title={dialog==='save'?'Save current theme':dialog==='rename'?'Rename theme':dialog==='delete'?'Delete saved theme?':'Duplicate theme'} close={()=>{if(!busy)setDialog(null);}}>
      {dialog==='delete'?<><p>Delete “{choice}” from your saved themes?</p><div className="dialog-actions">
        <button className="button" onClick={()=>setDialog(null)} disabled={busy}>Cancel</button><button className="button danger" disabled={busy} onClick={async()=>{
          setBusy(true);try{await call('delete_theme',{name:choice});list();setChoice('');setDialog(null);}
          catch(err){notify(String(err),true);}finally{setBusy(false);}
        }}>Delete theme</button></div></>:<form onSubmit={async event=>{event.preventDefault();if(!name.trim()||busy)return;setBusy(true);
        try{await archive(dialog==='save'||!selected?current(name):{...selected,name},dialog==='rename'?choice:undefined);setDialog(null);}
        catch(err){notify(String(err),true);}finally{setBusy(false);}
      }}><label className="field">Theme name<input autoFocus maxLength={64} value={name} onChange={event=>setName(event.target.value)}/></label><div className="dialog-actions"><button type="button" className="button" disabled={busy} onClick={()=>setDialog(null)}>Cancel</button><button className="button primary" disabled={busy||!name.trim()}>Save theme</button></div></form>}
    </Dialog>}
  </>;
}
