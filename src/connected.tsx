import { useState, type ReactNode } from 'react';
import { Bell } from 'lucide-react';
import type { Snapshot } from './model';
import { type Connected, type Preview, statusLabel, useActions, useConnected } from './connected-state';
import { ProfileCard, ProfileEditor, ProfilePreview, ShareCard } from './connected-profile';
import './connected.css';

function AccountForm({connected}:{connected:Connected}){
  type Phase='login'|'register'|'verify'|'recover'|'reset';
  const [phase,change]=useState<Phase>('login');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [code,setCode]=useState('');
  const {run,busy,message}=useActions();
  const titles={login:'Sign in',register:'Create a Decky account',verify:'Verify your email',recover:'Recover your password',reset:'Choose a new password'};
  const select=(value:Phase)=>{setPassword('');setCode('');change(value);};
  return <section className="connected-panel"><h2>{titles[phase]}</h2>
    <p className="muted">Decky Accounts are optional. Your local library and play history stay on this PC.</p>
    <form className="connected-form" onSubmit={e=>{
      e.preventDefault();
      run(async()=>{
        await connected.execute(phase,{email,password,code},false);
        if(phase==='register')select('verify');
        if(phase==='recover')select('reset');
      },phase==='register'||phase==='recover'?'Check your inbox for a verification code.':'');
    }}>
      <label>Email address<input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254}/></label>
      {['register','login','reset'].includes(phase)&&<label>{phase==='reset'?'New password':'Password'}<input type="password" autoComplete={phase==='login'?'current-password':'new-password'} value={password} onChange={e=>setPassword(e.target.value)} required minLength={phase==='login'?1:8} maxLength={72}/></label>}
      {['verify','reset'].includes(phase)&&<label>Email verification code<input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)} required pattern="[0-9]{6,10}"/></label>}
      <button className="button primary" disabled={busy}>{phase==='recover'?'Send recovery code':titles[phase]}</button>
    </form>
    <div className="connected-actions">
      {phase==='login'?<>
        <button className="button" disabled={busy} onClick={()=>select('register')}>Create account</button>
        <button className="button" disabled={busy} onClick={()=>select('recover')}>Forgot password</button>
        <button className="button" disabled={busy} onClick={()=>select('verify')}>Verify email</button>
        {connected.status?.providers.map(provider=><button key={provider} className="button" disabled={busy} onClick={()=>run(()=>connected.execute('oauth',{provider}))}>Continue with {provider==='google'?'Google':'Discord'}</button>)}
      </>:<button className="button" disabled={busy} onClick={()=>select('login')}>Back to sign-in</button>}
      {phase==='verify'&&<button className="button" disabled={busy||!email} onClick={()=>run(()=>connected.execute('resend',{email},false),'Check your inbox.')}>Resend code</button>}
    </div>{message&&<p role="status">{message}</p>}
  </section>;
}

function AccountControls({connected}:{connected:Connected}){
  const [password,setPassword]=useState('');
  const [confirm,setConfirm]=useState('');
  const [providers,setProviders]=useState<{provider:string;id:string}[]>();
  const [unlink,setUnlink]=useState<{provider:string;id:string}>();
  const {run,busy,message}=useActions();
  const readProviders=async()=>setProviders(await connected.execute<{provider:string;id:string}[]>('identities',{},false));
  return <section className="connected-panel"><h2>Account settings</h2>
    <div className="connected-actions">
      <button className="button" disabled={busy} onClick={()=>run(()=>connected.execute('logout'))}>Sign out</button>
      <button className="button" disabled={busy} onClick={()=>run(()=>connected.execute('export',{},false))}>Export account data</button>
      <button className="button" disabled={busy} onClick={()=>run(readProviders)}>Manage connected providers</button>
    </div>
    {providers&&<div>
      {providers.map(item=><div className="connected-person" key={item.id}><span>{item.provider}</span>
        {providers.length>1&&item.provider!=='email'&&<button className="button small" disabled={busy} onClick={()=>setUnlink(item)}>Unlink</button>}
      </div>)}
      {connected.status?.providers.filter(provider=>!providers.some(item=>item.provider===provider)).map(provider=>
        <button key={provider} className="button" disabled={busy} onClick={()=>run(async()=>{await connected.execute('linkIdentity',{provider},false);await readProviders();},'Provider linked.')}>Link {provider==='google'?'Google':'Discord'}</button>
      )}
      {unlink&&<div className="connected-person"><span>Remove {unlink.provider} as a sign-in method?</span><div className="connected-actions">
        <button className="button danger" disabled={busy} onClick={()=>run(async()=>{await connected.execute('unlinkIdentity',{id:unlink.id},false);setUnlink(undefined);await readProviders();},'Provider unlinked.')}>Confirm unlink</button>
        <button className="button" onClick={()=>setUnlink(undefined)}>Cancel</button>
      </div></div>}
    </div>}
    <details><summary>Change password</summary><form className="connected-form" onSubmit={e=>{e.preventDefault();run(async()=>{await connected.execute('password',{password},false);setPassword('');},'Password updated.');}}>
      <label>New password<input value={password} onChange={e=>setPassword(e.target.value)} type="password" autoComplete="new-password" minLength={8} maxLength={72} required/></label>
      <button className="button" disabled={busy}>Change password</button>
    </form></details>
    <details><summary>Delete Decky account</summary><p className="muted">This permanently deletes your online profile, relationships, and Workshop listings. Local games and installed Workshop files stay on this PC. Sign out and sign in again first.</p>
      <form className="connected-form" onSubmit={e=>{e.preventDefault();run(()=>connected.execute('delete',{confirm}));}}>
        <label>Type DELETE to confirm<input value={confirm} onChange={e=>setConfirm(e.target.value)} required/></label>
        <button className="button danger" disabled={busy||confirm!=='DELETE'}>Permanently delete online account</button>
      </form>
    </details>{message&&<p role="status">{message}</p>}
  </section>;
}

