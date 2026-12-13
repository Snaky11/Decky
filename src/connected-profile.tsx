import { useEffect, useState } from 'react';
import { CircleUserRound } from 'lucide-react';
import { call, playtime, type Snapshot } from './model';
import { type Connected, type Fields, type Preview, useActions } from './connected-state';
import logo from './assets/mark-white.svg';

const profileFields={favorites:'Favorite games',platforms:'Favorite platforms',stats:'Selected statistics',mostPlayed:'Most-played games'};
const keys=Object.keys(profileFields) as (keyof typeof profileFields)[];
const imageKeys=['avatar','banner'] as const;
const safeImage=(value?:string)=>value&&value.length<=195000&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)?value:undefined;

async function resize(file:File, type:typeof imageKeys[number]){
  if(file.size>4_000_000||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Choose a PNG, JPEG, or WebP image under 4 MB.');
  const bitmap=await createImageBitmap(file,{resizeWidth:type==='banner'?720:192,resizeHeight:type==='banner'?220:192});
  try{
    const canvas=document.createElement('canvas');
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Could not prepare this picture.');
    ctx.drawImage(bitmap,0,0);
    const result=canvas.toDataURL('image/webp',.76);
    if(!safeImage(result))throw Error('Choose a smaller picture.');
    return result;
  }finally{bitmap.close();}
}

export function ProfileEditor({connected,library,privacy=false}:{connected:Connected;library:Snapshot|null;privacy?:boolean}){
  const remote=connected.community?.profile;
  const [username,setUsername]=useState(remote?.username??'');
  const [fields,setFields]=useState<Fields>(remote?.fields??{});
  const {run,busy,message}=useActions();
  const patch=(values:Fields)=>setFields(value=>({...value,...values}));
  const [available,setAvailable]=useState('');
  const local=library?.games.filter(game=>!game.private&&!game.hidden)??[];
  const used=local.filter(game=>game.played>0);
  const suggested={
    favorites:local.filter(game=>game.favorite).slice(0,4).map(game=>game.name).join(', '),
    platforms:[...new Set(local.filter(game=>game.favorite).map(game=>game.platform))].slice(0,5).join(', '),
    stats:used.length?[playtime(used.reduce((sum,game)=>sum+game.played,0)),used.length+' games'].join(' · '):'',
    mostPlayed:[...used].sort((a,b)=>b.played-a.played).slice(0,4).map(game=>game.name).join(', '),
  };
  const check=()=>run(async()=>{
    const result=await connected.execute<{available:boolean}>('availability',{username},false);
    setAvailable(result.available?'Username available.':'Username unavailable.');
  });
  return <section className="connected-panel"><h2>{privacy?'Profile privacy':remote?'Edit profile':'Choose your Decky ID'}</h2>
    <form className="connected-form" onSubmit={e=>{e.preventDefault();run(()=>connected.execute('save',{username,fields}),'Profile saved.');}}>
      {(!privacy||!remote)&&<>
        <label>Decky username<input value={username} onChange={e=>{setUsername(e.target.value.toLowerCase());setAvailable('');}} required pattern="[a-z][a-z0-9_]{2,23}" maxLength={24}/></label>
        <div className="connected-actions"><button type="button" className="button" disabled={busy||!/^[a-z][a-z0-9_]{2,23}$/.test(username)} onClick={check}>Check availability</button><span role="status">{available}</span></div>
        <p className="muted">Use 3–24 letters, numbers, or underscores. Start with a letter. You can change it once every 30 days.</p>
        <label>Display name<input value={fields.displayName??''} onChange={e=>patch({displayName:e.target.value})} required maxLength={40}/></label>
        <label>Biography<textarea value={fields.bio??''} onChange={e=>patch({bio:e.target.value})} maxLength={280}/></label>
        <div className="connected-columns">{imageKeys.map(key=><div key={key}>
          {safeImage(fields[key])&&<img className="connected-upload-preview" src={safeImage(fields[key])} alt="Selected image preview"/>}
          <label>{key==='avatar'?'Profile picture':'Profile banner'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)run(async()=>patch({[key]:await resize(file,key)}));}}/></label>
          {fields[key]&&<button type="button" className="text-btn" onClick={()=>patch({[key]:''})}>Remove image</button>}
        </div>)}</div>
        {keys.map(key=><div key={key}><label>{profileFields[key]}<input maxLength={280} value={fields[key]??''} onChange={e=>patch({[key]:e.target.value})}/></label>
          {suggested[key]&&<button type="button" className="text-btn" onClick={()=>patch({[key]:suggested[key].slice(0,280)})}>Copy from this PC</button>}
        </div>)}
      </>}
      <label>Who can see your profile?<select value={fields.visibility??'private'} onChange={e=>patch({visibility:e.target.value})}><option value="private">Only me</option><option value="friends">Accepted friends</option><option value="public">Signed-in Decky users</option></select></label>
      <label>Who can send a friend request?<select value={fields.requestPolicy??'none'} onChange={e=>patch({requestPolicy:e.target.value})}><option value="none">Nobody</option><option value="exact">People who know my exact Decky username</option></select></label>
      <label className="check-label"><input type="checkbox" checked={fields.sharePresence??false} onChange={e=>patch({sharePresence:e.target.checked})}/> Show my online status to accepted friends</label>
      <label className="check-label"><input type="checkbox" checked={fields.shareGame??false} onChange={e=>patch({shareGame:e.target.checked})}/> Share my current game with accepted friends while online</label>
      <label className="check-label"><input type="checkbox" checked={fields.shareActivity??false} onChange={e=>patch({shareActivity:e.target.checked})}/> Allow me to share selected gaming activity with accepted friends</label>
      <label className="check-label"><input type="checkbox" checked={fields.notifications??true} onChange={e=>patch({notifications:e.target.checked})}/> Receive friend request notifications</label>
      <label className="check-label"><input type="checkbox" checked={fields.activityNotifications??false} onChange={e=>patch({activityNotifications:e.target.checked})}/> Receive notifications when friends share an activity</label>
      <button className="button primary" disabled={busy}>Save {privacy?'privacy settings':'profile'}</button>
    </form>{message&&<p role="status">{message}</p>}
  </section>;
}

