import { useDeferredValue, useState } from 'react';
import { Delete, Space } from 'lucide-react';
import { Dialog } from './widgets';
import { gamePlatform, type Game } from './model';

function Keyboard({text,change}: {text:string; change:(value:string)=>void}) {
  const [symbols,setSymbols]=useState(false);
  const letters=symbols?'0123456789-_.!?:/@#%+&()[]':'QWERTYUIOPASDFGHJKLZXCVBNM';
  return <div className="virtual-keyboard" role="group" aria-label="On-screen keyboard">
    {Array.from(letters).map((key,index)=><button type="button" key={key} className="button" data-pad-initial={index===0?'true':undefined} onClick={()=>change((text+key).slice(0,300))}>{key}</button>)}
    <div className="virtual-keyboard-actions">
      <button type="button" className="button" onClick={()=>setSymbols(!symbols)}>{symbols?'Letters':'Numbers & symbols'}</button>
      <button type="button" className="button" aria-label="Space" onClick={()=>change((text+' ').slice(0,300))}><Space size={18}/> Space</button>
      <button type="button" className="button" aria-label="Backspace" onClick={()=>change(Array.from(text).slice(0,-1).join(''))}><Delete size={18}/></button>
      <button type="button" className="button" onClick={()=>change('')}>Clear</button>
    </div>
  </div>;
}
function recentSearches():string[]{
  try {const saved=JSON.parse(localStorage.getItem('decky-recent-searches')||'[]');return Array.isArray(saved)?saved.filter(v=>typeof v==='string').slice(0,7):[];}
  catch{return [];}
}
export function DeckySearch({games,close,choose}:{games:Game[];close:()=>void;choose:(game:Game)=>void}){
  const [text,setText]=useState('');
  const [recent]=useState(recentSearches);
  const filter=useDeferredValue(text.trim().toLocaleLowerCase());
  const found=filter?games.filter(g=>[g.name,g.platform,gamePlatform(g),g.retro?.metadata.title??'',...g.tags,...g.collections].some(value=>value.toLocaleLowerCase().includes(filter))).slice(0,7):
    [...games].sort((a,b)=>(b.lastPlayed??0)-(a.lastPlayed??0)).slice(0,4);
  function accept(game:Game){
    const query=text.trim();
    if(query)localStorage.setItem('decky-recent-searches',JSON.stringify([query,...recent.filter(term=>term.toLowerCase()!==query.toLowerCase())].slice(0,7)));
    choose(game);
  }
  return <Dialog title="Search your library" close={close} className="controller-dialog search-dialog">
    <label className="field">Game, platform, tag or collection<input aria-label="Search your library" type="search" maxLength={300} data-no-pad-edit value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{
      if(e.key==='Enter'&&found[0]){e.preventDefault();accept(found[0]);}
    }}/></label>
    {!text&&recent.length>0&&<div className="buttons"><span className="muted">Recent searches</span>{recent.map(query=><button key={query} className="chip" onClick={()=>setText(query)}>{query}</button>)}</div>}
    <Keyboard text={text} change={setText}/>
    <div className="search-suggestions"><h3>{filter?'Matches':'Suggestions'}</h3>
      {found.length?found.map(game=><button key={game.id} className="button search-suggestion" onClick={()=>accept(game)}><strong>{game.name}</strong><span className="muted">{gamePlatform(game)}</span></button>):
        <p className="muted">No games match your search.</p>}</div>
  </Dialog>;
}
export function FieldKeyboard({field,close}:{field:HTMLInputElement|HTMLTextAreaElement;close:()=>void}){
  const [text,setText]=useState(field.value);
  return <Dialog title="On-screen keyboard" close={close} className="controller-dialog">
    <label className="field">Text<input type={field instanceof HTMLInputElement&&field.type==='password'?'password':'text'} data-no-pad-edit value={text} onChange={e=>setText(e.target.value)}/></label>
    <Keyboard text={text} change={setText}/>
    <div className="dialog-actions"><button className="button" onClick={close}>Cancel</button><button className="button primary" onClick={()=>{
      const prototype=field instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype,'value')?.set?.call(field,text);
      field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));
      close();requestAnimationFrame(()=>field.focus());
    }}>Apply</button></div>
  </Dialog>;
}