function Contacts({connected,blockedOnly=false}:{connected:Connected;blockedOnly?:boolean}){
  const [query,setQuery]=useState('');
  const [found,setFound]=useState<{username:string;profile?:Preview;requestable?:boolean}>();
  const [report,setReport]=useState<string>();
  const [reason,setReason]=useState('');
  const {run,busy,message}=useActions();
  const {community}=connected;
  if(!community)return null;
  const change=(action:string,username:string)=>run(async()=>{await connected.execute(action,{username});setFound(undefined);},
    action==='request'?'Friend request submitted.':'');
  const view=(username:string)=>run(async()=>{
    const result=await connected.execute<{profile?:Preview;requestable?:boolean}>('view',{username},false);
    setFound({username,...result});
  });
  const act=(operation:string,username:string,label:string)=><button className="button small" disabled={busy} onClick={()=>change(operation,username)}>{label}</button>;
  const friendRows=community.relationships;
  return <>
    {!blockedOnly&&<>
      <section className="connected-panel"><h2>Find a friend</h2>
        <form className="connected-actions" onSubmit={e=>{e.preventDefault();view(query.trim().toLowerCase());}}>
          <input aria-label="Exact Decky username" value={query} maxLength={24} required onChange={e=>setQuery(e.target.value)}/>
          <button className="button primary" disabled={busy||!query.trim()}>Search</button>
        </form>{found&&<div className="connected-result">
          {found.profile?<ProfileCard value={found.profile}/>:<p className="muted">{found.requestable?'This profile is private.':'No profile available for @'+found.username+'.'}</p>}
          {found.requestable&&act('request',found.username,'Send friend request')}
          {(found.profile||found.requestable)&&act('block',found.username,'Block user')}
          {found.profile&&<button className="button small" onClick={()=>setReport(found.username)}>Report user</button>}
        </div>}
      </section>
      <section className="connected-panel"><h2>Friend requests</h2>
        {!friendRows.some(friend=>!friend.accepted)&&<p className="muted">No pending requests.</p>}
        {friendRows.filter(friend=>!friend.accepted).map(friend=><div className="connected-person" key={friend.username}>
          <div><strong>@{friend.username}</strong><small>{friend.outgoing?'Sent':'Received'}</small></div><div className="connected-actions">
          {friend.outgoing?act('cancel',friend.username,'Cancel request'):<>{act('accept',friend.username,'Accept')}{act('decline',friend.username,'Decline')}</>}
          {act('block',friend.username,'Block')}<button className="button small" onClick={()=>setReport(friend.username)}>Report</button>
          </div>
        </div>)}
      </section>
      <section className="connected-panel"><h2>Friends</h2>
        {!friendRows.some(friend=>friend.accepted)&&<p className="muted">Accepted friends will appear here.</p>}
        {friendRows.filter(friend=>friend.accepted).map(friend=><div key={friend.username} className="connected-person">
          <div><strong>{friend.displayName||friend.username}</strong><small>@{friend.username} · {friend.game?'Playing '+friend.game:statusLabel[friend.status]??'Offline'}</small></div>
          <div className="connected-actions"><button className="button small" disabled={busy} onClick={()=>view(friend.username)}>View profile</button>{act('remove',friend.username,'Remove')}{act('block',friend.username,'Block')}
          <button className="button small" onClick={()=>setReport(friend.username)}>Report</button></div>
        </div>)}
      </section>
    </>}
    {(blockedOnly||community.blocked.length>0)&&<section className="connected-panel"><h2>Blocked users</h2>
      {!community.blocked.length&&<p className="muted">No blocked users.</p>}
      {community.blocked.map(username=><div key={username} className="connected-person"><strong>@{username}</strong>{act('unblock',username,'Unblock')}</div>)}
    </section>}
    {report&&<section className="connected-panel"><h2>Report @{report}</h2><form className="connected-form" onSubmit={e=>{e.preventDefault();run(async()=>{await connected.execute('report',{username:report,reason});setReport(undefined);setReason('');},'Report sent to Decky moderation.');}}>
      <label>Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} required minLength={8} maxLength={400}/></label>
      <div className="connected-actions"><button className="button primary" disabled={busy}>Send report</button><button type="button" className="button" onClick={()=>setReport(undefined)}>Cancel</button></div>
    </form></section>}{message&&<p role="status">{message}</p>}
  </>;
}

