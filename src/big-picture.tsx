import { useEffect, useMemo, useRef, useState, type CSSProperties,type ReactNode } from 'react';
import { ArrowLeft, Battery, ChevronRight, CircleHelp, Gamepad2, Heart, Play, Search, Shuffle } from 'lucide-react';
import { Art } from './art';
import { Mark, Wordmark } from './brand';
import { activePad, buttonHints, focusControllerStart, useInputMode, usePadInfo, type PadAction } from './controller-input';
import { ControllerSettings } from './controller-settings';
import { call, canLaunch, gamePlatform, playtime, sections,type Game, type Settings, type Snapshot,type Section } from './model';
import { HardwareSummary, Performance } from './performance';
import { Statistics } from './statistics';
import { Empty } from './widgets';
import { RetroScreen } from './retro';
import type { WorkshopEffects } from './workshop';

export const picturePages=['Home','Library','Collections','Favorites','Statistics','Performance','Settings','Retro','Workshop','Updates','Friends','Notifications'] as const;
export type PicturePage=typeof picturePages[number];
export type PicturePower={percent:number|null; connection:string|null;seconds:number|null};
export const timeLabel=(value:Date)=>value.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
export function powerLabel(power:PicturePower){
  if(power.percent===null)return 'Device battery unavailable';
  const time=power.seconds===null?'':` · ${Math.floor(power.seconds/3600)}h ${Math.floor(power.seconds/60)%60}m left`;
  return `${power.percent}%${power.connection?` · ${power.connection}`:''}${time}`;
}
export function useDevicePower(){
  const [power,setPower]=useState<PicturePower|null>(null);
  useEffect(()=>{
    let live=true;
    const read=()=>void call<PicturePower>('device_power').then(value=>{if(live)setPower(value);}).catch(()=>{});
    read();
    const timer=setInterval(()=>{if(!document.hidden)read();},30000);
    return ()=>{live=false;clearInterval(timer);};
  },[]);
  return power;
}
function useClock(){
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),15000);return ()=>clearInterval(timer);},[]);
  return now;
}

export function ControllerHints({settings,actions=['select','back','actions','search','previous','next','quick']}:{settings:Settings;actions?:PadAction[]}){
  const pads=usePadInfo();
  const labels=buttonHints(settings.controller,pads);
  const captions:Record<PadAction,string>={select:'Select',back:'Back',actions:'Game actions',search:'Search',previous:'Previous',next:'Next',quick:'Quick menu'};
  return <div className="controller-hints" aria-label="Controller shortcuts">{actions.map(action=><span key={action}><kbd>{labels[action]}</kbd> {captions[action]}</span>)}<span><kbd>Right stick</kbd> Scroll</span></div>;
}

function Shelf({title,games,art,highlight,choose,limit=14}:{title:string;games:Game[];art:boolean;highlight:(game:Game)=>void;choose:(game:Game)=>void;limit?:number}){
  const [shown,setShown]=useState(limit);
  const advance=useRef(false);
  const newCard=useRef<HTMLButtonElement|null>(null);
  const firstNew=useRef(-1);
  useEffect(()=>{
    if(advance.current){newCard.current?.focus({preventScroll:true});newCard.current?.scrollIntoView({block:'nearest',inline:'nearest'});advance.current=false;}
  },[shown]);
  if(!games.length)return null;
  return <section className="bp-shelf"><h2>{title}</h2><div className="bp-rail" aria-label={title}>
    {games.slice(0,shown).map((game,index)=><button key={game.id} ref={index===firstNew.current?newCard:undefined}
      className="bp-card" data-decky-game={game.id} aria-label={`Select ${game.name}`} onFocus={()=>highlight(game)} onClick={()=>choose(game)}>
      <span className="bp-cover"><Art game={game} enabled={art}/>{game.missing&&<small>Unavailable</small>}</span>
      <strong>{game.name}</strong><span>{gamePlatform(game)}</span>
    </button>)}
    {shown<games.length&&<button type="button" className="bp-show-more" onClick={()=>{
      firstNew.current=shown;advance.current=true;setShown(shown+limit);
    }}>More games <ChevronRight size={22}/></button>}
  </div></section>;
}

