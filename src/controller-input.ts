import { useEffect, useRef, useSyncExternalStore } from 'react';
import { call, type ControllerSettings } from './model';

export type PadFamily='xbox'|'playstation'|'switch';
export type PadInfo={id:string;name:string;family:PadFamily;connection:string;provider:string;battery:string|null;vibration:boolean};
export type Pad=PadInfo&{buttons:number;left:[number,number];right:[number,number];triggers:[number,number]};
export type PadAction='select'|'back'|'actions'|'search'|'previous'|'next'|'quick';
export const padActions:PadAction[]=['select','back','actions','search','previous','next','quick'];
export const defaultBindings=[0,1,2,3,4,5,9];
const buttonLabels:Record<PadFamily,string[][]>={
  xbox:[['A','B','X','Y','LB','RB','LT','RT','View','Menu','LS','RS','↑','↓','←','→']],
  playstation:[['×','○','□','△','L1','R1','L2','R2','Share','Options','L3','R3','↑','↓','←','→']],
  switch:[['B','A','Y','X','L','R','ZL','ZR','−','+','LS','RS','↑','↓','←','→']],
};
export const buttonLabel=(family:PadFamily,button:number)=>buttonLabels[family][0][button]??String(button+1);
export const deviceFamily=(name:string):PadFamily=>/054c|dualshock|dualsense|playstation|wireless controller/i.test(name)?'playstation':/057e|nintendo|switch pro/i.test(name)?'switch':'xbox';
export function activePad<T extends PadInfo>(pads:T[],preferred?:string){return pads.find(p=>p.id===preferred)??pads[0];}
export function buttonHints(settings:ControllerSettings,pads:PadInfo[]){
  const pad=activePad(pads,settings.preferred);
  const family=settings.symbols==='auto'?(pad?.family??'xbox'):settings.symbols;
  const buttons=(pad&&settings.profiles[pad.id])??settings.bindings;
  return Object.fromEntries(padActions.map((action,index)=>[action,buttonLabel(family,buttons[index])])) as Record<PadAction,string>;
}

let reports:Pad[]=[];
let summaries:PadInfo[]=[];
let mode:'controller'|'mouse'|'keyboard'='keyboard';
const reportListeners=new Set<()=>void>();
const deviceListeners=new Set<()=>void>();
const modeListeners=new Set<()=>void>();
const subscribe=(set:Set<()=>void>)=>(fn:()=>void)=>{set.add(fn);return ()=>{set.delete(fn);};};
const watchReports=subscribe(reportListeners),watchDevices=subscribe(deviceListeners),watchMode=subscribe(modeListeners);
export const usePads=()=>useSyncExternalStore(watchReports,()=>reports);
export const usePadInfo=()=>useSyncExternalStore(watchDevices,()=>summaries);
export const useInputMode=()=>useSyncExternalStore(watchMode,()=>mode);

function inputMode(next:typeof mode){
  if(mode===next)return;
  mode=next;document.documentElement.dataset.input=mode;
  modeListeners.forEach(notify=>notify());
}

function browserPads():Pad[] {
  try{
    return Array.from(navigator.getGamepads?.()??[]).filter((p):p is Gamepad=>!!p?.connected&&p.mapping==='standard')
      .map(p=>{
        let hash=0;
        for(const char of p.id) hash=Math.imul(31,hash)+char.charCodeAt(0)|0;
        return {
          id:`web:${hash>>>0}:${p.index}`,name:p.id||`Compatible gamepad ${p.index+1}`,family:deviceFamily(p.id),
          connection:'Unreported',provider:'Windows WebView gamepad',battery:null,vibration:!!p.vibrationActuator,
          buttons:p.buttons.slice(0,16).reduce((mask,button,index)=>mask|(button.pressed?1<<index:0),0),
          left:[p.axes[0]??0,-(p.axes[1]??0)],right:[p.axes[2]??0,-(p.axes[3]??0)],
          triggers:[p.buttons[6]?.value??0,p.buttons[7]?.value??0],
        };
      });
  }catch{return [];}
}
export async function vibrate(pad:PadInfo,test=false) {
  if(!pad.vibration || !document.hasFocus()) return;
  if(pad.id.startsWith('web:')) {
    const index=Number(pad.id.split(':').at(-1));
    const motor=navigator.getGamepads?.()?.[index]?.vibrationActuator;
    if(!motor) throw Error('Vibration unavailable on this controller.');
    const result=await motor.playEffect('dual-rumble',{duration:test?220:55,strongMagnitude:test?.5:.22,weakMagnitude:test?.35:.12});
    if(test&&result!=='complete') throw Error('The controller did not finish the vibration test.');
    return;
  }
  await call('vibrate_pad',{id:pad.id,test});
}