const activityLabels:Record<string,string>={completed:'Completed',milestone:'Milestone',achievement:'Achievement',playing:'Playing',workshop:'Workshop creation'};
export function ActivityWidget(){
  const connected=useConnected();
  const [muted,setMuted]=useState<string[]>(()=>{
    try{return JSON.parse(localStorage.getItem('decky-activity-muted')??'[]');}catch{return [];}
  });
  function toggle(key:string){
    const next=muted.includes(key)?muted.filter(value=>value!==key):[...muted,key];
    setMuted(next);localStorage.setItem('decky-activity-muted',JSON.stringify(next));
  }
  if(!connected?.community?.profile)return <p className="muted">Sign in to view shared activity from accepted friends.</p>;
  const {community}=connected;
  const playing=muted.includes('playing')?[]:community.relationships.filter(friend=>friend.accepted&&friend.game);
  const activity=community.activity.filter(item=>!muted.includes(item.kind));
  return <>
    {!playing.length&&!activity.length&&<p className="muted">No shared friend activity.</p>}
    {playing.slice(0,8).map(friend=><div className="rank-row" key={friend.username}><strong>@{friend.username}</strong><span>Playing {friend.game}</span></div>)}
    {activity.slice(0,12).map((item,index)=><div className="rank-row" key={item.created_at+'-'+index}><strong>@{item.username}</strong><span>{activityLabels[item.kind]} · {item.title}</span></div>)}
    <details><summary>Activity types</summary>{Object.entries(activityLabels).map(([key,label])=><label className="check-label" key={key}><input type="checkbox" checked={!muted.includes(key)} onChange={()=>toggle(key)}/>{label}</label>)}</details>
  </>;
}

function ActivityComposer({connected,library}:{connected:Connected;library:Snapshot|null}){
  const [kind,setKind]=useState('completed');
  const [title,setTitle]=useState('');
  const {run,busy,message}=useActions();
  return <section className="connected-panel"><h2>Share an activity</h2>
    <form className="connected-form" onSubmit={e=>{e.preventDefault();run(async()=>{await connected.execute('share',{kind,title});setTitle('');},'Shared with accepted friends.');}}>
      <label>Activity type<select value={kind} onChange={e=>setKind(e.target.value)}>{['completed','milestone','achievement'].map(key=><option key={key} value={key}>{activityLabels[key]}</option>)}</select></label>
      <label>Activity title<input maxLength={100} required value={title} onChange={e=>setTitle(e.target.value)} list="completed-games"/></label>
      <datalist id="completed-games">{library?.games.filter(g=>!g.hidden&&!g.private&&g.status==='completed').map(g=><option key={g.id} value={g.name}/>)}</datalist>
      <button className="button primary" disabled={busy}>Share with friends</button>
    </form>{message&&<p role="status">{message}</p>}
  </section>;
}