const badgeShapes:Record<string,string>={
  'Decky Founder':'M8 5h8l3 4-7 10-7-10 3-4ZM5 9h14M9 5l3 14 3-14',
  'Decky Developer':'m8 6-5 6 5 6m8-12 5 6-5 6m-3-13-2 14',
  'Decky Staff':'M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Zm-3 9 2 2 4-4',
  'Early Supporter':'M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M6 18l2-2m8-8 2-2M12 9v6m-3-3h6',
  'Beta Tester':'M8 4h8m-6 0v7l-5 7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2l-5-7V4m-6 11h8',
  'Workshop Creator':'m12 3 8 5v8l-8 5-8-5V8l8-5Zm0 10v8m-8-13 8 5 8-5m-12-2 8 5',
  'Theme Designer':'M4 5h16v14H4zM4 10h16m-10 0v9m4-4h3',
};

export function ProfileCard({value}:{value:Preview}){
  const {fields}=value;
  return <article className="connected-panel connected-profile">
    {safeImage(fields.banner)&&<img className="connected-banner" src={fields.banner} alt=""/>}
    <header>{safeImage(fields.avatar)?<img className="connected-avatar" src={fields.avatar} alt=""/>:<CircleUserRound size={48}/>}
      <div><h2>{value.displayName??value.username}</h2><span className="muted">@{value.username} · Joined {new Date(value.createdAt).toLocaleDateString()} · {value.friendsCount} friends</span></div></header>
    {fields.bio&&<p className="connected-bio">{fields.bio}</p>}
    {value.game&&<p>Currently playing {value.game}</p>}
    <div className="connected-columns">{keys.map(key=>fields[key]&&<div key={key}><h3>{profileFields[key]}</h3><p>{fields[key]}</p></div>)}</div>
    {!!value.badges.length&&<ul className="connected-badges">{value.badges.map(badge=><li key={badge}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={badgeShapes[badge]}/></svg>{badge}
    </li>)}</ul>}
    {!!value.creations.length&&<section><h3>Workshop creations</h3><ul>{value.creations.map(creation=><li key={creation.id}>{creation.name} <small className="muted">· {creation.kind}</small></li>)}</ul></section>}
  </article>;
}

