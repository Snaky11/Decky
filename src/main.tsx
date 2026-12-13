import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Activity, BarChart3, Bell, BookOpen, ChevronLeft, ChevronRight, Gamepad2, House, Maximize, MessageCircle, Minus, RefreshCw, Settings as SettingsIcon, Square, Users, Wrench, X } from 'lucide-react';
import { Art, ArtworkRevision, WorkshopArtwork, clearImages, invalidateImage } from './art';
import { Mark, Splash, Wordmark } from './brand';
import { call, canLaunch, gamePlatform, type Game, type NoticeKind, type Page, type Settings, type Snapshot } from './model';
import { Details, Library } from './pages';
import { Dashboard } from './dashboard';
import { Statistics } from './statistics';
import { Performance } from './performance';
import { UpdateControls, version, type Release } from './release';
import { SettingsPage } from './settings';
import { Dialog } from './widgets';
import { BigPicture, picturePages, type PicturePage } from './big-picture';
import { focusControllerStart,useControllerRuntime,type PadAction } from './controller-input';
import { DeckySearch, FieldKeyboard } from './controller-search';
import { LaunchStatus, QuickMenu, ShuffleDeck } from './console-dialogs';
import { EmulationPanel, RetroGameOptions, RetroScreen } from './retro';
import { Workshop, emptyEffects, studioVariables, checkWorkshopUpdates, type WorkshopEffects } from './workshop';
import { CommunityContext, useCommunity } from './connected-state';
import { CommunityPage } from './connected';
import './styles.css';
import './experience.css';
import './controller.css';
import './retro.css';
import './workshop.css';

const items = [
  ['Home', House], ['Library', BookOpen], ['Statistics', BarChart3], ['Performance', Activity],
  ['Workshop', Wrench], ['Friends', Users], ['Settings', SettingsIcon], ['Updates',RefreshCw],
] as const;

type Confirmation = {title: string; description: string; action: string; run: () => void};
const errorText = (err: unknown) => err instanceof Error ? err.message : String(err);
const desktop = getCurrentWindow();
type StartupMode = 'waiting' | 'animated' | 'still' | 'ready';

function startupMode(settings: Settings): StartupMode {
  if (!settings.splash) return 'ready';
  return !settings.splashAlwaysAnimate && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'still' : 'animated';
}

