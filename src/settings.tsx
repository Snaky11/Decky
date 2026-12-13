import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, FolderPlus, Plus, RefreshCw, X } from 'lucide-react';
import { Mark, Wordmark } from './brand';
import { call, platforms, sections, type NoticeKind, type Section, type Settings } from './model';
import { AppearanceControls } from './appearance';
import { ReleaseHistory, version } from './release';
import { ControllerSettings } from './controller-settings';

type SettingsPanel = 'Appearance' | 'Application' | 'Library' | 'Emulation' | 'Dashboard' | 'Controller' | 'Notifications' | 'Account' | 'Privacy' | 'Data' | 'About'|'Workshop'|'Updates';
const panels: SettingsPanel[] = ['Appearance', 'Application', 'Library', 'Emulation', 'Dashboard', 'Controller', 'Notifications', 'Account', 'Privacy', 'Data', 'About','Workshop','Updates'];
const notices: [NoticeKind,string][] = [['games','Newly detected games'],['scan','Library scan results'],['themes','Theme imports'],['backup','Backup completion'],['errors','Application errors'],['updates','Available updates'],['general','Other confirmations']];
const accents = ['#cefa75', '#7ed8f7', '#c2a1fa', '#f6a6bf', '#ffc679'];

function Row({title, description, children}: {title: string; description?: string; children: ReactNode}) {
  return <div className="setting-row"><div><strong>{title}</strong>{description && <p>{description}</p>}</div><div className="setting-control">{children}</div></div>;
}

function Toggle({checked, onChange, title}: {checked: boolean; onChange: (value: boolean) => void; title: string}) {
  return <button className="switch" type="button" role="switch" aria-label={title} aria-checked={checked} onClick={() => onChange(!checked)}><span/></button>;
}