export function ProfilePreview({value,visibility}:{value:Preview;visibility?:string}){
  const [audience,setAudience]=useState('self');
  const visible=audience==='self'||visibility==='public'||(audience==='friend'&&visibility==='friends');
  return <section className="connected-panel">
    <h2>Profile preview</h2>
    <label>Preview as<select value={audience} onChange={e=>setAudience(e.target.value)}>
      <option value="self">Myself</option><option value="friend">An accepted friend</option><option value="other">Another Decky user</option>
    </select></label>
    {visible?<ProfileCard value={value}/>:<p className="muted">Your current privacy settings hide this profile from that audience.</p>}
  </section>;
}

export function ShareCard({profile,library}:{profile:Preview;library:Snapshot|null}){
  const [kind,setKind]=useState('Profile');
  const [theme,setTheme]=useState('#131722');
  const [layout,setLayout]=useState('wide');
  const [preview,setPreview]=useState('');
  const {run,busy,message}=useActions();
  const completion=library?.games.filter(game=>!game.private&&!game.hidden&&game.status==='completed').slice(0,4).map(game=>game.name).join(', ');
  const entries:Record<string,string>={'Profile':'@'+profile.username,'Favorite games':profile.fields.favorites??'','Gaming statistics':profile.fields.stats??'',
    'Workshop creator':profile.creations.map(creation=>creation.name).slice(0,4).join(', '),'Game completion':completion??''};
  const line=entries[kind];
  useEffect(()=>{
    setPreview('');
    if(!line)return;
    // Strip obvious addresses and filesystem paths, including from user-supplied card text.
    const safe=(text:string)=>text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b[a-z]:[\\/]\S+|\\\\\S+|(?:^|\s)\/(?:home|users|mnt)\/\S+/gi,'[removed]');
    let live=true;
    const mark=new Image();
    mark.onload=()=>{
      if(!live)return;
      const canvas=document.createElement('canvas');
      canvas.width=layout==='square'?720:960;canvas.height=layout==='square'?720:500;
      const ctx=canvas.getContext('2d');if(!ctx)return;
      ctx.fillStyle=theme;ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(mark,48,48,70,66);ctx.fillStyle='#ffffff';ctx.font='600 28px system-ui';ctx.fillText('Decky',137,91);
      ctx.fillStyle='#bfc4cf';ctx.font='500 26px system-ui';ctx.fillText(kind.toUpperCase(),52,190);
      ctx.fillStyle='#ffffff';ctx.font='700 48px system-ui';ctx.fillText(safe(profile.displayName??profile.username),50,259,canvas.width-100);
      ctx.font='400 33px system-ui';
      let row='', y=322;
      for(const word of safe(line).split(/\s+/)){
        if(row&&ctx.measureText(row+' '+word).width>canvas.width-100){ctx.fillText(row,52,y,canvas.width-104);y+=45;row='';}
        if(y>canvas.height-35)break;
        row+=(row?' ':'')+word;
      }
      if(row&&y<=canvas.height-35)ctx.fillText(row,52,y,canvas.width-104);
      setPreview(canvas.toDataURL('image/png'));
    };
    mark.src=logo;
    return ()=>{live=false;};
  },[kind,theme,layout,line,profile.displayName,profile.username]);
  return <section className="connected-panel"><h2>Export a shareable card</h2><div className="connected-columns">
    <label>Card type<select value={kind} onChange={e=>setKind(e.target.value)}>{Object.keys(entries).map(value=><option key={value}>{value}</option>)}</select></label>
    <label>Layout<select value={layout} onChange={e=>setLayout(e.target.value)}><option value="wide">Wide</option><option value="square">Square</option></select></label>
    <label>Background<select value={theme} onChange={e=>setTheme(e.target.value)}><option value="#131722">Midnight</option><option value="#0a0a0a">Original</option><option value="#232323">Graphite</option></select></label>
    </div>
    {preview?<><img className="connected-card-preview" alt="PNG export preview" src={preview}/><button className="button primary" disabled={busy} onClick={()=>run(()=>call('export_profile_card',{image:preview}))}>Save PNG</button></>:<p className="muted">Add information for this card to preview it.</p>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
