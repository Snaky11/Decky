import { useEffect, useMemo, useState } from 'react';
import { call, playtime, type Game, type Snapshot } from './model';

type Session = {id:number; gameId:string; name:string; platform:string; console:string|null;emulator:string; started:number; ended:number; active:boolean; hidden:boolean};
type Preset = 'today'|'week'|'month'|'year'|'all'|'custom';
const presets: Record<Preset,string> = {today:'Today',week:'This week',month:'This month',year:'This year',all:'All time',custom:'Custom'};
const localDate = (date: Date) => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
const seconds = (d:Date) => Math.floor(d.getTime()/1000);
const parse = (d:string) => new Date(d + 'T00:00:00');
const dayText = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'});
const sessionText = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const sessionDuration = (seconds:number) => seconds>0&&seconds<60?`${Math.round(seconds)}s`:playtime(seconds);

function bounds(preset:Preset, from:string, to:string) {
  const start=new Date();
  start.setHours(0,0,0,0);
  const end=new Date(start);
  end.setDate(end.getDate()+1);
  if(preset==='all') return [0,seconds(end)];
  if(preset==='custom') {
    const after=parse(to);
    after.setDate(after.getDate()+1);
    return [seconds(parse(from)),seconds(after)];
  }
  if(preset==='week') start.setDate(start.getDate()-(start.getDay()+6)%7);
  if(preset==='month') start.setDate(1);
  if(preset==='year') start.setMonth(0,1);
  return [seconds(start),seconds(end)];
}
function overlap(start:number, end:number, lower:number, upper:number) {
  return Math.max(0, Math.min(end,upper)-Math.max(start,lower));
}
function buckets(sessions:Session[], start:number, end:number) {
  const first=new Date((start || (sessions.length ? sessions[sessions.length-1].started : end-1))*1000);
  first.setHours(0,0,0,0);
  const span=(end-seconds(first))/86400;
  const step=span>730?'year':span>75?'month':span>35?'week':'day';
  const cursor=new Date(first);
  if(step==='year') cursor.setMonth(0,1);
  else if(step==='month') cursor.setDate(1);
  const output:{label:string; from:number; total:number}[]=[];
  while(seconds(cursor)<end) {
    const from=seconds(cursor);
    const label=step==='year'?String(cursor.getFullYear()):step==='month'?
      cursor.toLocaleDateString(undefined,{month:'short',year:'numeric'}):dayText.format(cursor);
    if(step==='year') cursor.setFullYear(cursor.getFullYear()+1);
    else if(step==='month') cursor.setMonth(cursor.getMonth()+1);
    else cursor.setDate(cursor.getDate()+(step==='week'?7:1));
    const until=seconds(cursor);
    output.push({label,from,total:sessions.reduce((total,s)=>total+overlap(s.started,s.ended,Math.max(from,start),Math.min(until,end)),0)});
  }
  return output;
}

export function ActivityGraph({points,label}: {points:{label:string;total:number;from:number}[];label:string}) {
  const [selected,setSelected]=useState<number|null>(null);
  const maximum=Math.max(1,...points.map(p=>p.total));
  const active=points.find(p=>p.from===selected);
  return <><div className="activity-readout" aria-live="polite">{active ? `${active.label} · ${playtime(active.total)}` : 'Select a bar to inspect its playtime.'}</div>
    <div className="activity-chart" role="group" aria-label={label} style={{gridTemplateColumns:`repeat(${Math.max(1,points.length)}, minmax(12px, 1fr))`}}>
      {points.map((point,i)=><button key={point.from} className="activity-bar" aria-pressed={point.from===selected}
        aria-label={`${point.label}, ${playtime(point.total)}`} title={`${point.label} · ${playtime(point.total)}`} onFocus={()=>setSelected(point.from)}
        onPointerEnter={()=>setSelected(point.from)} onClick={()=>setSelected(point.from)}>
        <span style={{height:`${Math.max(2,point.total*100/maximum)}%`}}/>
        {(points.length<13 || i%Math.ceil(points.length/8)===0)&&<small>{point.label}</small>}
      </button>)}
    </div></>;
}