function App() {
  const [data, setData] = useState<Snapshot | null>(null);
  const connected=useCommunity(data);
  const addNotice=connected.addLocal;
  const dnd=useRef(false);
  dnd.current=connected.mode==='dnd';
  const [notificationCenter,setNotificationCenter]=useState(false);
  const [profileOpen,setProfileOpen]=useState(false);
  const profileTrigger=useRef<HTMLButtonElement>(null);
  const [themeStudio,setThemeStudio]=useState(false);
  const [failure, setFailure] = useState('');
  const [page, setPage] = useState<Page>('Home');
  const [selected, setSelected] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [collapsed, setCollapsed] = useState(localStorage.getItem('decky-sidebar') === 'compact');
  const [view, setView] = useState<'grid' | 'list'>(localStorage.getItem('decky-library-view') === 'list' ? 'list' : 'grid');
  const [start, setStart] = useState<StartupMode>('waiting');
  const [toasts, setToasts] = useState<{id:number;text:string; error:boolean}[]>([]);
  const [background,setBackground]=useState<string|null>(null);
  const [backgroundRev,setBackgroundRev]=useState(0);
  const [workshop,setWorkshop]=useState<WorkshopEffects>(emptyEffects);
  const [wallpaper,setWallpaper]=useState<string|null>(null);
  const [availableUpdate,setAvailableUpdate]=useState<Release|null>(null);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [big,setBig]=useState(false);
  const [picture,setPicture]=useState<PicturePage>('Home');
  const [individual,setIndividual]=useState<string>();
  const [menu,setMenu]=useState<'quick'|'search'|'shuffle'>();
  const [actionId,setActionGame]=useState<string>();
  const [retroSection,setRetroSection]=useState(false);
  const [manager,setManager]=useState(false);
  const [shuffleScope,setShuffleScope]=useState('all');
  const [field,setField]=useState<HTMLInputElement|HTMLTextAreaElement>();
  const [handoff,setHandoff]=useState<{game:Game;failure?:string}>();
  const screenSwitch=useRef(false);
  const priorFullscreen=useRef(false);
  const autoStarted=useRef(false);
  const launchTimer=useRef(0);
  const [dashboard, setDashboard] = useState(false);
  const [artVersion, setArtVersion] = useState(0);
  const scroller = useRef<HTMLElement>(null);
  const noticeId=useRef(0);
  const muted=useRef<NoticeKind[]>([]);
  const requests = useRef(0);
  const settingsQueue = useRef(Promise.resolve(true));

  const refresh = useCallback(async () => {
    const version = ++requests.current;
    const next = await call<Snapshot>('snapshot');
    if (version === requests.current) { muted.current=next.settings.mutedNotifications; setData(next); setFailure(''); }
    return next;
  }, []);

  const notify = useCallback((text: string, error = false, kind: NoticeKind = error ? 'errors' : 'general') => {
    if (muted.current.includes(kind)) return;
    addNotice(kind,text);
    if(dnd.current&&!error)return;
    const id=++noticeId.current;
    setToasts(existing=>[...existing.slice(-2),{text,error,id}]);
    setTimeout(()=>setToasts(existing=>existing.filter(toast=>toast.id!==id)),error?8000:4600);
  }, [addNotice]);

  useEffect(() => {
    let live = true;
    const subscription = listen('library-changed', () => { void refresh().catch(err => { if (live) notify(errorText(err), true); }); });
    const scanEvents=listen<{count:number;error?:string}>('startup-scan',event=>{
      if(!live)return;
      if(event.payload.error)notify(event.payload.error,true);
      else if(event.payload.count>0)notify(`Detected ${event.payload.count} new games.`,false,'games');
    });
    const saveEvents=listen<{message:string;error:boolean}>('retro-save-notice',({payload})=>{
      if(live)notify(payload.message,payload.error,payload.error?'errors':'backup');
    });
    const readWorkshop=()=>void call<WorkshopEffects>('workshop_effects').then(fx=>{if(live)setWorkshop(fx);}).catch(error=>{if(live)notify(errorText(error),true);});
    readWorkshop();
    const workshopEvents=listen('workshop-changed',()=>{
      if(!live)return;
      clearImages();setArtVersion(v=>v+1);readWorkshop();void refresh().catch(error=>notify(errorText(error),true));
    });
    const updateTimer=setTimeout(()=>{
      void call<Settings>('startup_settings').then(async settings=>{
        void checkWorkshopUpdates(settings.workshopAutoUpdates).then(items=>{
          if(live&&items.length)notify(settings.workshopAutoUpdates?`Updated ${items.length} Workshop creations.`:`${items.length} Workshop content updates available.`,false,'updates');
        }).catch(()=>{});
        if(!settings.updates.autoCheck)return null;
        const status=await call<{configured:boolean}>('update_status');
        return status.configured?call<Release|null>('check_updates'):null;
      }).then(release=>{if(live&&release){setAvailableUpdate(release);notify(`Decky ${release.version} is available in Updates.`,false,'updates');}}).catch(()=>{});
    },10000);
    void call<Settings>('startup_settings').then(settings => {
      if (live) setStart(startupMode(settings));
    }).catch(() => { if (live) setStart('ready'); });
    void refresh().catch(err => { if (live) setFailure(errorText(err)); });
    return () => { live = false;clearTimeout(updateTimer);for(const sub of [subscription,scanEvents,saveEvents,workshopEvents])void sub.then(stop=>stop()).catch(()=>{}); };
  }, [refresh, notify]);

  const theme = data?.settings.theme ?? 'dark';
  const appearance = data?.settings.appearance;
  const workshopStyle=big?workshop.bigTheme??workshop.theme:workshop.theme;
  const wallpaperId=big?workshop.bigWallpaper??workshop.wallpaper:workshop.wallpaper;
  const appliedArt=useMemo(()=>new Set(workshop.art.map(([game,kind])=>`${game}:${kind}`)),[workshop.art]);
  useEffect(()=>{
    let live=true;
    setWallpaper(null);
    if(wallpaperId)void call<string|null>('workshop_wallpaper',{id:wallpaperId}).then(src=>{if(live)setWallpaper(src);}).catch(e=>notify(errorText(e),true));
    return()=>{live=false;};
  },[wallpaperId,artVersion,notify]);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => {
      const palette=appearance?.palette??'original';
      document.documentElement.dataset.palette=palette;
      document.documentElement.dataset.theme=palette==='frost'?'light':palette!=='original'?'dark':theme==='system'?(media.matches?'dark':'light'):theme;
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [theme,appearance?.palette]);

  useEffect(()=>{
    if(!appearance?.backgroundEnabled){setBackground(null);return;}
    let live=true;
    void call<string|null>('app_background').then(image=>{if(live)setBackground(image);}).catch(error=>{if(live)notify(errorText(error),true);});
    return ()=>{live=false;};
  },[appearance?.backgroundEnabled,backgroundRev,notify]);

  useEffect(() => {
    if (!data) return;
    const {accent, scale, animations} = data.settings;
    const root = document.documentElement;
    root.style.setProperty('--accent', accent);
    const [r,g,b] = [1,3,5].map(i => parseInt(accent.slice(i,i+2),16)/255)
      .map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    root.style.setProperty('--accent-ink', r*0.2126+g*0.7152+b*0.0722 > 0.179 ? '#101010' : '#ffffff');
    root.style.fontSize = `${scale}%`;
    root.dataset.motion = animations ? 'on' : 'off';
    root.style.setProperty('--decky-sidebar-width',`${data.settings.appearance.sidebarWidth}px`);
    root.style.setProperty('--decky-cover-width',`${data.settings.appearance.coverSize}px`);
    root.style.setProperty('--decky-radius',`${data.settings.appearance.radius}px`);
    root.style.setProperty('--decky-motion-factor',String(100/data.settings.appearance.speed));
    root.dataset.density=data.settings.appearance.compact?'compact':'normal';
  }, [data?.settings]);

  function navigate(next: Page, customize = false) {
    setSelected(null); setDashboard(customize); setPage(next);setRetroSection(false);
    scroller.current?.scrollTo({top:0});
  }
  function open(game: Game) { setSelected(game.id); scroller.current?.scrollTo({top:0}); }
  const perform = useCallback(async (job: () => Promise<unknown>, success?: string) => {
    try { await job(); await refresh(); if (success) notify(success); return true; }
    catch (err) { notify(errorText(err), true); return false; }
  }, [refresh, notify]);

  function save(patch: Partial<Settings>) {
    const next = settingsQueue.current.then(() => perform(async () => {
      const latest = await call<Settings>('startup_settings');
      await call('save_settings', {settings:{...latest,...patch}});
    }));
    settingsQueue.current = next;
    return next;
  }

  async function scan() {
    if (scanning) return;
    setScanning(true);
    try {
      const count = await call<number>('scan');
      await refresh();
      clearImages();
      setArtVersion(v => v+1);
      notify('Library scan complete.',false,'scan');
      if(count)notify(`Added ${count} ${count === 1 ? 'game' : 'games'}.`,false,'games');
    } catch (err) { notify(errorText(err), true); }
    finally { setScanning(false); }
  }

  async function importGame() {
    try {
      const id = await call<string | null>('import_game');
      if (!id) return;
      await refresh();
      setPage('Library'); setSelected(id); scroller.current?.scrollTo({top:0});
    } catch (err) { notify(errorText(err), true); }
  }

  async function toggleFullscreen() {
    if(big){await setPictureMode(false);return;}
    try {
      const next = !await desktop.isFullscreen();
      await desktop.setFullscreen(next);
      setFullscreen(next);
    } catch (err) { notify(errorText(err), true); }
  }

  async function setPictureMode(next:boolean) {
    if(next===big||screenSwitch.current)return;
    screenSwitch.current=true;
    try{
      if(next)priorFullscreen.current=await desktop.isFullscreen();
      const target=next||priorFullscreen.current;
      await desktop.setFullscreen(target);
      setFullscreen(target);setBig(next);setMenu(undefined);setActionGame(undefined);
      if(next){setPicture('Home');setIndividual(undefined);}
      if(document.documentElement.dataset.input==='controller')requestAnimationFrame(()=>focusControllerStart());
    }catch(error){notify(errorText(error),true);}finally{screenSwitch.current=false;}
  }
  function picturePage(next:PicturePage) {setPicture(next);setIndividual(undefined);}
  function openAction(game:Game){setMenu(undefined);setActionGame(game.id);}
  function openShuffle(scope='all'){setShuffleScope(scope);setMenu('shuffle');}
  function returnHome(){setMenu(undefined);setActionGame(undefined);if(big)picturePage('Home');else navigate('Home');}

  useEffect(()=>{
    if(start!=='ready'||!data||autoStarted.current)return;
    autoStarted.current=true;
    if(data.settings.controller.bigStart)void setPictureMode(true);
  },[data!==null,start]);

  useEffect(()=>{
    const stop=listen<{id:string;phase:'running'|'closed'|'unobserved';big:boolean;wasBig:boolean;restored:boolean}>('game-handoff',({payload})=>{
      setHandoff(current=>current?.game.id===payload.id?(payload.phase==='unobserved'?{...current,failure:'Decky did not detect gameplay. Check your launcher or the game executable.'}:undefined):current);
      if(payload.phase==='closed'&&payload.wasBig&&payload.restored)void setPictureMode(payload.big);
    });
    return ()=>{void stop.then(unlisten=>unlisten()).catch(()=>{});};
  },[big]);

  function controllerAction(action:PadAction) {
    if(start!=='ready'||!big)return;
    if(action==='quick'){if(menu==='quick')setMenu(undefined);else if(!document.querySelector('dialog[open]'))setMenu('quick');return;}
    if(document.querySelector('dialog[open]'))return;
    if(action==='search'){setMenu('search');return;}
    if(action==='back'){
      if(picture==='Home')setMenu('quick');else picturePage('Home');
      return;
    }
    if(action==='actions'){
      const id=(document.activeElement as HTMLElement|null)?.closest<HTMLElement>('[data-decky-game]')?.dataset.deckyGame??selected;
      const game=data?.games.find(g=>g.id===id);
      if(game)openAction(game);else{const visible=document.querySelector<HTMLElement>('.bp-card[data-decky-game]');const first=data?.games.find(g=>g.id===visible?.dataset.deckyGame);if(first)openAction(first);}
      return;
    }
    if(action==='previous'||action==='next'){
      const offset=action==='next'?1:-1;
      const pages=picturePages.filter(p=>p!=='Retro'||data?.settings.emulation.visibility!=='library');
      picturePage(pages[(pages.indexOf(picture)+offset+pages.length)%pages.length]);
    }
  }
  useControllerRuntime(data?.settings.controller,start==='ready'&&!!data,big,{
    action:controllerAction,edit:setField,connected:()=>{if(data?.settings.controller.bigConnect&&!big)void setPictureMode(true);},
  });

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'F11') { event.preventDefault(); void toggleFullscreen(); }
      if(event.key==='F10'&&start==='ready'){event.preventDefault();void setPictureMode(!big);}
      if(event.key.toLowerCase()==='k'&&event.ctrlKey&&start==='ready'&&!document.querySelector('dialog[open]')){event.preventDefault();setMenu('search');}
      if(event.key==='Escape'&&big&&!document.querySelector('dialog[open],[data-controller-capture="on"]'))controllerAction('back');
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [big,picture,start]);

  function windowAction(promise: Promise<unknown>) { void promise.catch(err => notify(errorText(err), true)); }
  function discord() { windowAction(call('open_discord')); }

  async function launch(game:Game){
    setMenu(undefined);setActionGame(undefined);
    if(data?.running.includes(game.id)){if(!big)open(game);return;}
    clearTimeout(launchTimer.current);
    setHandoff({game});
    try {
      await call('launch_game',{id:game.id,bigPicture:big});
      launchTimer.current=window.setTimeout(()=>{
        setHandoff(current=>current?.game.id===game.id&&!current.failure?undefined:current);
      },18000);
    }catch(error){setHandoff({game,failure:errorText(error)});}
  }
  const actions = {
    open, importGame, scan, scanning,launch,shuffle:()=>openShuffle(),
    like: (game: Game) => void perform(() => call('favorite', {id:game.id})),
  };

  const createCollection = (name: string) => perform(() => call('collection', {name, remove:false}));
  const removeCollection = (name: string) => setConfirm({
    title:'Delete collection?', description:`Remove “${name}” and its game assignments.`, action:'Delete collection',
    run:() => void perform(() => call('collection', {name, remove:true}), 'Collection deleted.'),
  });

  async function chooseDirectory() {
    try {
      const path = await call<string | null>('choose_directory');
      if (path && data && !data.settings.directories.some(v => v.toLowerCase() === path.toLowerCase())) await save({directories:[...data.settings.directories,path]});
    } catch (err) { notify(errorText(err), true); }
  }
  async function setArt(id: string, kind: 'cover' | 'background') {
    try {
      if (await call<boolean>('choose_art', {id,kind})) {
        invalidateImage(id,kind); await refresh(); setArtVersion(v => v+1); notify('Custom artwork saved.');
      }
    } catch (err) { notify(errorText(err), true); }
  }
  async function chooseBackground() {
    try {if(await call<boolean>('choose_app_background')){await refresh();setBackgroundRev(v=>v+1);}}
    catch(error){notify(errorText(error),true);}
  }
  function dataAction(action: string) {
    const file = async () => {
      try {
        if (await call<boolean>('data_file',{action})) {
          await refresh();
          notify(({export:'Settings exported.', import:'Settings imported.', backup:'Library backup saved.', restore:'Library restored.'} as Record<string,string>)[action],false,action==='backup'?'backup':'general');
        }
      } catch (err) { notify(errorText(err), true); }
    };
    if (action === 'restore') setConfirm({
      title:'Restore library?', description:'Replace the current Decky library, collections and playtime with the selected backup.', action:'Choose backup', run:() => void file(),
    });
    else if (action === 'reset') setConfirm({
      title:'Reset settings?', description:'Return application settings to their defaults.', action:'Reset settings',
      run:() => void perform(() => call('reset_settings'), 'Default settings restored.'),
    });
    else if (action === 'clear') void perform(async () => {
      await call('clear_art'); clearImages(); setArtVersion(v => v+1);
    }, 'Artwork cache cleared.');
    else void file();
  }

  const game = data && [...data.games,...data.hidden].find(g => g.id === selected);
  const actionGame=data?.games.find(g=>g.id===actionId);
  const mainLibrary=data?.settings.emulation.visibility==='retro'&&data?{...data,games:data.games.filter(game=>!game.retro)}:data;
  const batch=(ids:string[],action:'hide'|'show'|'favorite'|'unfavorite')=>perform(()=>call('batch_games',{ids,action}),'Library updated.');
  const showingBackground=wallpaper??background;
  const backdropStyle=showingBackground&&appearance?{backgroundImage:`url("${showingBackground}")`,filter:`blur(${wallpaper?workshopStyle?.blur??appearance.backgroundBlur:appearance.backgroundBlur}px)`,opacity:(wallpaper?workshopStyle?.opacity??appearance.backgroundOpacity:appearance.backgroundOpacity)/100}:undefined;
  useEffect(()=>{
    const context=big?(picture==='Retro'?'retro':picture==='Statistics'?'statistics':picture==='Workshop'?'workshop':'big')
      :page==='Library'?(retroSection?'retro':'library'):page==='Workshop'?(themeStudio?'studio':'workshop')
      :page==='Statistics'?'statistics':'home';
    void call('discord_context',{page:context}).catch(()=>{});
  },[big,picture,page,retroSection,themeStudio]);
  const unread=connected.local.some(item=>!item.read)||connected.community?.notices.some(item=>!item.read);
  const profileButton=<button ref={profileTrigger} className="profile-trigger" type="button"
    aria-label="Open Profile" title="Profile" aria-haspopup="dialog" aria-expanded={profileOpen}
    aria-controls={profileOpen?'decky-profile-panel':undefined} onClick={()=>setProfileOpen(true)}><Users size={17} aria-hidden="true"/></button>;
  const closeProfile=()=>{
    setProfileOpen(false);
    requestAnimationFrame(()=>profileTrigger.current?.focus());
  };
  const renderWorkshop=(options?:{big?:boolean;manage?:boolean})=>data&&<Workshop data={data} notify={notify} save={save} discord={discord} studioActive={setThemeStudio} {...options}/>;
  const renderUpdate=(compact=false)=>data&&<UpdateControls notify={notify} settings={data.settings} save={save} available={availableUpdate} onAvailable={setAvailableUpdate} compact={compact}/>;
  return <CommunityContext.Provider value={connected}><WorkshopArtwork.Provider value={appliedArt}><div className="decky-workspace" data-studio={!!workshopStyle} style={studioVariables(workshopStyle,big)}>
    {!big&&workshopStyle&&<div className="work-base" aria-hidden="true"/>}
    {!big&&backdropStyle&&<div aria-hidden="true" className="app-backdrop" style={backdropStyle}/>}
    {big&&data?<ArtworkRevision value={artVersion}><BigPicture data={data} page={picture} setPage={picturePage}
      exit={()=>void setPictureMode(false)} search={()=>setMenu('search')} quick={()=>setMenu('quick')} shuffle={openShuffle}
      open={openAction} launch={launch} save={save} like={actions.like} individual={data.games.find(g=>g.id===individual)} notify={notify}
      workshop={renderWorkshop({big:true})} updates={renderUpdate(true)} community={<CommunityPage key={picture} initial={picture==='Notifications'?'notifications':'friends'} library={data}/>} profile={profileButton} layout={workshop.layout} backdrop={backdropStyle as CSSProperties|undefined}/></ArtworkRevision>:
    <div className={`shell ${collapsed ? 'compact' : ''} ${fullscreen ? 'fullscreen' : ''}`} inert={start !== 'ready'}>
      <header className="titlebar" data-tauri-drag-region>
        <div className="title-brand" data-tauri-drag-region><Mark/> <span data-tauri-drag-region>Decky</span></div>
        <div className="window-actions">
          {!fullscreen&&profileButton}
          <button aria-label={unread?"Notifications, unread items":"Notifications"} title="Notification center" onClick={()=>setNotificationCenter(true)}><Bell size={16}/>{unread&&<i className="update-dot"/>}</button>
          <button onClick={() => windowAction(call('minimize'))} aria-label="Minimize" title="Minimize"><Minus size={16}/></button>
          <button onClick={() => windowAction(desktop.toggleMaximize())} aria-label="Maximize or restore" title="Maximize or restore"><Square size={12}/></button>
          <button className="window-close" onClick={() => windowAction(desktop.close())} aria-label="Close Decky" title="Close"><X size={17}/></button>
        </div>
      </header>
      <aside className="sidebar">
        <div className="sidebar-brand"><button aria-label="Decky Home" onClick={() => navigate('Home')}><Mark/><Wordmark/></button>
          <button className="icon-btn collapse" onClick={() => setCollapsed(v => {localStorage.setItem('decky-sidebar', v ? 'wide' : 'compact'); return !v;})} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{collapsed ? <ChevronRight size={17}/> : <ChevronLeft size={17}/>}</button>
        </div>
        <nav aria-label="Main navigation">{items.map(([name, Icon]) => <button key={name} title={name} aria-label={name} aria-current={page === name ? 'page' : undefined} onClick={() => navigate(name)}>
          {workshop.icons[name]?<img className="work-nav-icon" src={workshop.icons[name]} alt=""/>:<Icon size={19} strokeWidth={1.7}/>}<span>{name}</span>{name==='Updates'&&availableUpdate&&<i className="update-dot" aria-label="Update available"/>}
        </button>)}</nav>
        <footer className="sidebar-footer">
          <button className="discord" aria-label="Enter Big Picture" title="Enter Big Picture (F10)" onClick={()=>void setPictureMode(true)}><Gamepad2 size={18}/><span>Big Picture</span></button>
          <button className="discord" disabled={!data?.settings.discord} onClick={discord} title={data?.settings.discord ? 'Decky community' : 'Add the official invite in Settings → About'} aria-label="Decky Discord community"><MessageCircle size={18}/><span>Discord community</span></button>
          <div className="version"><span>Decky</span><span>v{version}</span></div>
        </footer>
      </aside>
      <main ref={scroller} id="content">
        <ArtworkRevision value={artVersion}>
        {fullscreen && <div className="exit-fullscreen fullscreen-tools"><button className="button" onClick={toggleFullscreen}><Maximize size={15}/> Exit fullscreen</button>{profileButton}</div>}
        {failure && !data && <div className="screen"><h1>Decky could not open its library</h1><p className="muted">{failure}</p><button className="button" onClick={() => windowAction(refresh())}>Try again</button></div>}
        {!data && !failure && start === 'ready' && <div className="screen"><p className="muted" role="status">Opening your library…</p></div>}
        {data && (game ? <Details key={game.id} game={game} data={data} actions={actions} back={() => {setSelected(null);scroller.current?.scrollTo({top:0});}} artVersion={artVersion}
          notify={notify} updateArtwork={()=>setArtVersion(v=>v+1)}
          save={edit => perform(() => call('edit_game', {id:game.id,edit}))} executable={() => void perform(() => call('choose_exe', {id:game.id}))} artwork={kind => void setArt(game.id,kind)} creating={createCollection}
          metadata={metadata=>perform(()=>call('game_metadata',{id:game.id,metadata}),'Game journal saved.')} unhide={()=>void batch([game.id],'show')}
          remove={() => setConfirm({title:'Remove this game?', description:`Hide “${game.name}” from your Decky library. Its installation and recorded sessions stay on this PC.`, action:'Remove game', run:async () => {if (await perform(() => call('hide_game',{id:game.id}), 'Game removed from Decky.')) navigate('Library');}})}/>
          : page === 'Home' ? <Dashboard data={mainLibrary??data} actions={actions} goLibrary={() => navigate('Library')} goStats={()=>navigate('Statistics')} goPerformance={()=>navigate('Performance')} save={save} workshopLayout={workshop.layout}/>
          : page === 'Library' ? retroSection&&data.settings.emulation.visibility!=='library'?<RetroScreen data={data} open={open} like={actions.like} shuffle={openShuffle} manage={()=>setManager(true)} back={()=>setRetroSection(false)} notify={notify}/>
          : <Library data={mainLibrary??data} actions={actions} create={createCollection} remove={removeCollection} batch={batch} view={view} enterRetro={data.settings.emulation.visibility==='library'?undefined:()=>setRetroSection(true)} emulatorManager={()=>setManager(true)} setView={v => {setView(v); localStorage.setItem('decky-library-view', v);}}/>
          : page === 'Statistics' ? <Statistics data={data} open={open}/>
          : page === 'Performance' ? <Performance settings={data.settings} save={save}/>
          : page === 'Workshop' ? renderWorkshop()
          : page === 'Updates' ? renderUpdate()
          : page === 'Friends' ? <CommunityPage initial="friends" library={data}/>
          : page === 'Settings' ? <SettingsPage key={String(dashboard)} settings={data.settings} save={save} scan={scan} scanning={scanning} chooseDirectory={chooseDirectory} dataAction={dataAction} discord={discord} dashboard={dashboard} fullscreen={fullscreen} toggleFullscreen={toggleFullscreen} previewStartup={() => setStart(startupMode(data.settings))} chooseBackground={()=>void chooseBackground()} notify={notify} enterBig={()=>void setPictureMode(true)} emulation={<EmulationPanel data={data} save={save} launch={launch} notify={notify}/>} workshop={renderWorkshop({manage:true})} updates={renderUpdate(true)} account={<CommunityPage initial="account" embedded library={data}/>} privacy={<CommunityPage initial="privacy" embedded library={data}/>}/>
          : null)}
        </ArtworkRevision>
      </main>
    </div>}
    {profileOpen&&<Dialog id="decky-profile-panel" title="Profile" closeLabel="Close Profile" close={closeProfile} className="profile-panel">
      <div className="profile-panel-content"><CommunityPage initial="profile" library={data} panel/></div>
    </Dialog>}
    {notificationCenter&&<Dialog title="Notifications" close={()=>setNotificationCenter(false)}><CommunityPage initial="notifications" library={data} embedded/></Dialog>}
    {start === 'waiting' && <div className="startup-black"/>}
    {(start === 'animated' || start === 'still') && <Splash animated={start === 'animated'} finish={() => setStart('ready')}/>}
    {confirm && <Dialog title={confirm.title} close={() => setConfirm(null)}><p>{confirm.description}</p><div className="dialog-actions"><button className="button" onClick={() => setConfirm(null)}>Cancel</button><button className="button danger solid" onClick={() => {const run = confirm.run; setConfirm(null); run();}}>{confirm.action}</button></div></Dialog>}
    {menu==='quick'&&data&&<QuickMenu data={data} big={big} close={()=>setMenu(undefined)} home={returnHome} open={game=>{setMenu(undefined);if(big)openAction(game);else open(game);}}
      enter={()=>void setPictureMode(true)} exit={()=>void setPictureMode(false)} save={save} notify={notify}/>}
    {menu==='search'&&data&&<DeckySearch games={data.games} close={()=>setMenu(undefined)} choose={game=>{setMenu(undefined);if(big)openAction(game);else open(game);}}/>}
    {menu==='shuffle'&&data&&<ShuffleDeck data={data} initialScope={shuffleScope} close={()=>setMenu(undefined)} launch={launch}/>}
    {manager&&data&&<Dialog title="Emulation" close={()=>setManager(false)} className="controller-dialog retro-dialog retro-manager"><EmulationPanel data={data} save={save} launch={launch} notify={notify}/></Dialog>}
    {actionGame&&data&&<Dialog title={actionGame.name} close={()=>setActionGame(undefined)} className="controller-dialog">
      {actionGame.retro&&<div className="launch-art" data-animated={false}><Art game={actionGame} enabled={data.settings.artwork} kind="background"/></div>}
      <p className="muted">{gamePlatform(actionGame)}{actionGame.tags.length?` · ${actionGame.tags.join(', ')}`:''}</p>
      <div className="dialog-actions panel-actions">
        <button className="button primary" data-pad-initial disabled={!canLaunch(actionGame)||data.running.includes(actionGame.id)} onClick={()=>void launch(actionGame)}>Play</button>
        <button className="button" onClick={()=>{actions.like(actionGame);setActionGame(undefined);}}>{actionGame.favorite?'Remove favorite':'Add to favorites'}</button>
        <button className="button" onClick={()=>{const entry=actionGame;setActionGame(undefined);if(big){setIndividual(entry.id);setPicture('Statistics');}else open(entry);}}>{big?'Game statistics':'Game details'}</button>
      </div>{actionGame.retro&&<details className="experience-panel"><summary>Retro launch settings</summary><RetroGameOptions game={actionGame} prefs={data.settings.emulation} active={data.running.includes(actionGame.id)} notify={notify} compact updateArtwork={()=>setArtVersion(v=>v+1)}/></details>}</Dialog>}
    {handoff&&data&&<LaunchStatus data={data} game={handoff.game} failure={handoff.failure} animated={data.settings.controller.launchAnimation} close={()=>{clearTimeout(launchTimer.current);setHandoff(undefined);}}/>}
    {field&&<FieldKeyboard field={field} close={()=>setField(undefined)}/>}
    <div className="toast-stack">{toasts.map(toast=><div key={toast.id} className={`toast ${toast.error ? 'error' : ''}`} role={toast.error ? 'alert' : 'status'}>{toast.text}<button className="icon-btn" aria-label="Dismiss notification" onClick={() => setToasts(existing=>existing.filter(item=>item.id!==toast.id))}><X size={16}/></button></div>)}</div>
  </div></WorkshopArtwork.Provider></CommunityContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<App/>);

