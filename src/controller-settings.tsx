import { useState } from 'react';
import { activePad, buttonLabel, defaultBindings, usePadInfo, type PadFamily } from './controller-input';
import type { ControllerSettings as Options, Settings } from './model';

const actions=['Select','Back','Game actions','Search','Previous section','Next section','Quick menu'];
export function ControllerSettings({settings,save,enter,compact=false}:{
  settings:Settings;save:(patch:Partial<Settings>)=>Promise<boolean>;enter?:()=>void;compact?:boolean;
}){
  const pads=usePadInfo();
  const prefs=settings.controller;
  const choices=activePad(pads,prefs.preferred);
  const family:PadFamily=prefs.symbols==='auto'?(choices?.family??'xbox'):prefs.symbols;
  const [profile,setProfile]=useState('');
  const profileDevices=pads.map(p=>[p.id,p.name]);
  const saved=Object.keys(prefs.profiles).filter(id=>!pads.some(p=>p.id===id));
  const bindings=profile?prefs.profiles[profile]??prefs.bindings:prefs.bindings;
  const merge=(patch:Partial<Options>)=>void save({controller:{...prefs,...patch}});
  function toggle(key:'enabled'|'vibration'|'bigStart'|'bigConnect'|'returnBig'|'launchAnimation'|'shuffleAnimation'|'minimizeGame'|'restoreGame',label:string,description?:string){
    return <label className="setting-row"><span><strong>{label}</strong>{description&&<p>{description}</p>}</span>
      <input type="checkbox" role="switch" aria-label={label} checked={prefs[key]} onChange={e=>merge({[key]:e.target.checked})}/></label>;
  }
  function number(key:'deadzone'|'sensitivity'|'bigScale',label:string,values:number[]){
    const valid=[...new Set([...values,prefs[key]])].sort((a,b)=>a-b);
    return <label className="setting-row"><strong>{label}</strong><select value={prefs[key]} onChange={e=>merge({[key]:Number(e.target.value)})}>{valid.map(value=><option key={value} value={value}>{value}%</option>)}</select></label>;
  }
  return <div className={compact?'bp-control-settings':'setting-subgroup'}>
    {enter&&<div className="setting-row"><strong>Fullscreen controller interface</strong><button className="button primary" onClick={enter}>Enter Big Picture</button></div>}
    {toggle('enabled','Controller navigation in Big Picture')}
    <label className="setting-row"><strong>Preferred controller</strong><select value={prefs.preferred} onChange={e=>merge({preferred:e.target.value})}><option value="">First connected</option>
      {prefs.preferred&&!pads.some(p=>p.id===prefs.preferred)&&<option value={prefs.preferred}>Saved controller (disconnected)</option>}
      {pads.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label className="setting-row"><strong>Button symbols</strong><select value={prefs.symbols} onChange={e=>merge({symbols:e.target.value as Options['symbols']})}>
      <option value="auto">Auto</option><option value="xbox">Xbox</option><option value="playstation">PlayStation</option><option value="switch">Switch</option>
    </select></label>
    {number('deadzone','Navigation deadzone',[10,15,20,25,30,40,50,60])}
    {number('sensitivity','Navigation sensitivity',[15,30,45,55,70,85,100])}
    {toggle('vibration','Selection vibration','A short pulse on compatible controllers.')}
    <details className="experience-panel"><summary>Navigation bindings</summary>
      <label className="setting-row"><span>Profile</span><select value={profile} onChange={e=>setProfile(e.target.value)}><option value="">Default</option>
        {profileDevices.map(([id,name])=><option key={id} value={id}>{name}</option>)}
        {saved.map((id,i)=><option key={id} value={id}>Saved controller {i+1} (disconnected)</option>)}
      </select></label>
      {bindings.map((button,index)=><label key={actions[index]} className="setting-row"><span>{actions[index]}</span><select value={button} onChange={e=>{
        const desired=Number(e.target.value), previous=bindings.indexOf(desired), next=[...bindings];
        if(previous>=0)next[previous]=next[index];next[index]=desired;
        if(profile)merge({profiles:{...prefs.profiles,[profile]:next}});else merge({bindings:next});
      }}>{Array.from({length:12},(_,i)=><option value={i} key={i}>{buttonLabel(family,i)}</option>)}</select></label>)}
      <button className="button" onClick={()=>{
        if(!profile){merge({bindings:defaultBindings});return;}
        const profiles={...prefs.profiles};delete profiles[profile];merge({profiles});
      }}>{profile?'Use default bindings':'Reset bindings'}</button>
    </details>
    <h2 className="section">Big Picture and launching</h2>
    {toggle('bigStart','Start in Big Picture')}
    {toggle('bigConnect','Enter Big Picture when a controller connects')}
    {number('bigScale','Big Picture scale',[75,85,100,110,120,135,145])}
    {toggle('returnBig','Return to Big Picture after a game closes')}
    {toggle('minimizeGame','Minimize Decky when gameplay is detected')}
    {toggle('restoreGame','Restore Decky when a tracked game closes')}
    {toggle('launchAnimation','Game launch animation')}
    {toggle('shuffleAnimation','Shuffle animation')}
  </div>;
}