export function Statistics({data, onlyGame, open}: {data:Snapshot;onlyGame?:Game;open:(game:Game)=>void}) {
  const today=localDate(new Date());
  const [preset,setPreset]=useState<Preset>('week');
  const [from,setFrom]=useState(today);
  const [to,setTo]=useState(today);
  const [gameId,setGame]=useState(onlyGame?.id??'');
  const [history,setSessions]=useState<Session[]>([]);
  const [retroOnly,setRetroOnly]=useState(false);
  const sessions=useMemo(()=>retroOnly?history.filter(session=>session.console):history,[history,retroOnly]);
  const [todayTime,setTodayTime]=useState(0);
  const [status,setStatus]=useState('');
  const [page,setPage]=useState(0);
  const [start,end]=bounds(preset,from,to);
  const [dayStart,dayEnd]=bounds('today',from,to);
  const anyGame=[...data.games,...data.hidden];
  const retroTotal=anyGame.reduce((total,game)=>total+(game.retro?game.played:0),0);
  const game=anyGame.find(g=>g.id===gameId);
  const pulse = game?.played ?? data.allTime;
  useEffect(()=>{
    let active=true;
    setPage(0);
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start) {
      setSessions([]);setStatus('Choose a valid date range.');return;
    }
    setStatus('Loading sessions…');
    void call<Session[]>('session_history',{from:start,until:end,gameId:gameId||null}).then(rows=>{
      if(active){setSessions(rows);setStatus('');}
    }).catch(error=>{if(active){setSessions([]);setStatus(String(error));}});
    return ()=>{active=false;};
  },[start,end,gameId,pulse]);
  useEffect(()=>{
    let active=true;
    void call<Session[]>('session_history',{from:dayStart,until:dayEnd,gameId:gameId||null})
      .then(rows=>{if(active)setTodayTime(rows.reduce((sum,s)=>sum+(retroOnly&&!s.console?0:overlap(s.started,s.ended,dayStart,dayEnd)),0));})
      .catch(()=>{if(active)setTodayTime(0);});
    return ()=>{active=false;};
  },[dayStart,dayEnd,gameId,pulse,retroOnly]);
  const metrics=useMemo(()=>{
    const games=new Map<string,{name:string;total:number}>();
    const platforms=new Map<string,number>();
    const consoles=new Map<string,number>(), emulators=new Map<string,number>();
    let total=0,longest=0;
    for(const session of sessions) {
      const length=overlap(session.started,session.ended,start,end);
      total+=length;longest=Math.max(longest,length);
      const game=games.get(session.gameId)??{name:session.name,total:0};
      game.total+=length;games.set(session.gameId,game);
      platforms.set(session.platform,(platforms.get(session.platform)??0)+length);
      if(session.console)consoles.set(session.console,(consoles.get(session.console)??0)+length);
      if(session.emulator)emulators.set(session.emulator,(emulators.get(session.emulator)??0)+length);
    }
    const ranked=(values:Map<string,number>)=>[...values].sort((a,b)=>b[1]-a[1]);
    return {total,longest,games:[...games].sort((a,b)=>b[1].total-a[1].total),platforms:ranked(platforms),consoles:ranked(consoles),emulators:ranked(emulators)};
  },[sessions,start,end]);
  const chart=useMemo(()=>buckets(sessions,start,end),[sessions,start,end]);
  const displayPage=Math.min(page,Math.max(0,Math.ceil(sessions.length/12)-1));
  const retroRanks:[string,[string,number][]][]=[['Most-played consoles',metrics.consoles],['Playtime by emulator',metrics.emulators]];
  const values=[['All-time playtime',playtime(game?.played??(retroOnly?retroTotal:data.allTime))],['Today',playtime(todayTime)],
    ['Selected period',playtime(metrics.total)],['Games played',String(metrics.games.length)],
    ['Average session',sessionDuration(sessions.length?Math.round(metrics.total/sessions.length):0)],['Longest session',sessionDuration(metrics.longest)]];
  return <div className={onlyGame?'section':'screen'}>
    <header className="page-heading"><div><h1>{onlyGame?'Game statistics':'Statistics'}</h1><p>Playtime recorded on this PC.</p></div></header>
    <div className="library-controls">
      <div className="segmented" aria-label="Time period">{Object.entries(presets).map(([key,label])=><button key={key} aria-pressed={preset===key} onClick={()=>setPreset(key as Preset)}>{label}</button>)}</div>
      {!onlyGame&&<select aria-label="Game statistics filter" value={gameId} onChange={e=>setGame(e.target.value)}><option value="">All games</option>
        {anyGame.filter(g=>(!retroOnly||g.retro)&&(g.lastPlayed!==null||g.id===gameId)).sort((a,b)=>a.name.localeCompare(b.name)).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
      </select>}
      {!onlyGame&&anyGame.some(g=>g.retro)&&<button className="button" aria-pressed={retroOnly} onClick={()=>{setRetroOnly(!retroOnly);setGame('');setPage(0);}}>Retro only</button>}
    </div>
    {preset==='custom'&&<div className="library-controls"><label>From <input type="date" className="form-input" value={from} max={today} onChange={e=>setFrom(e.target.value)}/></label><label>Through <input type="date" className="form-input" value={to} max={today} onChange={e=>setTo(e.target.value)}/></label></div>}
    <div className="metric-grid">{values.map(([label,value])=><div className="metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <section className="experience-panel"><h2>Gaming activity</h2>
      {status?<p className="muted" role="status">{status}</p>:sessions.length?<ActivityGraph points={chart} label="Playtime by date"/>:<p className="muted">No sessions in this period.</p>}
    </section>
    {sessions.length>0&&<div className="experience-columns">
      <section className="experience-panel"><h2>Most played</h2>{metrics.games.slice(0,10).map(([id,value])=>{
        const entry=anyGame.find(g=>g.id===id);
        return <div className="rank-row" key={id}>{entry&&!entry.hidden&&!onlyGame?<button className="text-btn" onClick={()=>open(entry)}>{value.name}</button>:<span>{value.name}</span>}<strong>{playtime(value.total)}</strong></div>;
      })}</section>
      <section className="experience-panel"><h2>Playtime by platform</h2>{metrics.platforms.map(([platform,value])=><div className="platform-stat" key={platform}><div className="rank-row"><span>{platform}</span><strong>{playtime(value)}</strong></div><progress max={Math.max(1,metrics.total)} value={value} aria-label={`${platform} share of playtime`}/></div>)}</section>
    </div>}
    {(metrics.consoles.length>0||metrics.emulators.length>0)&&<div className="experience-columns">
      {retroRanks.map(([label,ranks])=><section key={label} className="experience-panel"><h2>{label}</h2>
        {ranks.map(([name,time])=><div className="rank-row" key={name}><span>{name}</span><strong>{playtime(time)}</strong></div>)}</section>)}
    </div>}
    <section className="experience-panel"><h2>Gaming history</h2>
      {sessions.length===0?<p className="muted">Individual sessions will appear here after Decky records playtime.</p>:<>
        <div className="table-scroll"><table><thead><tr><th>Game</th><th>Platform</th><th>Started</th><th>Duration</th></tr></thead><tbody>
          {sessions.slice(displayPage*12,displayPage*12+12).map(s=><tr key={s.id}><td>{s.name}{s.active?' · In progress':''}</td><td>{s.console??s.platform}{s.emulator?` · ${s.emulator}`:''}</td><td>{sessionText.format(new Date(s.started*1000))}</td><td>{sessionDuration(s.ended-s.started)}</td></tr>)}
        </tbody></table></div>
        <div className="buttons paging"><button className="button" disabled={displayPage===0} onClick={()=>setPage(displayPage-1)}>Previous</button><span className="muted">{displayPage+1} / {Math.ceil(sessions.length/12)}</span><button className="button" disabled={(displayPage+1)*12>=sessions.length} onClick={()=>setPage(displayPage+1)}>Next</button></div>
      </>}
    </section>
  </div>;
}
