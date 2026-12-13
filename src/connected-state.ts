import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { call, type Snapshot } from './model';

type Status = {configured:boolean; displayName:string|null; providers:string[]};
export type Fields = {
  displayName?:string; bio?:string; avatar?:string; banner?:string; favorites?:string;
  platforms?:string; stats?:string; mostPlayed?:string; visibility?:string; requestPolicy?:string;
  sharePresence?:boolean; shareGame?:boolean; shareActivity?:boolean; notifications?:boolean; activityNotifications?:boolean;
};
type Profile = {username:string; fields:Fields};
export type Preview = {username:string; displayName:string; createdAt:string; fields:Fields; friendsCount:number; badges:string[]; game?:string; creations:{id:string;name:string;kind:string}[]};
export type Friend = {username:string; displayName:string; accepted:boolean; outgoing:boolean; status:string; game?:string};
type Notice = {id:number;kind:string;message:string;created_at:string;read:boolean};
type Activity = {username:string;kind:string;title:string;created_at:string};
type Community = {
  profile:Profile|null; preview:Preview|null; relationships:Friend[]; blocked:string[];
  notices:Notice[]; activity:Activity[]; workshopFavorites:string[];
};
export const api = <T,>(action:string,input:Record<string,unknown>={})=>call<T>('connected',{action,input});
export const statusLabel:Record<string,string>={online:'Online',away:'Away',dnd:'Do Not Disturb',invisible:'Invisible',offline:'Offline',playing:'Playing'};
export const errorText=(err:unknown)=>err instanceof Error?err.message:String(err);
function subscribeToChanges(listener:()=>void){
  const subscription=listen('decky-connected-changed',listener);
  return ()=>{void subscription.then(off=>off()).catch(()=>{});};
}
const emptyStatus:Status={configured:false,displayName:null,providers:[]};
let noticeSerial=0;

export function useCommunity(library:Snapshot|null) {
  const [status,setStatus]=useState<Status>();
  const [community,setCommunity]=useState<Community>();
  const [online,setOnline]=useState(false);
  const [mode,updateMode]=useState(()=>{const value=localStorage.getItem('decky-online-status');return value&&value in statusLabel&&value!=='playing'?value:'online';});
  const setMode=(value:string)=>{updateMode(value);localStorage.setItem('decky-online-status',value);};
  const presenceQueue=useRef(Promise.resolve<unknown>(null));
  const [local,setLocal]=useState<Notice[]>([]);
  const generation=useRef(0);
  const pending=useRef<Promise<void>|null>(null);
  const refresh=useCallback(()=>{
    if(pending.current)return pending.current;
    const current=generation.current;
    const request=(async()=>{
      try {
        const nextStatus=await api<Status>('status');
        if(current!==generation.current)return;
        setStatus(nextStatus);
        if(!nextStatus.displayName){setCommunity(undefined);setOnline(false);return;}
        const next=await api<Community>('snapshot');
        if(current===generation.current){setCommunity(next);setOnline(true);}
      } catch {
        if(current===generation.current){setOnline(false);setCommunity(undefined);}
      }
    })();
    pending.current=request;
    void request.finally(()=>{if(pending.current===request)pending.current=null;});
    return request;
  },[]);
  useEffect(()=>{
    void refresh();
    const login=listen('decky-account-changed',()=>void refresh());
    const signal=listen('decky-connected-changed',()=>void refresh());
    const reconnect=()=>void refresh();
    window.addEventListener('online',reconnect);
    return ()=>{void login.then(off=>off());void signal.then(off=>off());window.removeEventListener('online',reconnect);};
  },[refresh]);
  useEffect(()=>{
    if(!status?.displayName)return;
    const timer=setInterval(()=>void refresh(),45000);
    return ()=>clearInterval(timer);
  },[status?.displayName,refresh]);
  const fields=community?.profile?.fields;
  const share=fields?.sharePresence===true;
  const current=share&&fields?.shareGame&&mode==='online'
    ?library?.games.find(game=>library.running.includes(game.id)&&!game.private&&!game.hidden)?.name:undefined;
  const profile=community?.profile?.username;
  useEffect(()=>{
    if(!online||!profile)return;
    let live=true;
    const heartbeat=()=>{presenceQueue.current=presenceQueue.current.then(()=>live?api('presence',{status:share?(current?'playing':mode):'offline',game:current}):null).catch(()=>null);};
    heartbeat();
    if(!share||mode==='invisible'||mode==='offline')return ()=>{live=false;};
    const timer=setInterval(heartbeat,40000);
    return ()=>{live=false;clearInterval(timer);};
  },[online,profile,share,current,mode]);
  const execute=useCallback(async <T,>(action:string,input:Record<string,unknown>={},reload=true)=>{
    const result=await api<T>(action,input);
    if(['logout','delete','oauth'].includes(action)){
      generation.current++;
      setCommunity(undefined);setOnline(false);
      setStatus(previous=>action==='logout'||action==='delete'?{...(previous??emptyStatus),displayName:null}:result as Status);
      await pending.current;
      await refresh();
    }else if(reload){await refresh();}
    return result;
  },[refresh]);
  const addLocal=useCallback((kind:string,message:string)=>{
    const id=--noticeSerial;
    const created_at=new Date().toISOString();
    setLocal(rows=>rows[0]?.message===message?rows:[{id,kind,message,created_at,read:false},...rows].slice(0,40));
  },[]);
  return {status,community,online,mode,setMode,execute,refresh,addLocal,local,setLocal,subscribeToChanges};
}
export type Connected=ReturnType<typeof useCommunity>;
export const CommunityContext=createContext<Connected|null>(null);
export const useConnected=()=>useContext(CommunityContext);

export function useActions(){
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  function run(action:()=>Promise<unknown>,success=''){
    setBusy(true);setMessage('');
    void action().then(()=>setMessage(success),err=>setMessage(errorText(err))).finally(()=>setBusy(false));
  }
  return {run,busy,message};
}