function Notifications({connected}:{connected:Connected}){
  const {community,local,setLocal,mode,setMode}=connected;
  const {run,busy,message}=useActions();
  const items=[...local,...(community?.notices??[])].sort((a,b)=>b.created_at.localeCompare(a.created_at));
  function manage(operation:string,id?:number){
    run(async()=>{
      if(id===undefined||id<0)setLocal(rows=>operation==='delete'?rows.filter(row=>row.id!==id):rows.map(row=>id===undefined||row.id===id?{...row,read:true}:row));
      if((id===undefined&&community?.profile)||(id??0)>0)await connected.execute('notice',{operation,id});
    });
  }
  return <section className="connected-panel"><div className="connected-person"><h2>Notification center</h2>
    <button className="button small" disabled={busy||!items.some(item=>!item.read)} onClick={()=>manage('readAll')}>Mark all as read</button></div>
    <label className="check-label"><input type="checkbox" checked={mode==='dnd'} onChange={e=>setMode(e.target.checked?'dnd':'online')}/> Do Not Disturb</label>
    {!items.length&&<p className="muted">You’re all caught up.</p>}
    {items.map(item=><div className="connected-person" key={item.id}><div><strong>{!item.read&&<i className="update-dot" aria-label="Unread"/>}{item.message}</strong><small>{new Date(item.created_at).toLocaleString()}</small></div><div className="connected-actions">
      {!item.read&&<button className="button small" disabled={busy} onClick={()=>manage('read',item.id)}>Mark read</button>}
      <button className="button small" disabled={busy} onClick={()=>manage('delete',item.id)}>Delete</button>
    </div></div>)}{message&&<p role="status">{message}</p>}
  </section>;
}

const tabs=[['profile','Profile'],['friends','Friends'],['notifications','Notifications'],['account','Account'],['privacy','Privacy']] as const;
type Tab=typeof tabs[number][0];
export function CommunityPage({initial,library,embedded=false}:{initial:Tab;library:Snapshot|null;embedded?:boolean}){
  const connected=useConnected();
  const [tab,setTab]=useState(initial);
  const {run,message,busy}=useActions();
  if(!connected)return null;
  const {status,community,online,mode,setMode}=connected;
  const unread=connected.local.filter(item=>!item.read).length+(community?.notices.filter(item=>!item.read).length??0);
  let content:ReactNode;
  if(tab==='notifications')content=<Notifications connected={connected}/>;
  else if(!status)content=<p role="status" className="muted">Checking account availability…</p>;
  else if(!status.configured)content=<section className="connected-panel"><h2>Decky Accounts unavailable</h2><p className="muted">This build has no connected service configured. Your local library, Workshop content, and settings are available offline.</p></section>;
  else if(!status.displayName)content=<AccountForm connected={connected}/>;
  else if(!online)content=<section className="connected-panel"><h2>Account service unavailable</h2>
    <p className="muted">Decky will reconnect automatically. Local features are available.</p>
    <div className="connected-actions"><button className="button" onClick={()=>void connected.refresh()}>Retry</button><button className="button" disabled={busy} onClick={()=>run(()=>connected.execute('logout'))}>Sign out locally</button></div>{message&&<p role="status">{message}</p>}
  </section>;
  else if(tab==='account')content=<AccountControls connected={connected}/>;
  else if(!community?.profile)content=<ProfileEditor connected={connected} library={library}/>;
  else if(tab==='privacy')content=<><ProfileEditor key={community.profile.username} connected={connected} privacy library={library}/><Contacts connected={connected} blockedOnly/></>;
  else if(tab==='friends')content=<><Contacts connected={connected}/><section className="connected-panel"><h2>Shared friend activity</h2><ActivityWidget/></section></>;
  else content=<>{community.preview&&<><ProfilePreview value={community.preview} visibility={community.profile.fields.visibility}/><ShareCard profile={community.preview} library={library}/></>}
    <ProfileEditor key={community.profile.username} connected={connected} library={library}/>{community.profile.fields.shareActivity&&<ActivityComposer connected={connected} library={library}/>}</>;
  return <div className={embedded?'connected':'screen connected'}>
    {!embedded&&<header className="connected-heading"><h1>{tabs.find(([key])=>key===tab)?.[1]}</h1>
      {online&&community?.profile&&<label>Online status<select value={mode} onChange={e=>setMode(e.target.value)}>{Object.entries(statusLabel).filter(([key])=>key!=='playing').map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}
    </header>}
    {!embedded&&<nav className="connected-actions" aria-label="Decky account sections">{tabs.map(([key,label])=><button className={key===tab?'button primary':'button'} key={key} aria-current={key===tab?'page':undefined} onClick={()=>setTab(key)}>{key==='notifications'&&<Bell size={16}/>} {label}{key==='notifications'&&unread>0?' ('+unread+')':''}</button>)}</nav>}
    {content}
  </div>;
}
