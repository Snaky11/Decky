import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { call, date, type Settings } from './model';
import { Dialog } from './widgets';
import type { Notify } from './workshop';

export type Release={version:string;notes:string|null;size:number|null};
export const version='0.6.3';
const history:Record<string,string[]>={
  '0.6.3':['Updated the bundled SQLite to address a database security advisory.'],
  '0.6.2':['Added private one-to-one messages between accepted Decky friends.'],
  '0.6.1':['Moved Profile to a right-side panel opened by the friends button in the top-right corner.'],
  '0.6.0':['Optional Decky Accounts with Discord sign-in, gaming profiles, friends and notifications.','Contextual Discord Rich Presence with separate game sharing controls.','Private-by-default profiles and shared Workshop account ownership.'],
  '0.5.1':['Added the official Decky Discord invite.','Restored the original Decky logo in Windows.'],
  '0.5.0':['Workshop packages, Theme Studio, Dashboard Studio, and local artwork management.','Optional community Workshop with moderation.','Stable and beta channels with signed downloads and separate install confirmation.'],
  '0.4.0':['Emulator Manager, retro library, emulator tracking, and saved-game backups.'],
  '0.3.0':['Big Picture, controller navigation, R3 scrolling, Shuffle, and game handoff.'],
  '0.2.0':['Advanced statistics, hardware monitoring, dashboard customization, and Rich Presence.'],
  '0.1.0':['Windows launcher foundation, store detection, game library, and playtime tracking.'],
};
export const releaseNotes=history[version];
type Status={configured:boolean;stable:boolean;beta:boolean;lastChecked:number|null;ready:string|null;busy:boolean};
type Progress={version:string;bytes:number;total:number|null};
const mb=(bytes:number)=>`${(bytes/1048576).toFixed(1)} MiB`;
export function UpdateControls({notify,settings,save,available,onAvailable,compact=false}:{
  notify:Notify;settings:Settings;save:(patch:Partial<Settings>)=>Promise<boolean>;available?:Release|null;onAvailable?:(value:Release|null)=>void;compact?:boolean;
}){
  const [status,setStatus]=useState<Status|null>(null);
  const [release,setRelease]=useState<Release|null>(available??null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState<Progress>();
  const [confirm,setConfirm]=useState(false);
  const refresh=()=>call<Status>('update_status').then(setStatus);
  const feed=settings.updates.channel;
  const channel=feed==='stable'?'Stable':'Beta';
  useEffect(()=>{setRelease(available??null);},[available]);
  useEffect(()=>{setMessage('');setProgress(undefined);void refresh().catch(e=>setMessage(String(e)));},[feed]);
  useEffect(()=>{
    const token=listen<Progress>('update-progress',({payload})=>setProgress(payload));
    return()=>{void token.then(stop=>stop()).catch(()=>{});};
  },[]);
  async function check(){
    setBusy(true);setMessage('Checking for updates…');
    try{const result=await call<Release|null>('check_updates');setRelease(result);onAvailable?.(result);
      setMessage(result?`Decky ${result.version} is available.`:'You’re on the latest version for this channel.');
      if(result)notify(`Decky ${result.version} is available.`,false,'updates');
      await refresh();
    }catch(error){setMessage(String(error));notify(String(error),true,'updates');}finally{setBusy(false);}
  }
  async function download(){
    if(!release)return;
    setBusy(true);setProgress(undefined);setMessage('Downloading the signed update…');
    notify('Decky update downloading.',false,'updates');
    try{await call('download_update',{version:release.version});await refresh();
      setMessage('Signature verified. Ready to install.');notify('Verified update ready to install.',false,'updates');
    }catch(error){setMessage(String(error));notify(String(error),true,'updates');}finally{setBusy(false);}
  }
  async function install(){
    if(!status?.ready)return;
    setConfirm(false);setBusy(true);
    try{await call('install_update',{version:status.ready,confirmed:true});}
    catch(error){setMessage(String(error));notify(String(error),true,'updates');await refresh().catch(()=>{});setBusy(false);}
  }
  return <div className={compact?'setting-subgroup':'screen update-screen'}>
    {!compact&&<header className="page-heading"><div><h1>Updates</h1><p>Check and install signed Decky releases.</p></div></header>}
    <div className="metric-grid"><div className="metric"><span>Installed version</span><strong>{version}</strong></div>
      <div className="metric"><span>Available version</span><strong>{release?.version??status?.ready??'—'}</strong></div>
      <div className="metric"><span>Last checked · {channel}</span><strong>{status?.lastChecked?new Date(status.lastChecked*1000).toLocaleString():'Never'}</strong></div></div>
    <section className="experience-panel">
      <p className="muted">{status===null?'Reading update configuration…':status.configured?`${channel} channel · Signature verification required`:`Signed updates are unavailable on the ${channel.toLowerCase()} channel in this build.`}</p>
      <div className="buttons">
        <button className="button" disabled={!status?.configured||busy||status.busy} onClick={()=>void check()}>Check for Updates</button>
        {release&&status?.ready!==release.version&&<button className="button primary" disabled={busy||status?.busy} onClick={()=>void download()}>Download update</button>}
        {status?.ready&&<button className="button primary" disabled={busy} onClick={()=>setConfirm(true)}>Install and restart</button>}
      </div>
      {release?.size&&<p className="muted">Download size {mb(release.size)}</p>}
      {message&&<p role="status">{message}</p>}
      {progress&&<div className="update-progress"><progress aria-label="Update download" max={progress.total??undefined} value={progress.total?progress.bytes:undefined}/><span>{mb(progress.bytes)}{progress.total?` / ${mb(progress.total)}`:''}</span></div>}
    </section>
    <section className="experience-panel">
      <label className="setting-row"><strong>Release channel</strong><select value={feed} disabled={busy} onChange={e=>{setRelease(null);onAvailable?.(null);void save({updates:{...settings.updates,channel:e.target.value as 'stable'|'beta'}});}}>
        <option value="stable">Stable{status&&!status.stable?' · Unconfigured':''}</option><option value="beta">Beta{status&&!status.beta?' · Unconfigured':''}</option></select></label>
      <label className="setting-row"><strong>Check for updates on startup</strong><input type="checkbox" role="switch" checked={settings.updates.autoCheck} onChange={e=>void save({updates:{...settings.updates,autoCheck:e.target.checked}})}/></label>
      <label className="setting-row"><strong>Update notifications</strong><input type="checkbox" role="switch" checked={!settings.mutedNotifications.includes('updates')} onChange={e=>void save({mutedNotifications:e.target.checked?settings.mutedNotifications.filter(n=>n!=='updates'):[...settings.mutedNotifications,'updates']})}/></label>
    </section>
    {release?.notes&&<details className="experience-panel release-notes"><summary>Decky {release.version} release notes</summary><p className="preserve-lines">{release.notes}</p></details>}
    <ReleaseHistory/>
    {confirm&&<Dialog title="Install the verified update and restart?" close={()=>setConfirm(false)} className="controller-dialog">
      <p>Decky will close and the signed installer will start. Finish any games or unsaved changes first.</p>
      <div className="dialog-actions"><button data-pad-initial className="button" onClick={()=>setConfirm(false)}>Cancel</button><button className="button primary" onClick={()=>void install()}>Install and restart</button></div>
    </Dialog>}
  </div>;
}
export function ReleaseHistory(){
  return <div className="release-notes">{Object.entries(history).map(([id,notes])=><details key={id} className="experience-panel release-notes"><summary>Decky {id} release notes</summary><ul>{notes.map(note=><li key={note}>{note}</li>)}</ul></details>)}</div>;
}
