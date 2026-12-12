import { useDeferredValue, useMemo, useState } from 'react';
import { Activity, ArrowLeft, ArrowRight, BookMarked, CircleHelp, Clock3, FolderPlus, Gamepad2, Heart, ImagePlus, LayoutGrid, List, Play, Plus, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import { Mark } from './brand';
import { Art } from './art';
import { AddGame, Empty, GameCard, GameRow, NewCollection, SearchField } from './widgets';
import { canLaunch, date, gamePlatform, platforms, playtime, statusNames, type Game, type Snapshot } from './model';
import { RetroGameOptions, type Notify } from './retro';
import { Statistics } from './statistics';

export type Actions = {
  open: (game: Game) => void; launch: (game: Game) => void; like: (game: Game) => void;
  importGame: () => void; scan: () => void; scanning: boolean;shuffle:()=>void;
};

export type GameMetadata = Pick<Game,'status'|'tags'|'rating'|'private'>;
type BatchAction = 'hide'|'show'|'favorite'|'unfavorite';

export function Library({data, actions, create, remove, view, setView, batch, enterRetro, emulatorManager}: {data: Snapshot; actions: Actions; create: (name: string) => Promise<boolean>; remove: (name: string) => void; view: 'grid' | 'list'; setView: (v: 'grid' | 'list') => void; batch:(ids:string[],action:BatchAction)=>Promise<boolean>; enterRetro?:()=>void;emulatorManager:()=>void}) {
  const [query, setQuery] = useState('');
  const search=useDeferredValue(query.trim().toLocaleLowerCase());
  const [platform, setPlatform] = useState('All platforms');
  const [group, setGroup] = useState('All games');
  const [order, setOrder] = useState('alpha');
  const [modal, setModal] = useState(false);
  const [selecting,setSelecting]=useState(false);
  const [selection,setSelection]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [tag,setTag]=useState('');
  const [limit,setLimit]=useState(96);
  const groupGames=group==='Hidden'?data.hidden:data.games;
  const tags=[...new Set(groupGames.flatMap(g=>g.tags))].sort((a,b)=>a.localeCompare(b));
  const consoles=[...new Set([...data.games,...data.hidden].flatMap(g=>g.retro?[g.retro.console]:[]))].sort((a,b)=>a.localeCompare(b));
  const filtered = useMemo(() => groupGames.filter(g =>
    (g.name.toLocaleLowerCase().includes(search) || gamePlatform(g).toLocaleLowerCase().includes(search) || g.tags.some(t=>t.toLocaleLowerCase().includes(search))) &&
    (platform === 'All platforms' || g.platform === platform || gamePlatform(g)===platform) &&
    (!tag || g.tags.includes(tag)) &&
    (group === 'All games' || group === 'Hidden' || (group === 'Favorites' ? g.favorite : g.collections.includes(group.slice(1))))
  ).sort((a, b) =>
    (order === 'playtime' ? b.played - a.played : order === 'recent' ? (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) :
      order==='installed'?(b.installedAt??b.added)-(a.installedAt??a.added):0)
    || a.name.localeCompare(b.name)
  ), [groupGames, search, platform, group, order, tag]);
  const matching=new Set(filtered.map(g=>g.id));
  const selected=selection.filter(id=>matching.has(id));
  function toggle(id:string) {setSelection(old=>old.includes(id)?old.filter(key=>key!==id):[...old,id]);}
  async function applyBatch(action:BatchAction) {
    setBusy(true);if(await batch(selected,action))setSelection([]);setBusy(false);
  }
  const shuffled=data.games.some(canLaunch);
  return <div className="screen">
    <header className="page-heading"><div><h1>Library</h1><p>{data.games.length} {data.games.length === 1 ? 'game' : 'games'} across your platforms</p></div>
      <div className="buttons">{enterRetro&&<button className="button" onClick={enterRetro}><Gamepad2 size={17}/> Retro</button>}<button className="button" onClick={emulatorManager}>Emulator Manager</button><button className="button" disabled={!shuffled} onClick={actions.shuffle}>Shuffle</button><button className="button" disabled={actions.scanning} onClick={actions.scan}><RefreshCw size={16} className={actions.scanning ? 'spin' : ''}/>{actions.scanning ? 'Scanning…' : 'Rescan'}</button><AddGame onClick={actions.importGame}/></div>
    </header>
    <div className="library-controls">
      <SearchField value={query} set={setQuery}/>
      <select aria-label="Platform filter" value={platform} onChange={e => setPlatform(e.target.value)}>{['All platforms', ...platforms, 'Manual', ...(consoles.length?['Retro',...consoles]:[])].map(p => <option key={p}>{p}</option>)}</select>
      <select aria-label="Sort games" value={order} onChange={e => setOrder(e.target.value)}><option value="alpha">Title A–Z</option><option value="playtime">Most played</option><option value="recent">Recently played</option><option value="installed">Recently installed</option></select>
      {tags.length>0&&<select aria-label="Tag filter" value={tag} onChange={e=>setTag(e.target.value)}><option value="">All tags</option>{tags.map(t=><option key={t}>{t}</option>)}</select>}
      <button className="button" aria-pressed={selecting} onClick={()=>{setSelecting(!selecting);setSelection([]);}}>{selecting?'Done':'Select games'}</button>
      <div className="segmented" aria-label="Library view"><button aria-label="Grid view" title="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={17}/></button><button aria-label="List view" title="List view" aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={19}/></button></div>
    </div>
    <div className="collection-bar">{['All games', 'Favorites','Hidden', ...data.collections.map(c => '$' + c)].map(c => <button key={c} className={`chip ${group === c ? 'selected' : ''}`} aria-pressed={group === c} onClick={() => {setGroup(c);setTag('');setSelection([]);}}>{c.startsWith('$') ? c.slice(1) : c}</button>)}
      <button className="chip" onClick={() => setModal(true)}><FolderPlus size={16}/> New collection</button>
      {group.startsWith('$')&&!data.workshopCollections.includes(group.slice(1)) && <button className="icon-btn danger" aria-label="Delete selected collection" title="Delete collection" onClick={() => {remove(group.slice(1)); setGroup('All games');}}><Trash2 size={15}/></button>}
    </div>
    {selecting&&<div className="buttons bulk-bar"><strong>{selected.length} selected</strong><button className="button" disabled={busy||!filtered.length} onClick={()=>setSelection(selected.length===filtered.length?[]:filtered.slice(0,2000).map(g=>g.id))}>{filtered.length>0&&selected.length===filtered.length?'Clear selection':'Select visible'}</button>
      <button className="button" disabled={busy||!selected.length} onClick={()=>void applyBatch(group==='Hidden'?'show':'hide')}>{group==='Hidden'?'Unhide':'Hide'}</button>
      <button className="button" disabled={busy||!selected.length} onClick={()=>void applyBatch('favorite')}>Favorite</button>
      <button className="button" disabled={busy||!selected.length} onClick={()=>void applyBatch('unfavorite')}>Unfavorite</button>
    </div>}
    {filtered.length ? <div className={view === 'grid' ? 'game-grid library-grid' : 'game-list'}>{filtered.slice(0,limit).map(game => {
      const props = {game, art: data.settings.artwork, running: data.running.includes(game.id), open: () => selecting?toggle(game.id):actions.open(game), like: () => actions.like(game)};
      const item=view==='grid'?<GameCard {...props}/>:<GameRow {...props} play={()=>selecting?toggle(game.id):game.hidden?actions.open(game):actions.launch(game)}/>;
      return selecting?<div key={game.id} className="game-select-wrap"><input type="checkbox" aria-label={`Select ${game.name}`} checked={selection.includes(game.id)} onChange={()=>toggle(game.id)}/>{item}</div>:<div className="library-entry" key={game.id}>{item}</div>;
    })}</div> : <Empty title={data.games.length ? 'No matching games' : 'Your library is empty'} description={data.games.length ? 'Try a different search or filter, or add games to this collection.' : 'Scan for installed games or choose a Windows executable to add one manually.'} action={data.games.length ? undefined : <AddGame onClick={actions.importGame}/>}/>}
    {limit<filtered.length&&<button className="button section" onClick={()=>setLimit(limit+96)}>Show more games</button>}
    {modal && <NewCollection close={() => setModal(false)} create={async name => {const ok = await create(name); if (ok) setGroup('$'+name); return ok;}}/>}
  </div>;
}

export function Details({game, data, actions, back, save, remove, executable, artwork, creating, artVersion, metadata, unhide, notify, updateArtwork}: {
  game: Game; data: Snapshot; actions: Actions; back: () => void;
  save: (edit: {name:string; favorite:boolean; args:string[]; notes:string; collections:string[]}) => Promise<boolean>;
  remove: () => void; executable: () => void; artwork: (kind: 'cover' | 'background') => void;
  creating: (name: string) => Promise<boolean>; artVersion: number;
  metadata:(value:GameMetadata)=>Promise<boolean>;unhide:()=>void;
  notify:Notify;updateArtwork:()=>void;
}) {
  const [name, setName] = useState(game.name);
  const [notes, setNotes] = useState(game.notes);
  const [args, setArgs] = useState(game.args.join('\n'));
  const [collections, setCollections] = useState(game.collections);
  const [showSettings, setShowSettings] = useState(false);
  const [newCollection, setNewCollection] = useState(false);
  const [showStats,setShowStats]=useState(false);
  const [status,setStatus]=useState(game.status);
  const [rating,setRating]=useState(game.rating);
  const [tags,setTags]=useState(game.tags.join(', '));
  const [isPrivate,setPrivate]=useState(game.private);
  const running = data.running.includes(game.id);
  return <div className="screen">
    <button className="text-btn back-link" onClick={back}><ArrowLeft size={18}/> Back</button>
    <section className="detail-hero">
      <div className="detail-background"><Art key={`background-${artVersion}`} game={game} enabled={data.settings.artwork} kind="background"/></div>
      <div className="detail-cover"><Art key={`cover-${artVersion}`} game={game} enabled={data.settings.artwork}/></div>
      <div className="detail-summary"><div className="platform-label">{gamePlatform(game)}</div><h1>{game.name}</h1>
        <div className="buttons"><button className="button primary" disabled={running || !canLaunch(game)} onClick={() => actions.launch(game)}><Play size={16} fill="currentColor"/>{running ? 'Playing' : game.missing ? 'Unavailable' : 'Play'}</button>
          <button className={`button ${game.favorite ? 'hearted' : ''}`} onClick={() => actions.like(game)} aria-pressed={game.favorite}><Heart size={17} fill={game.favorite ? 'currentColor' : 'none'}/>{game.favorite ? 'Favorited' : 'Favorite'}</button>
          <button className="button" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}><Settings2 size={17}/> Game settings</button>
          {game.hidden&&<button className="button" onClick={unhide}>Unhide game</button>}
        </div>
        {!running && !game.hidden && !canLaunch(game) && <p className="muted">{game.retro?'Check the game file and compatible emulator in Retro game settings.':'Choose an existing executable in Game settings or rescan your library.'}</p>}
      </div>
    </section>
    <div className="stats-strip detail-stats"><div><span className="stat-icon"><Clock3 size={19}/></span><div><strong>{playtime(game.played)}</strong><span>Total playtime</span></div></div><div><span className="stat-icon"><Activity size={19}/></span><div><strong>{date(game.lastPlayed)}</strong><span>Last played</span></div></div></div>
    {game.retro&&<details className="experience-panel"><summary>Retro game settings</summary><RetroGameOptions game={game} prefs={data.settings.emulation} active={running} notify={notify} updateArtwork={updateArtwork}/></details>}
    <section className="experience-panel"><h2>Game journal</h2>
      <form onSubmit={e=>{e.preventDefault();void metadata({status,rating,tags:tags.split(',').map(t=>t.trim()).filter(Boolean),private:isPrivate});}}>
        <div className="experience-columns"><label className="field">Completion status<select value={status} onChange={e=>setStatus(e.target.value as Game['status'])}>{Object.entries(statusNames).map(([key,value])=><option value={key} key={key}>{value}</option>)}</select></label>
          <label className="field">Personal rating<select value={rating} onChange={e=>setRating(Number(e.target.value))}><option value={0}>Unrated</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}</select></label></div>
        <label className="field">Tags<input placeholder="e.g. Co-op, Weekend" value={tags} onChange={e=>setTags(e.target.value)}/></label>
        <div className="buttons journal-actions"><label className="check-label"><input type="checkbox" checked={isPrivate} onChange={e=>setPrivate(e.target.checked)}/> Hide this game from Discord Rich Presence</label><button className="button primary">Save journal</button></div>
      </form>
    </section>
    {game.notes && !showSettings && <section className="section"><h2>Notes</h2><p className="game-note">{game.notes}</p></section>}
    <section className="section"><header className="section-heading"><h2>Collections</h2><button className="text-btn" onClick={() => setNewCollection(true)}><FolderPlus size={16}/> New collection</button></header>
      {data.collections.length === 0 ? <p className="muted">Create a collection to organize this game.</p> : <div className="collection-bar">{data.collections.map(c => <button key={c} className={`chip ${game.collections.includes(c) ? 'selected' : ''}`} aria-pressed={game.collections.includes(c)} disabled={data.workshopCollections.includes(c)} onClick={async () => {
        const next = game.collections.includes(c) ? game.collections.filter(v => v !== c) : [...game.collections, c];
        if (await save({name: game.name, notes: game.notes, args: game.args, collections: next, favorite: game.favorite})) setCollections(next);
      }}>{c}</button>)}</div>}
    </section>
    {showSettings && <form className="settings-panel section" onSubmit={async e => {
      e.preventDefault();
      if (await save({name, favorite: game.favorite, args: args.split('\n').filter(a => a.length), notes, collections})) setShowSettings(false);
    }}>
      <h2>Game settings</h2>
      <label className="field">Title<input value={name} required maxLength={300} onChange={e => setName(e.target.value)}/></label>
      <label className="field">Notes<textarea value={notes} maxLength={10000} onChange={e => setNotes(e.target.value)} rows={3}/></label>
      {!game.retro&&<><label className="field">Launch arguments<textarea value={args} onChange={e => setArgs(e.target.value)} rows={3} placeholder="One argument per line"/><small>Arguments require a game executable. Decky passes each line as its own argument.</small></label>
      <label className="field">Game executable<div className="value-box">{game.exe || 'Automatic detection'}</div></label></>}
      <div className="buttons">{!game.retro&&<button type="button" className="button" onClick={executable}>Choose executable</button>}<button type="button" className="button" onClick={() => artwork('cover')}><ImagePlus size={17}/> Custom cover</button><button type="button" className="button" onClick={() => artwork('background')}><ImagePlus size={17}/> Custom background</button></div>
      <footer className="game-edit-footer"><button type="button" className="button danger" onClick={remove}><Trash2 size={16}/> Remove from Decky</button><button className="button primary">Save game settings</button></footer>
    </form>}
    {newCollection && <NewCollection close={() => setNewCollection(false)} create={creating}/>}
    <details className="experience-panel" onToggle={e=>setShowStats(e.currentTarget.open)}><summary>Individual game statistics</summary>{showStats&&<Statistics data={data} onlyGame={game} open={actions.open}/>}</details>
  </div>;
}

export function Upcoming({page}: {page: 'Workshop' | 'Friends'}) {
  const messages = {Workshop:'Community themes, covers and layouts are planned for a future release.', Friends:'Optional profiles and social features are planned for a future release.'};
  return <div className="screen"><header className="page-heading"><h1>{page}</h1></header><Empty icon={<CircleHelp size={23}/>} title="Coming soon" description={messages[page]}/></div>;
}
