import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { errorText, type Connected, type Friend } from './connected-state';

type Message = {id:string; body:string; sentAt:string; mine:boolean};
type Thread = {peer:string; messages:Message[]; before?:string|null};

function mergeMessages(previous:Message[], incoming:Message[]){
  const unique=new Map(previous.map(message=>[message.id,message]));
  incoming.forEach(message=>unique.set(message.id,message));
  return [...unique.values()].sort((a,b)=>a.id.length-b.id.length||a.id.localeCompare(b.id));
}

export function FriendMessages({friend,connected,back}:{friend:Friend;connected:Connected;back:()=>void}){
  const [messages,setMessages]=useState<Message[]>([]);
  const [before,setBefore]=useState<string>();
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState(false);
  const [sending,setSending]=useState(false);
  const [body,setBody]=useState('');
  const [loadError,setLoadError]=useState('');
  const [sendError,setSendError]=useState('');
  const peer=useRef<string>(undefined);
  const after=useRef<string>(undefined);
  const inFlight=useRef(false);
  const sendInFlight=useRef(false);
  const delivery=useRef<{clientId:string;body:string}>(undefined);
  const live=useRef(false);
  const scroll=useRef<HTMLDivElement>(null);
  const backButton=useRef<HTMLButtonElement>(null);
  const scrollToEnd=useRef(false);
  const prependHeight=useRef<number>(undefined);
  const {execute}=connected;

  const refresh=useCallback(async (older?:string)=>{
    if(inFlight.current)return;
    inFlight.current=true;
    const cursor=after.current;
    const olderPage=older!==undefined;
    if(olderPage||!peer.current)setLoading(true);
    try {
      const address=peer.current?{peer:peer.current}:{username:friend.username};
      const pagination=olderPage?{before:older}:cursor?{after:cursor}:{};
      const result=await execute<Thread>('messages',{...address,...pagination},false);
      if(!live.current)return;
      peer.current=result.peer;
      if(!olderPage){
        after.current=result.messages.at(-1)?.id??cursor;
        const area=scroll.current;
        scrollToEnd.current=!area||area.scrollHeight-area.clientHeight-area.scrollTop<72;
      }else if(scroll.current){prependHeight.current=scroll.current.scrollHeight;}
      if(olderPage||!cursor)setBefore(result.before??undefined);
      if(result.messages.length>0)setMessages(current=>mergeMessages(current,result.messages));
      setReady(true);
      setLoadError('');
    }catch(err){
      if(!live.current)return;
      const message=errorText(err);
      if(message==='This conversation is no longer available.'){
        peer.current=undefined;
        after.current=undefined;
        setReady(false);
        setMessages([]);
        setBefore(undefined);
      }
      setLoadError(message);
    }finally{
      inFlight.current=false;
      if(live.current)setLoading(false);
    }
  },[execute,friend.username]);

  useEffect(()=>{
    live.current=true;
    backButton.current?.focus();
    void refresh();
    // Native Realtime signals normally trigger a refresh sooner than this fallback.
    const unsubscribe=connected.subscribeToChanges(()=>void refresh());
    const timer=setInterval(()=>void refresh(),15000);
    return ()=>{live.current=false;clearInterval(timer);unsubscribe();};
  },[refresh,connected.subscribeToChanges]);

  useLayoutEffect(()=>{
    const area=scroll.current;
    if(!area)return;
    if(prependHeight.current!==undefined){
      area.scrollTop+=area.scrollHeight-prependHeight.current;
      prependHeight.current=undefined;
    }else if(scrollToEnd.current){area.scrollTop=area.scrollHeight;}
    scrollToEnd.current=false;
  },[messages]);

  async function send(event:FormEvent){
    event.preventDefault();
    const recipient=peer.current;
    const outgoing=body.trim();
    if(!recipient||!outgoing||sendInFlight.current)return;
    sendInFlight.current=true;
    setSending(true);
    setSendError('');
    if(delivery.current?.body!==outgoing)delivery.current={clientId:crypto.randomUUID(),body:outgoing};
    try{
      const result=await execute<Message>('sendMessage',{peer:recipient,...delivery.current},false);
      if(!live.current)return;
      scrollToEnd.current=true;
      setMessages(current=>mergeMessages(current,[result]));
      delivery.current=undefined;
      setBody('');
      void refresh();
    }catch(err){
      if(live.current){
        setSendError(errorText(err));
        void refresh();
      }
    }finally{
      sendInFlight.current=false;
      if(live.current)setSending(false);
    }
  }

  return <section className="connected-panel message-thread" aria-label={'Messages with '+friend.username}>
    <header className="connected-person">
      <div><h2>Messages</h2><small>@{friend.username}</small></div>
      <button ref={backButton} className="button small" onClick={back}><ArrowLeft size={16}/> Back to friends</button>
    </header>
    {before&&<button className="button small" disabled={loading} onClick={()=>void refresh(before)}>Load earlier messages</button>}
    <div className="message-history" role="log" aria-label="Conversation" ref={scroll} tabIndex={0} data-no-pad-edit>
      {messages.map(message=><div className="message-bubble" data-mine={message.mine} key={message.id}>
        <p dir="auto">{message.body}</p>
        <small>{message.mine?'You':friend.username} · <time dateTime={message.sentAt}>{new Date(message.sentAt).toLocaleString()}</time></small>
      </div>)}
      {ready&&!messages.length&&<p className="muted">No messages yet.</p>}
      {loading&&!ready&&!loadError&&<p role="status" className="muted">Loading conversation…</p>}
    </div>
    {loadError&&<div className="connected-actions"><p role="status">{loadError}</p><button className="button small" disabled={loading} onClick={()=>void refresh()}>Retry</button></div>}
    {ready&&<form className="message-compose" onSubmit={send}>
      <label>Message<textarea rows={2} maxLength={2000} required value={body} disabled={sending} onChange={e=>setBody(e.target.value)}/></label>
      <button className="button primary" disabled={sending||!body.trim()}><Send size={16} aria-hidden="true"/> {sending?'Sending…':'Send'}</button>
    </form>}
    {sendError&&<p role="status">{sendError}</p>}
  </section>;
}