type Direction='up'|'down'|'left'|'right';
export function directionFor(pad:Pad,deadzone:number):Direction|null {
  for(const [index,name] of [[12,'up'],[13,'down'],[14,'left'],[15,'right']] as const) {
    if(pad.buttons&(1<<index))return name;
  }
  const [x,y]=pad.left;
  if(Math.hypot(x,y)<deadzone/100)return null;
  return Math.abs(x)>Math.abs(y)?x>0?'right':'left':y>0?'up':'down';
}
function scope(){
  return Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1)
    ?? document.querySelector<HTMLElement>('[data-decky-input-scope]')??document.body;
}
function scrollPicture(top?:number){
  const current=scope();
  const viewport=current instanceof HTMLDialogElement?current:current.querySelector<HTMLElement>('.bp-content');
  if(!viewport)return;
  const motion=top===undefined&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&document.documentElement.dataset.motion!=='off';
  viewport.scrollBy({top:top??viewport.clientHeight*.65,behavior:motion?'smooth':'instant'});
}
function targets(){
  return Array.from(scope().querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]):not([type=hidden]),textarea:not([disabled]),select:not([disabled]),summary,[tabindex="0"]'))
    .filter(element=>!element.closest('[inert], [hidden]')&&element.getClientRects().length>0&&element.tabIndex>=0&&getComputedStyle(element).visibility==='visible');
}
function focusAt(target:HTMLElement|null|undefined,smooth=true){
  if(!target)return;
  target.focus({preventScroll:true});
  const motion=smooth&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&document.documentElement.dataset.motion!=='off';
  target.scrollIntoView({block:'nearest',inline:'nearest',behavior:motion?'smooth':'instant'});
}
export function focusControllerStart(){
  const items=targets();
  focusAt(items.find(item=>item.hasAttribute('data-pad-initial'))??items[0],false);
}
function changeControl(element:HTMLSelectElement|HTMLInputElement,direction:Direction) {
  const amount=direction==='left'?-1:1;
  if(element instanceof HTMLSelectElement) {
    const options=Array.from(element.options).filter(option=>!option.disabled);
    const index=options.findIndex(option=>option.value===element.value);
    const next=options[Math.min(options.length-1,Math.max(0,index+amount))];
    if(next&&next.value!==element.value) {
      element.value=next.value;element.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }else{
    const step=Number(element.step)||1;
    const value=Math.min(Number(element.max||100),Math.max(Number(element.min||0),Number(element.value)+amount*step));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set?.call(element,String(value));
    element.dispatchEvent(new Event('input',{bubbles:true}));
    element.dispatchEvent(new Event('change',{bubbles:true}));
    element.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:direction==='left'?'ArrowLeft':'ArrowRight'}));
  }
}

function navigate(direction:Direction) {
  const items=targets();
  const current=items.find(element=>element===document.activeElement);
  if(!current){focusControllerStart();return;}
  if((direction==='left'||direction==='right')&&(current instanceof HTMLSelectElement||
    current instanceof HTMLInputElement&&current.type==='range')) {
    changeControl(current,direction);return;
  }
  const rect=current.getBoundingClientRect();
  const x=(rect.left+rect.right)/2,y=(rect.top+rect.bottom)/2;
  const horizontal=direction==='left'||direction==='right';
  const sign=direction==='left'||direction==='up'?-1:1;
  let next:HTMLElement|undefined;
  let best=Infinity;
  for(const element of items) {
    if(element===current) continue;
    const candidate=element.getBoundingClientRect();
    const dx=(candidate.left+candidate.right)/2-x,dy=(candidate.top+candidate.bottom)/2-y;
    const advance=(horizontal?dx:dy)*sign;
    const cross=Math.abs(horizontal?dy:dx);
    if(advance<6)continue;
    const score=advance+cross*3.5+Math.max(0,cross-advance)*2;
    if(score<best){best=score;next=element;}
  }
  focusAt(next);
}

type Routes={action:(action:PadAction)=>void;edit:(field:HTMLInputElement|HTMLTextAreaElement)=>void;connected:()=>void};
function select(routes:Routes){
  const element=targets().find(candidate=>candidate===document.activeElement);
  if(!element){focusControllerStart();return;}
  if(element instanceof HTMLSelectElement){changeControl(element,'right');return;}
  if(element.hasAttribute('data-no-pad-edit')){focusControllerStart();return;}
  if(element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement&&['text','search','url','email','number','date','password','tel'].includes(element.type)) {
    routes.edit(element);
    return;
  }
  element.click();
}

