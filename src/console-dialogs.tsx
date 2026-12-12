import { useEffect, useRef, useState } from 'react';
import { Gamepad2, Play, Shuffle, Volume2, Sun } from 'lucide-react';
import { Art } from './art';
import { Mark } from './brand';
import { activePad, usePadInfo } from './controller-input';
import { powerLabel,useDevicePower } from './big-picture';
import { HardwareSummary } from './performance';
import { call, canLaunch, platforms, randomGame, type Game, type Settings, type Snapshot } from './model';
import { Dialog } from './widgets';

const palettes={original:'Original',midnight:'Midnight',graphite:'Graphite',frost:'Frost',oled:'OLED'} as const;
export function QuickMenu({data,big,close,home,open,enter,exit,save,notify}:{
  data:Snapshot;big:boolean;close:()=>void;home:()=>void;open:(game:Game)=>void;enter:()=>void;exit:()=>void;
  save:(patch:Partial<Settings>)=>Promise<boolean>;notify:(message:string,error?:boolean)=>void;
}){
  const power=useDevicePower();
  const pads=usePadInfo();
  const controller=activePad(pads,data.settings.controller.preferred);
  const [volume,setVolume]=useState<number|null>(null);
  const [brightness,setBrightness]=useState<number|null>(null);
  const [pending,setPending]=useState<'volume'|'brightness'>();
  const [confirm,setConfirm]=useState<'sleep'|'shutdown'>();
  const [powerBusy,setPowerBusy]=useState(false);
  const cancel=useRef<HTMLButtonElement>(null);
  const recent=[...data.games].filter(g=>g.lastPlayed).sort((a,b)=>(b.lastPlayed??0)-(a.lastPlayed??0)).slice(0,4);
  useEffect(()=>{
    let active=true;
    void call<number>('system_volume',{value:null}).then(v=>{if(active)setVolume(v);}).catch(()=>{});
    void call<number|null>('display_brightness',{value:null}).then(v=>{if(active)setBrightness(v);}).catch(()=>{});
    return ()=>{active=false;};
  },[]);
  useEffect(()=>{if(confirm)cancel.current?.focus();},[confirm]);
  async function adjust(type:'volume'|'brightness',level:number,step:number){
    if(pending)return;
    setPending(type);
    try{
      const next=await call<number|null>(type==='volume'?'system_volume':'display_brightness',{value:Math.min(100,Math.max(0,level+step))});
      if(next===null){setBrightness(null);notify('Windows could not adjust this display’s brightness.',true);}
      else if(type==='volume')setVolume(next);else setBrightness(next);
    }catch(err){notify(String(err),true);}finally{setPending(undefined);}
  }
  return <Dialog title={confirm?confirm==='sleep'?'Put Windows to sleep?':'Shut down Windows?':'Quick menu'} className="controller-dialog quick-dialog" close={()=>{
    if(powerBusy)return;
    if(confirm)setConfirm(undefined);else close();
  }}>
    {confirm?<><p>{confirm==='sleep'?'Windows will suspend this PC.':'Save your work before continuing. Windows will ask open apps to close.'}</p>
      <div className="dialog-actions"><button className="button" ref={cancel} disabled={powerBusy} onClick={()=>setConfirm(undefined)}>Cancel</button>
        <button className="button danger" disabled={powerBusy} onClick={async()=>{
          setPowerBusy(true);
          try{await call('windows_power',{action:confirm,confirmed:true});close();}
          catch(error){notify(String(error),true);}finally{setPowerBusy(false);}
        }}>{confirm==='sleep'?'Sleep now':'Shut down now'}</button></div></>:<>
      <div className="buttons"><button className="button primary" data-pad-initial onClick={home}>Return to Home</button>
        <button className="button" onClick={big?exit:enter}>{big?'Exit Big Picture':'Enter Big Picture'}</button></div>
      <div className="quick-status"><Gamepad2 size={20}/><span>{controller?`${controller.name} · ${controller.battery??'Battery unreported'}`:'No controller connected'}</span></div>
      {power?.percent!=null&&<p className="muted">{powerLabel(power)}</p>}
      <div className="setting-row"><span className="buttons"><Volume2 size={18}/> System volume</span><span className="buttons">
        {volume===null?<span className="muted">Unavailable</span>:<><button className="button" aria-label="Decrease volume" disabled={pending==='volume'||volume<=0} onClick={()=>void adjust('volume',volume,-5)}>−</button><output>{volume}%</output>
          <button className="button" aria-label="Increase volume" disabled={pending==='volume'||volume>=100} onClick={()=>void adjust('volume',volume,5)}>+</button></>}
      </span></div>
      <div className="setting-row"><span className="buttons"><Sun size={18}/> Display brightness</span><span className="buttons">
        {brightness===null?<span className="muted">Unavailable</span>:<><button className="button" aria-label="Decrease brightness" disabled={pending==='brightness'||brightness<=0} onClick={()=>void adjust('brightness',brightness,-10)}>−</button><output>{brightness}%</output>
          <button className="button" aria-label="Increase brightness" disabled={pending==='brightness'||brightness>=100} onClick={()=>void adjust('brightness',brightness,10)}>+</button></>}
      </span></div>
      <HardwareSummary interval={data.settings.monitorMs}/>
      <label className="setting-row"><strong>Theme</strong><select value={data.settings.appearance.palette} onChange={e=>{
        const palette=e.target.value as Settings['appearance']['palette'];
        void save({appearance:{...data.settings.appearance,palette},theme:palette==='frost'?'light':'dark'});
      }}>{Object.entries(palettes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <div className="quick-recent"><h3>Recently played</h3>
        {recent.length?recent.map(game=><button className="button" key={game.id} onClick={()=>open(game)}>{game.name}</button>):<p className="muted">Your recent games will appear here.</p>}
      </div>
      <div className="dialog-actions"><button className="button" onClick={()=>setConfirm('sleep')}>Sleep Windows</button><button className="button" onClick={()=>setConfirm('shutdown')}>Shut down Windows</button></div>
    </>}
  </Dialog>;
}

export function ShuffleDeck({data,initialScope,close,launch}:{data:Snapshot;initialScope:string;close:()=>void;launch:(game:Game)=>void}){
  const [scope,setScope]=useState(initialScope);
  const [pick,setPick]=useState<Game>();
  const [moving,setMoving]=useState(false);
  const [checking,setChecking]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  const live=useRef(true);
  const timer=useRef(0);
  const play=useRef<HTMLButtonElement>(null);
  const consoles=[...new Set(data.games.flatMap(g=>g.retro?[g.retro.console]:[]))].sort((a,b)=>a.localeCompare(b));
  const eligible=data.games.filter(g=>canLaunch(g)&&(
    scope==='all'||scope==='favorites'&&g.favorite||scope.startsWith('collection:')&&g.collections.includes(scope.slice(11))||
    scope==='modern'&&!g.retro||scope==='retro'&&g.retro||scope.startsWith('console:')&&g.retro?.console===scope.slice(8)||
    scope.startsWith('emulator:')&&g.retroEmulator===scope.slice(9)||scope.startsWith('platform:')&&g.platform===scope.slice(9)));
  useEffect(()=>{live.current=true;return()=>{live.current=false;clearTimeout(timer.current);};},[]);
  async function shuffle() {
    if(checking||moving)return;
    setChecking(true);setUnavailable(false);
    let candidates=eligible;
    let game=randomGame(candidates,pick?.id);
    while(game?.retro&&!await call<boolean>('retro_can_launch',{id:game.id}).catch(()=>false)){
      if(!live.current)return;
      const unavailableId=game.id;
      candidates=candidates.filter(candidate=>candidate.id!==unavailableId);
      game=randomGame(candidates,pick?.id);
    }
    if(!live.current)return;
    setChecking(false);
    if(!game){setPick(undefined);setUnavailable(true);return;}
    const result=game;
    const animate=data.settings.controller.shuffleAnimation&&data.settings.animations&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reveal=()=>{
      setPick(result);setMoving(false);
      if(document.documentElement.dataset.input==='controller')requestAnimationFrame(()=>play.current?.focus());
    };
    if(animate){setMoving(true);timer.current=window.setTimeout(reveal,1050);}else reveal();
  }
  return <Dialog title="Shuffle" className="controller-dialog shuffle-dialog" close={close}>
    <label className="field">Shuffle from<select disabled={moving||checking} value={scope} onChange={e=>{setScope(e.target.value);setPick(undefined);setUnavailable(false);}}>
      <option value="all">Entire library</option><option value="modern">Modern PC games</option><option value="retro">Retro games</option><option value="favorites">Favorites</option>
      {consoles.length>0&&<optgroup label="Consoles">{consoles.map(name=><option key={name} value={`console:${name}`}>{name}</option>)}</optgroup>}
      {data.settings.emulation.emulators.length>0&&<optgroup label="Emulators">{data.settings.emulation.emulators.map(e=><option key={e.id} value={`emulator:${e.id}`}>{e.name}</option>)}</optgroup>}
      <optgroup label="Collections">{data.collections.map(name=><option key={name} value={`collection:${name}`}>{name}</option>)}</optgroup>
      <optgroup label="Platforms">{[...platforms,'Manual'].map(name=><option key={name} value={`platform:${name}`}>{name}</option>)}</optgroup>
    </select></label>
    <div className={`shuffle-stage ${moving?'shuffling':''}`} aria-hidden="true">
      {[0,1,2].map(index=><div className={`shuffle-card card-${index}`} key={index}>{index===2&&pick&&!moving?<Art game={pick} enabled={data.settings.artwork}/>:<Mark/>}</div>)}
    </div>
    <h3 aria-live="polite">{checking?'Checking game files…':moving?'Shuffling…':pick?.name??(eligible.length&&!unavailable?'Ready to shuffle':'No launchable games in this group')}</h3>
    <div className="dialog-actions"><button className="button" data-pad-initial disabled={moving||checking||!eligible.length} onClick={()=>void shuffle()}><Shuffle size={19}/> {pick?'Shuffle again':'Shuffle'}</button>
      {pick&&!moving&&!checking&&<button ref={play} className="button primary" onClick={()=>launch(pick)}><Play size={18}/> Play</button>}</div>
  </Dialog>;
}
export function LaunchStatus({game,data,close,failure,animated}:{game:Game;data:Snapshot;close:()=>void;failure?:string;animated:boolean}){
  return <Dialog title={failure?'Launch issue':'Launching game'} close={close} className="controller-dialog launch-dialog">
    <div className="launch-art" data-animated={animated}><Art game={game} enabled={data.settings.artwork} kind="background"/><div className="launch-mark"><Mark/></div></div>
    <h3>{game.name}</h3>
    <p className="muted" role="status">{failure??'Launch requested. Waiting for the game process…'}</p>
    <div className="dialog-actions"><button className="button" onClick={close}>{failure?'Close':'Back to Decky'}</button></div>
  </Dialog>;
}
