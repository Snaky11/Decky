import { useEffect, useState } from 'react';
import { ControllerManager } from './controller-manager';
import { call, type Settings } from './model';

type Adapter = {key:string;model:string;utilization:number|null;memoryUsed:number|null;memoryCapacity:number;temperature:number|null};
export type Hardware = {cpuModel:string;cpu:number|null;cpuTemperature:number|null;ram:number;ramCapacity:number;os:string;
  disks:{mount:string;capacity:number;used:number}[];gpus:Adapter[]};
const percent=(n:number|null)=>n===null?'Unavailable':`${Math.round(n)}%`;
const temp=(n:number|null)=>n===null?'Unavailable':`${Math.round(n)} °C`;
const size=(n:number)=>`${(n/1073741824).toLocaleString(undefined,{maximumFractionDigits:1})} GiB`;

export function useHardware(interval:number, enabled=true) {
  const [samples,setSamples]=useState<Hardware[]>([]);
  const [fault,setFault]=useState('');
  useEffect(()=>{
    if(!enabled)return;
    let live=true;
    let timer=0;
    async function poll() {
      try {
        if(!document.hidden) {
          const sample=await call<Hardware>('hardware_sample');
          if(live) {setSamples(previous=>[...previous.slice(-59),sample]);setFault('');}
        }
      }catch(error){if(live)setFault(String(error));}
      if(live)timer=window.setTimeout(poll,interval);
    }
    void poll();
    return ()=>{live=false;clearTimeout(timer);};
  },[interval,enabled]);
  return {samples,fault,current:samples.at(-1)};
}

export function HardwareSummary({interval}:{interval:number}) {
  const {current,fault}=useHardware(Math.max(2000,interval));
  return <div className="rank-row"><span>{fault || (current ? `CPU ${percent(current.cpu)} · RAM ${current.ramCapacity?percent(current.ram*100/current.ramCapacity):'Unavailable'}` : 'Collecting a sample…')}</span></div>;
}

function Line({values,label}: {values:(number|null)[];label:string}) {
  let path='';
  let drawing=false;
  values.forEach((value,index)=>{
    if(value===null){drawing=false;return;}
    const x=400-Math.max(1,values.length-index)*400/60;
    const y=94-Math.max(0,Math.min(100,value))*0.86;
    path+=`${drawing?' L':' M'}${x.toFixed(2)} ${y.toFixed(2)} l.15 0`;
    drawing=true;
  });
  return <svg className="telemetry-chart" viewBox="0 0 400 100" role="img" aria-label={label}>
    {[12,40,68,94].map(y=><path key={y} className="chart-gridline" d={`M0 ${y} H400`}/>)}
    <path className="chart-line" d={path}/>
  </svg>;
}

export function Performance({settings,save}:{settings:Settings;save:(patch:Partial<Settings>)=>Promise<boolean>}) {
  const [section,setSection]=useState<'system'|'controller'>('system');
  const [adapter,setAdapter]=useState('');
  const {samples,current,fault}=useHardware(settings.monitorMs,section==='system');
  const gpu=current?.gpus.find(g=>g.key===adapter)??current?.gpus[0];
  const reading=(value:number|null)=>value===null&&samples.length<2?'Sampling…':percent(value);
  return <div className="screen">
    <header className="page-heading"><div><h1>Performance</h1><p>Live readings from Windows hardware APIs.</p></div></header>
    <div className="tabs"><button aria-pressed={section==='system'} onClick={()=>setSection('system')}>Hardware</button><button aria-pressed={section==='controller'} onClick={()=>setSection('controller')}>Controller</button></div>
    {section==='controller'?<ControllerManager settings={settings}/>:<>
      <div className="library-controls"><label>Refresh rate <select value={settings.monitorMs} onChange={e=>void save({monitorMs:Number(e.target.value)})}>
        <option value={500}>0.5 seconds</option><option value={1000}>1 second</option><option value={2000}>2 seconds</option><option value={5000}>5 seconds</option></select></label>
        {current&&<span className="muted">{current.os}</span>}</div>
      {fault&&<p className="muted" role="status">{fault}</p>}
      {!current?<p className="muted">Collecting hardware readings…</p>:<>
        <div className="experience-columns">
          <section className="experience-panel"><h2>CPU · {reading(current.cpu)}</h2><p className="muted">{current.cpuModel||'Model unavailable'}</p><Line values={samples.map(s=>s.cpu)} label="CPU utilization history"/><p className="muted">CPU temperature {temp(current.cpuTemperature)}</p></section>
          <section className="experience-panel"><h2>RAM · {current.ramCapacity?percent(current.ram/current.ramCapacity*100):'Unavailable'}</h2>
            <p className="muted">{current.ramCapacity?`${size(current.ram)} / ${size(current.ramCapacity)}`:'Capacity unavailable'}</p><Line values={samples.map(s=>s.ramCapacity?s.ram/s.ramCapacity*100:null)} label="Memory usage history"/></section>
          <section className="experience-panel"><h2>GPU · {gpu?reading(gpu.utilization):'Unavailable'}</h2>
            {current.gpus.length>1&&<select aria-label="GPU adapter" value={gpu?.key} onChange={e=>setAdapter(e.target.value)}>
              {current.gpus.map(g=><option key={g.key} value={g.key}>{g.model}</option>)}</select>}
            {gpu?<><p className="muted">{gpu.model}</p><Line values={samples.map(s=>s.gpus.find(g=>g.key===gpu.key)?.utilization??null)} label="GPU utilization history"/>
              <p className="muted">Dedicated GPU memory {gpu.memoryUsed===null?'usage unavailable':size(gpu.memoryUsed)}{gpu.memoryCapacity>0?` / ${size(gpu.memoryCapacity)}`:''}</p><p className="muted">GPU temperature {temp(gpu.temperature)}</p></>:<p className="muted">Windows did not expose a hardware adapter.</p>}</section>
          <section className="experience-panel"><h2>Storage</h2>
            {current.disks.length?current.disks.map(disk=><div key={disk.mount} className="platform-stat"><div className="rank-row"><strong>{disk.mount}</strong><span>{size(disk.used)} / {size(disk.capacity)}</span></div><progress max={disk.capacity} value={disk.used} aria-label={`Storage usage ${disk.mount}`}/></div>):<p className="muted">No mounted storage capacity reported.</p>}</section>
        </div>
      </>}
    </>}
  </div>;
}