export function SettingsPage({settings, save, scan, scanning, chooseDirectory, dataAction, discord, dashboard, fullscreen, toggleFullscreen, previewStartup, chooseBackground, notify, enterBig, emulation, workshop, updates, account, privacy}: {
  settings: Settings; save: (patch: Partial<Settings>) => Promise<boolean>; scan: () => void; scanning: boolean;
  chooseDirectory: () => void; dataAction: (action: string) => void; discord: () => void; dashboard: boolean;
  fullscreen: boolean; toggleFullscreen: () => void; previewStartup: () => void;
  chooseBackground:()=>void;notify:(message:string,error?:boolean,kind?:NoticeKind)=>void;
  enterBig:()=>void;
  emulation:ReactNode;
  workshop:ReactNode;updates:ReactNode;account:ReactNode;privacy:ReactNode;
}) {
  const [panel, setPanel] = useState<SettingsPanel>(dashboard ? 'Dashboard' : 'Appearance');
  const [invite, setInvite] = useState(settings.discord);
  const [scale, setScale] = useState(settings.scale);
  const [presence,setPresence]=useState<boolean|null>(null);
  const [discordId,setDiscordId]=useState(settings.discordApplicationId);
  useEffect(()=>{void call<boolean>('presence_configured').then(setPresence).catch(()=>setPresence(false));setDiscordId(settings.discordApplicationId);},[settings.discordApplicationId]);
  useEffect(() => setInvite(settings.discord), [settings.discord]);
  useEffect(() => setScale(settings.scale), [settings.scale]);
  const startup = !settings.splash ? 'off' : settings.splashAlwaysAnimate ? 'animate' : 'system';
  const toggle = (field: 'animations' | 'autostart' | 'minimizeTray' | 'closeTray' | 'remember' | 'autoscan' | 'artwork', title: string, description?: string) => <Row title={title} description={description}>
    <Toggle title={title} checked={settings[field]} onChange={value => void save({[field]: value})}/>
  </Row>;
  function move(section: Section, offset: number) {
    const list = [...settings.dashboard];
    const index = list.indexOf(section);
    const next = index + offset;
    if (index >= 0 && next >= 0 && next < list.length) {
      [list[index], list[next]] = [list[next], list[index]];
      void save({dashboard: list});
    }
  }
  return <div className="screen">
    <header className="page-heading"><div><h1>Settings</h1><p>Make Decky work the way you play.</p></div></header>
    <div className="tabs" aria-label="Settings sections">{panels.map(tab => <button key={tab} aria-pressed={tab === panel} onClick={() => setPanel(tab)}>{tab}</button>)}</div>
    <section className="settings-panel" key={panel}>
      <h2>{panel}</h2>
      {panel==='Emulation'&&emulation}
      {panel==='Workshop'&&workshop}
      {panel==='Updates'&&updates}
      {panel === 'Appearance' && <>
        <Row title="Theme"><select aria-label="Theme" value={settings.theme} onChange={e => void save({theme:e.target.value as Settings['theme'],appearance:{...settings.appearance,palette:'original'}})}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></Row>
        <Row title="Accent color"><div className="accent-list">{accents.map(color => <button key={color} style={{backgroundColor:color}} className="swatch" aria-label={`Accent ${color}`} aria-pressed={settings.accent === color} onClick={() => void save({accent: color})}/>)}<input type="color" aria-label="Custom accent" defaultValue={settings.accent} key={settings.accent} onBlur={e => {if (e.target.value !== settings.accent) void save({accent:e.target.value});}}/><button className="button small" onClick={e => {
          const input = e.currentTarget.parentElement?.querySelector('input');
          if (input && input.value !== settings.accent) void save({accent:input.value});
        }}>Apply</button></div></Row>
        <Row title="Interface scale"><form className="buttons" onSubmit={e => {e.preventDefault(); void save({scale});}}><input type="range" min={85} max={125} step={5} value={scale} aria-label="Interface scale" onChange={e => setScale(Number(e.target.value))}/><span className="range-label">{scale}%</span><button className="button small" disabled={scale === settings.scale}>Apply</button></form></Row>
        {toggle('animations', 'Interface animations', 'Animate navigation and interface transitions.')}
        <Row title="Startup animation" description="Follow Windows shows a still logo when reduced motion is enabled.">
          <div className="buttons">
            <select aria-label="Startup animation" value={startup} onChange={e => {
              const value = e.target.value;
              void save({splash: value !== 'off', splashAlwaysAnimate: value === 'animate'});
            }}>
              <option value="system">Follow Windows</option>
              <option value="animate">Always animate</option>
              <option value="off">Off</option>
            </select>
            <button className="button" onClick={previewStartup} disabled={startup === 'off'}>Preview</button>
          </div>
        </Row>
        <AppearanceControls settings={settings} save={save} chooseBackground={chooseBackground} notify={notify}/>
      </>}
      {panel === 'Application' && <>
        {toggle('autostart','Start with Windows','Open Decky when you sign in.')}
        {toggle('minimizeTray','Minimize to system tray','The title bar minimize button hides Decky in the notification area.')}
        {toggle('closeTray','Close to system tray','Keep scanning for game sessions after you close the window. Quit from the tray menu to exit.')}
        {toggle('remember','Remember window position and size')}
        <Row title="Fullscreen"><Toggle title="Fullscreen" checked={fullscreen} onChange={toggleFullscreen}/></Row>
      </>}
      {panel === 'Library' && <>
        {toggle('autoscan','Scan on startup')}
        {toggle('artwork','Download artwork','Fetch Steam and Epic Games artwork when local images are unavailable.')}
        <Row title="Scan for installed games"><button className="button" onClick={scan} disabled={scanning}><RefreshCw size={16} className={scanning ? 'spin' : ''}/>{scanning ? 'Scanningâ€¦' : 'Rescan library'}</button></Row>
        <div className="setting-subgroup"><h3>Platform detection</h3>
          {platforms.map(p => <Row key={p} title={p}><Toggle title={`Detect ${p}`} checked={settings.platforms.includes(p)} onChange={on => void save({platforms:on ? [...settings.platforms,p] : settings.platforms.filter(v => v !== p)})}/></Row>)}
        </div>
        <div className="setting-subgroup"><h3>Custom scan folders</h3><p>Choose a Steam library or Xbox games directory.</p>
          {settings.directories.map(path => <Row key={path} title={path}><button className="icon-btn" aria-label={`Remove ${path}`} onClick={() => void save({directories:settings.directories.filter(p => p !== path)})}><X size={17}/></button></Row>)}
          <button className="button" onClick={chooseDirectory}><FolderPlus size={16}/> Add folder</button>
        </div>
      </>}
      {panel === 'Dashboard' && <>
        <p className="muted">Choose which sections appear below the Home overview and rearrange them.</p>
        {settings.dashboard.map((section, i) => <Row key={section} title={sections[section]}><div className="buttons">
          <button className="icon-btn" disabled={!i} aria-label={`Move ${sections[section]} up`} onClick={() => move(section,-1)}><ArrowUp size={16}/></button>
          <button className="icon-btn" disabled={i === settings.dashboard.length - 1} aria-label={`Move ${sections[section]} down`} onClick={() => move(section,1)}><ArrowDown size={16}/></button>
          <button className="icon-btn" aria-label={`Hide ${sections[section]}`} onClick={() => void save({dashboard: settings.dashboard.filter(v => v !== section)})}><X size={17}/></button>
        </div></Row>)}
        {(Object.keys(sections) as Section[]).filter(v => !settings.dashboard.includes(v)).map(section => <Row key={section} title={sections[section]}><button className="button small" onClick={() => void save({dashboard:[...settings.dashboard,section]})}><Plus size={15}/> Show</button></Row>)}
      </>}
      {panel==='Controller'&&<ControllerSettings settings={settings} save={save} enter={enterBig}/>}
      {panel==='Notifications'&&notices.map(([key,title])=><Row key={key} title={title}>
        <Toggle checked={!settings.mutedNotifications.includes(key)} title={title} onChange={enabled=>void save({mutedNotifications:enabled?settings.mutedNotifications.filter(v=>v!==key):[...settings.mutedNotifications,key]})}/>
      </Row>)}
      {panel==='Account'&&account}
      {panel==='Privacy'&&<>
        {privacy}
        <form className="invite-form" onSubmit={e=>{e.preventDefault();void save({discordApplicationId:discordId.trim()});}}>
          <label className="field">Discord Application ID<input inputMode="numeric" maxLength={21} pattern="[0-9]{17,21}" value={discordId}
            onChange={e=>setDiscordId(e.target.value)} placeholder="Public Application ID"/></label><button className="button">Save application ID</button>
        </form>
        <Row title="Discord Rich Presence" description={presence?'Share browsing or play activity with your Discord desktop client. Mark individual games private in their journals.':
          presence===null?'Checking the configurationâ€¦':'Add a public Discord Application ID to enable Rich Presence.'}>
          <Toggle checked={settings.richPresence} title="Discord Rich Presence" onChange={richPresence=>void save({richPresence})}/>
          {!presence&&<p className="muted">Add the Decky Discord application ID to connect to Discord.</p>}
          <Toggle checked={settings.discordShareGame} title="Share the game I’m playing on Discord" onChange={discordShareGame=>void save({discordShareGame})}/>
        </Row>
      </>}
      {panel === 'Data' && <>
        <Row title="Settings files"><div className="buttons"><button className="button" onClick={() => dataAction('export')}>Export settings</button><button className="button" onClick={() => dataAction('import')}>Import settings</button></div></Row>
        <Row title="Library files" description="Backups include library entries, collections and playtime."><div className="buttons"><button className="button" onClick={() => dataAction('backup')}>Back up library</button><button className="button" onClick={() => dataAction('restore')}>Restore library</button></div></Row>
        <Row title="Artwork cache"><button className="button" onClick={() => dataAction('clear')}>Clear cached artwork</button></Row>
        <Row title="Reset settings"><button className="button danger" onClick={() => dataAction('reset')}>Reset settings</button></Row>
      </>}
      {panel === 'About' && <>
        <div className="about-brand"><Mark/><Wordmark/><span>{version}</span><p>Shuffle less. Play more.</p></div>
        <Row title="Credits" description="Decky mark supplied by the project owner. Built with Tauri, React, SQLite and Lucide."><span/></Row>
        <ReleaseHistory/>
        <Row title="Decky Discord" description={settings.discord ? 'Open the configured invite in your browser.' : 'Set the official invite to enable the community button.'}><button className="button" disabled={!settings.discord} onClick={discord}>Open Discord <ExternalLink size={15}/></button></Row>
        <form className="invite-form" onSubmit={async e => {e.preventDefault(); await save({discord:invite.trim()});}}>
          <label className="field">Community invite<input type="url" value={invite} placeholder="Use the official Decky invite" onChange={e => setInvite(e.target.value)}/></label><button className="button">Save invite</button>
        </form>
      </>}
    </section>
  </div>;
}