export function BigPicture({data,page,setPage,exit,search,quick,shuffle,open,launch,like,save,individual,notify,workshop,updates,community,profile,layout,backdrop}:{
  data:Snapshot;page:PicturePage;setPage:(page:PicturePage)=>void;exit:()=>void;search:()=>void;quick:()=>void;shuffle:(scope?:string)=>void;
  open:(game:Game)=>void;launch:(game:Game)=>void;save:(patch:Partial<Settings>)=>Promise<boolean>;individual?:Game;
  like:(game:Game)=>void;
  notify:(message:string,error?:boolean)=>void;
  workshop:ReactNode;updates:ReactNode;community:ReactNode;profile:ReactNode;layout:WorkshopEffects['layout'];backdrop?:CSSProperties;
}){
  const [highlighted,setHighlighted]=useState<string>();
  const [collection,setCollection]=useState('');
  const power=useDevicePower();
  const clock=useClock();
  const pads=usePadInfo(),input=useInputMode();
  const active=activePad(pads,data.settings.controller.preferred);
  const {recent,favorites,added,byName}=useMemo(()=>{
    const shown=data.settings.emulation.visibility==='retro'?data.games.filter(g=>!g.retro):data.games;
    const byName=[...shown].sort((a,b)=>a.name.localeCompare(b.name));
    return {byName,recent:shown.filter(g=>g.lastPlayed).sort((a,b)=>(b.lastPlayed??0)-(a.lastPlayed??0)),
      favorites:byName.filter(g=>g.favorite),added:[...shown].sort((a,b)=>b.added-a.added)};
  },[data.games,data.settings.emulation.visibility]);
  const collectionGames=collection?byName.filter(g=>g.collections.includes(collection)):byName.filter(g=>g.collections.length);
  const shelfGames=page==='Favorites'?favorites:page==='Collections'?collectionGames:byName;
  const featured=page==='Home'?(byName.find(g=>g.id===highlighted)??recent.find(g=>!g.missing)??favorites[0]??added[0]):
    shelfGames.find(g=>g.id===highlighted)??shelfGames[0];
  const highlight=(game:Game)=>setHighlighted(game.id);
  const activate=(game:Game)=>{highlight(game);open(game);};
  const canPlay=featured&&canLaunch(featured)&&!data.running.includes(featured.id);
  const art=data.settings.artwork;
  const shelves={art,highlight,choose:activate};
  const libraryPage=['Home','Library','Favorites','Collections'].includes(page);
  const main=useRef<HTMLElement>(null);
  useEffect(()=>{
    main.current?.scrollTo({top:0});
    if(document.documentElement.dataset.input==='controller')requestAnimationFrame(()=>focusControllerStart());
  },[page]);
  const useHero=page==='Home'||libraryPage&&!!featured;
  const homeWidgets:Section[]=layout?.widgets??['continue','recent','favorites','added'];
  const lists={continue:recent.filter(g=>!g.missing).slice(0,layout?.limits.continue??1),recent,favorites,added};
  const renderWidget=(widget:Section)=>{
    if(widget==='continue'||widget==='recent'||widget==='favorites'||widget==='added'){
      const count=layout?.limits[widget];
      return <Shelf key={widget} title={sections[widget]} games={count?lists[widget].slice(0,count):lists[widget]} {...shelves}/>;
    }
    if(widget==='quick')return <Shelf key={widget} title={sections.quick} games={byName.filter(g=>data.settings.quickGames.includes(g.id)&&canLaunch(g))} {...shelves}/>;
    return <section className="bp-shelf experience-panel" key={widget}><h2>{sections[widget]}</h2>{widget==='hardware'?<HardwareSummary interval={data.settings.monitorMs}/>:widget==='shuffle'?<button className="button" onClick={()=>shuffle()}>Shuffle</button>:
      <p className="muted">{playtime(widget==='retro'?[...data.games,...data.hidden].reduce((sum,g)=>sum+(g.retro?g.played:0),0):data.allTime)} played</p>}</section>;
  };
  return <div className="big-picture" data-decky-input-scope style={{'--bp-scale':data.settings.controller.bigScale/100} as CSSProperties}>
    {backdrop&&<div className="bp-workshop-backdrop" aria-hidden="true" style={backdrop}/>}
    <header className="bp-top">
      <button aria-label="Big Picture Home" className="bp-word brand-button" onClick={()=>setPage('Home')}><Mark/><Wordmark/></button>
      <nav className="bp-tabs" aria-label="Big Picture sections">{picturePages.filter(p=>p!=='Retro'||data.settings.emulation.visibility!=='library').map(name=><button key={name} aria-current={name===page?'page':undefined}
        onClick={()=>setPage(name)}><span>{name}</span></button>)}</nav>
      <div className="bp-status"><time>{timeLabel(clock)}</time>{power?.percent!=null&&<span title={powerLabel(power)}><Battery size={18}/> {power.percent}%</span>}
        {active&&<span title={active.name}><Gamepad2 size={18}/> {active.battery??'Connected'}</span>}</div>
      <div className="bp-tools"><button type="button" className="button" onClick={search}><Search size={18}/> Search</button>
        <button className="button" onClick={quick}>Quick menu</button><button className="button" onClick={exit}><ArrowLeft size={16}/> Exit Big Picture</button>{profile}</div>
    </header>
    <main className="bp-content" ref={main}>
      {useHero&&<section className="bp-hero">
        {featured&&<div key={featured.id} className="bp-hero-art"><Art game={featured} enabled={art} kind="background"/></div>}
        <div className="bp-hero-mark" aria-hidden="true"><Mark/></div>
        <div className="bp-hero-text">
          <span className="bp-eyebrow">{featured?gamePlatform(featured):'Decky Big Picture'}</span>
          <h1>{featured?.name??'Shuffle less. Play more.'}</h1>
          <p>{page==='Home'?`${playtime(data.allTime)} total playtime`:page==='Collections'?collection||'Collections':page}</p>
          <div className="buttons">
            {featured&&<button className="button primary" disabled={!canPlay} data-pad-initial onClick={()=>launch(featured)}><Play size={19}/> {data.running.includes(featured.id)?'Playing':'Play'}</button>}
            {featured&&<button className="button" onClick={()=>open(featured)}>Game actions</button>}
            <button className="button" onClick={()=>shuffle()}><Shuffle size={19}/> Shuffle</button>
          </div>
        </div>
      </section>}
      {page==='Home'&&<div className="bp-shelves">
        {homeWidgets.map(renderWidget)}
        {data.collections.length>0&&<section className="bp-shelf"><h2>Collections</h2><div className="buttons">{data.collections.map(name=><button key={name} className="button"
          onClick={()=>{setCollection(name);setPage('Collections');}}>{name}</button>)}</div></section>}
        {!byName.length&&<Empty icon={<CircleHelp/>} title="Your library is empty" description="Add or scan for installed games from the desktop Library."/>}
      </div>}
      {page==='Collections'&&<section className="bp-shelves"><h2>Collections</h2><div className="buttons bp-collections">
        <button className="button" aria-pressed={!collection} onClick={()=>setCollection('')}>All collections</button>
        {data.collections.map(name=><button className="button" key={name} aria-pressed={collection===name} onClick={()=>setCollection(name)}>{name}</button>)}
      </div><Shelf key={collection} title={collection||'Collected games'} games={collectionGames} {...shelves} limit={18}/>
        {!collectionGames.length&&<p className="muted">Games added to collections will appear here.</p>}
      </section>}
      {page==='Library'&&<section className="bp-shelves"><Shelf title="All games" games={byName} {...shelves} limit={20}/>
        {!byName.length&&<p className="muted">Add or scan for installed games from the desktop Library.</p>}</section>}
      {page==='Favorites'&&<section className="bp-shelves"><Shelf title="Favorite games" games={favorites} {...shelves} limit={20}/>
        {!favorites.length&&<Empty icon={<Heart/>} title="No favorites yet" description="Add a favorite from a game’s action menu."/>}</section>}
      {page==='Statistics'&&<div className="bp-pane"><Statistics data={data} key={individual?.id??'all'} onlyGame={individual} open={open}/></div>}
      {page==='Performance'&&<div className="bp-pane"><Performance settings={data.settings} save={save}/></div>}
      {page==='Retro'&&<RetroScreen data={data} open={open} like={like} shuffle={shuffle} notify={notify} big/>}
      {page==='Workshop'&&workshop}
      {['Friends','Notifications'].includes(page)&&community}
      {page==='Updates'&&<section className="bp-pane bp-shelves"><h1>Updates</h1>{updates}</section>}
      {page==='Settings'&&<section className="bp-pane bp-shelves">
        <h1>Controller & Big Picture</h1><ControllerSettings settings={data.settings} save={save} compact/>
        <button className="button" onClick={()=>void save({controller:{...data.settings.controller,bigScale:100}}).then(ok=>{if(ok)notify('Big Picture scaling reset.');})}>Reset Big Picture scaling</button>
      </section>}
    </main>
    <footer className="bp-footer"><ControllerHints settings={data.settings}/><span className="muted">{input==='controller'?'Controller':input==='mouse'?'Mouse / touch':'Keyboard'}</span></footer>
  </div>;
}