export function useControllerRuntime(settings:ControllerSettings|undefined,ready:boolean,big:boolean,routes:Routes){
  const latest=useRef({settings,ready,big,routes});
  latest.current={settings,ready,big,routes};
  useEffect(()=>{if(!big&&mode==='controller')inputMode('keyboard');},[big]);
  useEffect(()=>{
    let live=true;
    let timer=0,lastBattery=-Infinity;
    let connected=false,lastPad='',previous=0,held:Direction|null=null,repeat=0;
    let lastPointer:[number,number]|undefined;
    const pointer=(event:PointerEvent)=>{
      const next:[number,number]=[event.clientX,event.clientY];
      if(event.type==='pointerdown'||lastPointer&&Math.hypot(next[0]-lastPointer[0],next[1]-lastPointer[1])>7)inputMode('mouse');
      if(event.type==='pointerdown'||!lastPointer||Math.hypot(next[0]-lastPointer[0],next[1]-lastPointer[1])>7)lastPointer=next;
    };
    const keyboard=()=>inputMode('keyboard');
    window.addEventListener('pointerdown',pointer);window.addEventListener('pointermove',pointer);
    window.addEventListener('keydown',keyboard);
    async function poll() {
      const now=performance.now();
      if(!document.hidden&&document.hasFocus()&&latest.current.ready){
        const battery=now-lastBattery>=4500;
        const native=await call<Pad[]>('decky_gamepads',{battery}).catch(()=>[] as Pad[]);
        if(!live)return;
        if(battery)lastBattery=now;
        const web=browserPads();
        const nativeFamilies=new Map<PadFamily,number>();
        for(const pad of native)nativeFamilies.set(pad.family,(nativeFamilies.get(pad.family)??0)+1);
        const extra=web.filter(pad=>{
          const count=nativeFamilies.get(pad.family)??0;
          if(count>0){nativeFamilies.set(pad.family,count-1);return false;}
          return true;
        });
        const incoming=[...native,...extra].map(p=>{
          const old=reports.find(raw=>raw.id===p.id);
          return {...p,battery:battery?p.battery:(old?.battery??p.battery),
            connection:!battery&&p.connection==='Unreported'?(old?.connection??p.connection):p.connection};
        });
        const choices=incoming.map(({id,name,family,provider,connection,battery,vibration})=>({id,name,family,provider,connection,battery,vibration}));
        reports=incoming;reportListeners.forEach(notify=>notify());
        if(JSON.stringify(choices)!==JSON.stringify(summaries)){summaries=choices;deviceListeners.forEach(notify=>notify());}
        const prefs=latest.current.settings;
        if(incoming.length>0&&!connected)latest.current.routes.connected();
        connected=incoming.length>0;
        const pad=activePad(incoming,prefs?.preferred);
        if(pad?.id!==lastPad){lastPad=pad?.id??'';previous=pad?.buttons??0;held=null;repeat=0;}
        const pressed=(pad?.buttons??0)&~previous;
        previous=pad?.buttons??0;
        if(pad&&prefs?.enabled&&latest.current.big){
          if(document.querySelector('[data-controller-capture="on"]')){
            if((pad.buttons&((1<<8)|(1<<9)))===((1<<8)|(1<<9)))window.dispatchEvent(new Event('decky-end-capture'));
            timer=window.setTimeout(poll,55);
            return;
          }
          const dir=directionFor(pad,prefs.deadzone);
          if(dir && (dir!==held||now>=repeat)){
            inputMode('controller');navigate(dir);
            repeat=now+(dir!==held?300:245-prefs.sensitivity*1.68);
          }
          held=dir;
          const bindings=prefs.profiles[pad.id]??prefs.bindings;
          const vertical=-pad.right[1];
          if(!bindings.includes(11)&&(pressed&(1<<11))){
            inputMode('controller');scrollPicture();
          }else if(Math.abs(vertical)>prefs.deadzone/100){
            inputMode('controller');scrollPicture(vertical*45);
          }
          if(pressed){
            const index=bindings.findIndex(button=>Boolean(pressed&(1<<button)));
            if(index>=0){
              inputMode('controller');
              const action=padActions[index];
              if(action==='select'){select(latest.current.routes);if(prefs.vibration)void vibrate(pad).catch(()=>{});}
              else if(action==='back'&&scope() instanceof HTMLDialogElement)scope().dispatchEvent(new Event('cancel',{cancelable:true}));
              else latest.current.routes.action(action);
            }
          }
        }else held=null;
      }else {held=null;lastPad='';}
      if(live)timer=window.setTimeout(poll,document.hidden||!document.hasFocus()?750:reports.length?55:420);
    }
    void poll();
    return ()=>{live=false;clearTimeout(timer);window.removeEventListener('pointerdown',pointer);window.removeEventListener('pointermove',pointer);window.removeEventListener('keydown',keyboard);};
  },[]);
}

