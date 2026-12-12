import { useEffect, useRef,useState } from 'react';
import { activePad,buttonLabel,usePads,vibrate } from './controller-input';
import type { Settings } from './model';

const magnitude=(point:[number,number])=>Math.min(1,Math.hypot(...point));
const format=(value:number)=>`${Math.round(value*100)}%`;
function Stick({label,point,zone}:{label:string;point:[number,number];zone:number}){
  return <div className="stick"><strong>{label}</strong>
    <svg role="img" aria-label={`${label}, x ${point[0].toFixed(2)}, y ${point[1].toFixed(2)}`} viewBox="0 0 120 120">
      <circle cx="60" cy="60" r="52" className="stick-edge"/>
      <path d="M8 60H112M60 8V112" className="chart-gridline"/>
      <circle cx="60" cy="60" r={52*zone/100} className="stick-deadzone"/>
      <circle cx={60+point[0]*49} cy={60-point[1]*49} r="5" className="stick-point"/>
    </svg><span className="muted">{format(magnitude(point))} from center</span>
  </div>;
}
export function ControllerManager({settings}:{settings:Settings}){
  const pads=usePads();
  const [selected,setSelected]=useState('');
  const [zone,setZone]=useState(settings.controller.deadzone);
  const [history,setHistory]=useState<{id:number;label:string;active:boolean}[]>([]);
  const [testing,setTesting]=useState(false);
  const [capture,setCapture]=useState(false);
  const [outcome,setOutcome]=useState('');
  const [vibrating,setVibrating]=useState(false);
  const last=useRef({id:'',buttons:0,event:0});
  const test=useRef<{id:string;deadline:number;peak:[number,number];samples:number;zone:number}|null>(null);
  const chosen=activePad(pads,selected||settings.controller.preferred);
  const family=settings.controller.symbols==='auto'?chosen?.family??'xbox':settings.controller.symbols;
  useEffect(()=>{
    const cancel=()=>setCapture(false);
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&capture){event.preventDefault();cancel();}};
    window.addEventListener('decky-end-capture',cancel);
    window.addEventListener('keydown',key);
    return ()=>{window.removeEventListener('decky-end-capture',cancel);window.removeEventListener('keydown',key);};
  },[capture]);
  useEffect(()=>{
    if(!chosen&&capture)setCapture(false);
    const stable=chosen?.id??'';
    if(last.current.id!==stable) {
      last.current={...last.current,id:stable,buttons:chosen?.buttons??0};setHistory([]);
    }else if(chosen&&chosen.buttons!==last.current.buttons){
      const changed=chosen.buttons^last.current.buttons;
      const items=Array.from({length:16},(_,index)=>index).filter(index=>Boolean(changed&(1<<index)))
        .map(index=>({id:++last.current.event,label:buttonLabel(family,index),active:!!(chosen.buttons&(1<<index))}));
      setHistory(old=>[...items.reverse(),...old].slice(0,14));
      last.current.buttons=chosen.buttons;
    }
    const measurement=test.current;
    if(!measurement)return;
    const controller=pads.find(p=>p.id===measurement.id);
    if(!controller||performance.now()>=measurement.deadline){
      const [left,right]=measurement.peak.map(v=>Math.round(v*100));
      setOutcome(!controller?'Controller disconnected during the test.':measurement.samples<10?'Too few readings. Stay on this tab and try again.':
        `Idle peak left ${left}%, right ${right}%. ${Math.max(left,right)>measurement.zone?'Movement exceeded the visual deadzone.':'Movement stayed within the visual deadzone.'}`);
      test.current=null;setTesting(false);
    }else{
      measurement.samples++;
      measurement.peak=[Math.max(measurement.peak[0],magnitude(controller.left)),Math.max(measurement.peak[1],magnitude(controller.right))];
    }
  },[pads,family,capture]);
  return <section className="experience-panel controller-manager" data-controller-capture={capture?'on':undefined}>
    <h2>Controller manager</h2>
    {pads.length===0?<p className="muted" role="status">No compatible controller connected. Press a button on your controller to activate it if needed.</p>:<>
      <div className="controller-device-list">{pads.map(pad=><button key={pad.id} className="button" aria-pressed={pad.id===chosen?.id} disabled={testing} onClick={()=>setSelected(pad.id)}>
        {pad.name} <span className="muted">{pad.connection}</span>
      </button>)}</div>
      {chosen&&<>
        <div className="rank-row"><span>Connected · {chosen.provider}</span><span>Battery {chosen.battery??'unavailable'}</span></div>
        <div className="controller-buttons" aria-label="Live buttons">{Array.from({length:16},(_,index)=><span key={index} className={chosen.buttons&(1<<index)?'on':''}
          aria-label={`${buttonLabel(family,index)} ${chosen.buttons&(1<<index)?'pressed':'released'}`}>{buttonLabel(family,index)}</span>)}</div>
        <div className="experience-columns"><Stick label="Left stick" point={chosen.left} zone={zone}/><Stick label="Right stick" point={chosen.right} zone={zone}/></div>
        <div className="experience-columns">{chosen.triggers.map((value,i)=><label key={i} className="field">{i===0?'Left':'Right'} trigger {format(value)}<progress value={value} max={1}/></label>)}</div>
        <div className="buttons"><label>Visual deadzone <select value={zone} disabled={testing} onChange={e=>setZone(Number(e.target.value))}>{[...new Set([0,5,10,15,20,25,30,40,50,60,zone])].sort((a,b)=>a-b).map(v=><option value={v} key={v}>{v}%</option>)}</select></label>
          <button className="button" disabled={testing} onClick={()=>{test.current={id:chosen.id,deadline:performance.now()+5000,peak:[0,0],samples:0,zone};setTesting(true);setOutcome('Leave both sticks untouched for five seconds.');}}>{testing?'Measuring…':'Test stick drift'}</button>
          {chosen.vibration&&<button className="button" disabled={vibrating} onClick={async()=>{
            setVibrating(true);try{await vibrate(chosen,true);setOutcome('Vibration test sent.');}catch(error){setOutcome(String(error));}finally{setVibrating(false);}
          }}>Test vibration</button>}
          <button className="button" aria-pressed={capture} onClick={()=>setCapture(!capture)}>{capture?'Stop capturing inputs':'Capture inputs'}</button>
        </div>
        {capture&&<p className="muted" role="status">Navigation is paused in Decky. Press the two center buttons together or Escape to resume.</p>}
        {outcome&&<p className="muted" role="status">{outcome}</p>}
        <section className="section"><h3>Input history</h3>{history.length?<ul className="controller-history">{history.map(entry=><li key={entry.id}>{entry.label} <span>{entry.active?'pressed':'released'}</span></li>)}</ul>:<p className="muted">Button changes appear here as you test.</p>}</section>
      </>}
    </>}
  </section>;
}
