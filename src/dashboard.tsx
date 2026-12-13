import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, BookMarked, GripVertical, Play, Plus, RefreshCw, Settings2, Shuffle, X } from 'lucide-react';
import { ActivityWidget } from './connected';
import { Art } from './art';
import { Mark } from './brand';
import { HardwareSummary } from './performance';
import { GameCard, GameRow } from './widgets';
import { canLaunch, date, defaultWidgets, gamePlatform, playtime, sections, type Game, type Section, type Settings, type Snapshot } from './model';
import type { Actions } from './pages';

export function Dashboard({data,actions,goLibrary,goStats,goPerformance,save,workshopLayout}: {
  data:Snapshot;actions:Actions;goLibrary:()=>void;goStats:()=>void;goPerformance:()=>void;
  save:(patch:Partial<Settings>)=>Promise<boolean>;
  workshopLayout?:{widgets:Section[];sizes:Settings['widgetSizes'];limits:Partial<Record<Section,number>>}|null;
}) {
  const [editing,setEditing]=useState(false);
  const [layout,setLayout]=useState<Section[]>([]);
  const [sizes,setSizes]=useState<Settings['widgetSizes']>({});
  const [quick,setQuick]=useState<string[]>([]);
  const [drop,setDrop]=useState<Section>();
  const [saving,setSaving]=useState(false);
  const dragged=useRef<Section|null>(null);
  const activeLayout=editing?layout:workshopLayout?.widgets??data.settings.dashboard;
  const activeSizes=editing?sizes:workshopLayout?.sizes??data.settings.widgetSizes;
  const limits=workshopLayout?.limits??{};
  const available=data.games.filter(canLaunch);
  const recent=data.games.filter(g=>g.lastPlayed!==null).sort((a,b)=>(b.lastPlayed??0)-(a.lastPlayed??0));
  const featured=recent.find(g=>available.includes(g))??available.find(g=>g.favorite)??available[0];
  const shown=featured;
  const lists={continue:recent.filter(g=>available.includes(g)).slice(0,limits.continue??1), recent:recent.slice(0,limits.recent??4),
    favorites:data.games.filter(g=>g.favorite).slice(0,limits.favorites??4),added:[...data.games].sort((a,b)=>b.added-a.added).slice(0,limits.added??4)};
  const shortcuts=(editing?quick:data.settings.quickGames).map(id=>available.find(g=>g.id===id)).filter((g):g is Game=>!!g);
  function edit() {
    setLayout([...data.settings.dashboard]);setSizes({...data.settings.widgetSizes});setQuick([...data.settings.quickGames]);setEditing(true);
  }
  function move(section:Section,target:number) {
    setLayout(current=>{
      const from=current.indexOf(section);
      if(from<0||target<0||target>=current.length||from===target)return current;
      const next=[...current];
      next.splice(from,1);next.splice(target,0,section);return next;
    });
  }
  const shuffle=actions.shuffle;
  function widget(section:Section) {
    if(section==='friends')return <ActivityWidget/>;
    if(section==='retro'){
      const retro=[...data.games,...data.hidden].filter(g=>g.retro);
      return <><div className="rank-row"><span>Retro playtime</span><strong>{playtime(retro.reduce((sum,g)=>sum+g.played,0))}</strong></div>
        <div className="rank-row"><span>Retro games played</span><strong>{retro.filter(g=>g.lastPlayed).length}</strong></div><button className="text-btn" onClick={goStats}>View statistics</button></>;
    }
    if(section==='hardware')return <><HardwareSummary interval={data.settings.monitorMs}/><button className="text-btn" onClick={goPerformance}>View performance</button></>;
    if(section==='statistics')return <><div className="rank-row"><span>Total playtime</span><strong>{playtime(data.allTime)}</strong></div><div className="rank-row"><span>Games played</span><strong>{data.games.filter(g=>g.lastPlayed).length}</strong></div><button className="text-btn" onClick={goStats}>View statistics</button></>;
    if(section==='shuffle')return <><p className="muted">{'Pick a game from your installed library.'}</p><div className="buttons widget-actions"><button className="button" disabled={!available.length} onClick={shuffle}><Shuffle size={16}/> Shuffle</button></div></>;
    if(section==='quick')return <>
      {editing&&<select aria-label="Add quick launch game" value="" onChange={event=>{
        if(event.target.value&&quick.length<12)setQuick([...quick,event.target.value]);
      }}><option value="">Add a shortcut</option>{available.filter(g=>!quick.includes(g.id)).map(game=><option key={game.id} value={game.id}>{game.name}</option>)}</select>}
      {shortcuts.length?shortcuts.map(game=><div key={game.id} className="rank-row"><strong>{game.name}</strong>{editing?
        <button className="icon-btn" aria-label={`Remove ${game.name} shortcut`} onClick={()=>setQuick(quick.filter(id=>id!==game.id))}><X size={16}/></button>:
        <button className="button small" onClick={()=>actions.launch(game)}><Play size={14}/> Play</button>}</div>):
        <p className="muted">Add your shortcuts while editing Home.</p>}
    </>;
    const games=lists[section];
    if(!games.length)return <p className="muted">{section==='favorites'?'Favorite a game to keep it here.':section==='added'?'Scan for installed games or add an executable.':'Play a game to start your history.'}</p>;
    return section==='continue'?games.map(g=><GameRow key={g.id} game={g} art={data.settings.artwork} running={data.running.includes(g.id)} open={()=>actions.open(g)} play={()=>actions.launch(g)} like={()=>actions.like(g)}/>):
      <div className="game-grid">{games.map(g=><GameCard key={g.id} game={g} art={data.settings.artwork} running={data.running.includes(g.id)} open={()=>actions.open(g)} like={()=>actions.like(g)}/>)}</div>;
  }
  return <div className="screen">
    <header className="page-heading"><div><h1>Home</h1><p>Your games, ready when you are.</p></div>
      <div className="buttons">{!editing?<><button className="button" disabled={!available.length} onClick={shuffle}><Shuffle size={16}/> Shuffle</button><button className="button" onClick={edit}><Settings2 size={16}/> Customize</button></>:<>
        <button className="button" disabled={saving} onClick={()=>{setLayout([...defaultWidgets]);setSizes({});setQuick([]);}}>Reset layout</button>
        <button className="button" disabled={saving} onClick={()=>setEditing(false)}>Cancel</button>
        <button className="button primary" disabled={saving} onClick={async()=>{setSaving(true);if(await save({dashboard:layout,widgetSizes:sizes,quickGames:quick}))setEditing(false);setSaving(false);}}>Save layout</button>
      </>}</div>
    </header>
    {!editing&&<section className="hero">
      {shown&&<div className="hero-art"><Art game={shown} enabled={data.settings.artwork} kind="background"/></div>}
      <div className="hero-brand" aria-hidden="true"><span/><span/><span/><Mark/></div>
      <div className="hero-content"><div className="hero-eyebrow"><i/>{shown?gamePlatform(shown):'YOUR GAME LAUNCHER'}</div>
        <h2>{shown?.name??'Shuffle less.\nPlay more.'}</h2>
        <p>{shown?(shown.lastPlayed?`Last played ${date(shown.lastPlayed)}`:'Ready to launch from your library.'):'Bring your installed games together in one library.'}</p>
        <div className="buttons">{shown?<button className="button primary" onClick={()=>actions.launch(shown)}><Play size={16}/> Play</button>:
          <button className="button primary" onClick={actions.scan} disabled={actions.scanning}><RefreshCw size={16}/> {actions.scanning?'Scanning…':'Scan for games'}</button>}
          <button className="button hero-secondary" onClick={shown?goLibrary:actions.importGame}>{shown?<BookMarked size={16}/>:<Plus size={16}/>} {shown?'Open library':'Add manually'}</button>
        </div>
      </div>
    </section>}
    {editing&&<div className="library-controls widget-picker"><label>Add widget <select value="" onChange={e=>{if(e.target.value)setLayout([...layout,e.target.value as Section]);}}><option value="">Choose a widget</option>
      {(Object.keys(sections) as Section[]).filter(key=>!layout.includes(key)).map(key=><option key={key} value={key}>{sections[key]}</option>)}
    </select></label><span className="muted">Drag a widget by its handle or use the move buttons.</span></div>}
    <div className="dashboard-grid">{activeLayout.map((section,index)=><section key={section} className={`experience-panel dashboard-widget ${(activeSizes[section]??2)===2?'wide':''} ${drop===section?'drop-target':''}`}
      onDragOver={e=>{if(dragged.current){e.preventDefault();setDrop(section);}}}
      onDrop={e=>{e.preventDefault();if(dragged.current)move(dragged.current,index);dragged.current=null;setDrop(undefined);}}>
      <header className="section-heading"><h2>{sections[section]}</h2>{editing&&<div className="buttons widget-edit">
        <span draggable role="img" aria-label={`Drag ${sections[section]}`} title="Drag widget" className="widget-grip" onDragStart={e=>{dragged.current=section;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',section);}}
          onDragEnd={()=>{dragged.current=null;setDrop(undefined);}}><GripVertical size={16}/></span>
        <button className="icon-btn" disabled={!index} aria-label={`Move ${sections[section]} up`} onClick={()=>move(section,index-1)}><ArrowUp size={15}/></button>
        <button className="icon-btn" disabled={index===layout.length-1} aria-label={`Move ${sections[section]} down`} onClick={()=>move(section,index+1)}><ArrowDown size={15}/></button>
        <select aria-label={`${sections[section]} width`} value={sizes[section]??2} onChange={e=>setSizes({...sizes,[section]:Number(e.target.value) as 1|2})}><option value={1}>Half</option><option value={2}>Full</option></select>
        <button className="icon-btn" aria-label={`Remove ${sections[section]}`} onClick={()=>setLayout(layout.filter(v=>v!==section))}><X size={16}/></button>
      </div>}</header>
      {widget(section)}
    </section>)}</div>
    {!activeLayout.length&&!editing&&<p className="muted section">Use Customize to add widgets to Home.</p>}
  </div>;
}
