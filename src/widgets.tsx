import { type ReactNode, type FormEvent, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUpRight, FolderPlus, Gamepad2, Heart, Plus, Search, X } from 'lucide-react';
import { Art } from './art';
import { canLaunch, date, gamePlatform, playtime, type Game } from './model';

export function Empty({icon = <Gamepad2 size={24}/>, title, description, action}: {icon?: ReactNode; title: string; description: string; action?: ReactNode}) {
  return <div className="empty"><span className="empty-icon">{icon}</span><div><h3>{title}</h3><p>{description}</p></div>{action && <div className="empty-action">{action}</div>}</div>;
}

export function GameCard({game, art, running, open, like}: {game: Game; art: boolean; running: boolean; open: () => void; like: () => void}) {
  return <article className="game-card">
    <button className="game-open" data-decky-game={game.id} onClick={open} aria-label={`View ${game.name}`}>
      <div className="game-cover"><Art game={game} enabled={art}/>{(game.missing || running) && <span className="cover-status">{running ? 'Playing' : 'Missing'}</span>}</div>
      <div className="game-card-meta"><strong>{game.name}</strong><span>{gamePlatform(game)}</span></div>
    </button>
    <button className={`favorite-btn ${game.favorite ? 'hearted' : ''}`} aria-label={game.favorite ? 'Remove favorite' : 'Add favorite'} aria-pressed={game.favorite} onClick={like}><Heart size={17} fill={game.favorite ? 'currentColor' : 'none'}/></button>
  </article>;
}

export function GameRow({game, art, running, open, play, like}: {game: Game; art: boolean; running: boolean; open: () => void; play: () => void; like: () => void}) {
  return <article className="game-row">
    <button className="row-main" data-decky-game={game.id} onClick={open}><div className="row-image"><Art game={game} enabled={art}/></div><strong>{game.name}</strong></button>
    <span className="row-platform">{gamePlatform(game)}</span><span className="row-time">{playtime(game.played)}</span><span className="row-date">{date(game.lastPlayed)}</span>
    <button className={`icon-btn ${game.favorite ? 'hearted' : ''}`} title={game.favorite ? 'Remove favorite' : 'Add favorite'} aria-label={game.favorite ? 'Remove favorite' : 'Add favorite'} aria-pressed={game.favorite} onClick={like}><Heart size={17} fill={game.favorite ? 'currentColor' : 'none'}/></button>
    {game.missing ? <span title="Game files are missing" className="icon-btn"><AlertCircle size={17}/></span> : <button className="icon-btn" aria-label={running ? 'View running game' : canLaunch(game)?'Launch game':'Game details'} onClick={running || !canLaunch(game) ? open : play}><ArrowUpRight size={18}/></button>}
  </article>;
}

export function SearchField({value, set}: {value: string; set: (value: string) => void}) {
  return <label className="searchbox"><Search size={17}/><input type="search" placeholder="Search games" aria-label="Search games" value={value} onChange={e => set(e.target.value)}/>{value && <button className="icon-btn" aria-label="Clear search" onClick={() => set('')}><X size={15}/></button>}</label>;
}

export function Dialog({title, children, close, className='', id, closeLabel='Close dialog'}: {title: string; children: ReactNode; close: () => void; className?:string; id?:string; closeLabel?:string}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    if (document.documentElement.dataset.input === 'controller') ref.current?.querySelector<HTMLElement>('[data-pad-initial]')?.focus();
  }, []);
  return <dialog ref={ref} id={id} className={`dialog ${className}`} aria-label={title} onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.currentTarget === e.target) close(); }}>
    <section><header><h2>{title}</h2><button className="icon-btn" onClick={close} aria-label={closeLabel}><X size={19}/></button></header>{children}</section>
  </dialog>;
}

export function NewCollection({close, create}: {close: () => void; create: (name: string) => Promise<boolean>}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    if (await create(name.trim())) close();
    else setSaving(false);
  }
  return <Dialog title="New collection" close={close}><form onSubmit={submit}><label className="field">Collection name<input value={name} maxLength={100} onChange={e => setName(e.target.value)} placeholder="e.g. Weekend co-op" required autoFocus/></label>
    <div className="dialog-actions"><button type="button" className="button" onClick={close}>Cancel</button><button className="button primary" disabled={saving || !name.trim()}><FolderPlus size={16}/> Create collection</button></div>
  </form></Dialog>;
}

export function AddGame({onClick}: {onClick: () => void}) {
  return <button className="button primary" onClick={onClick}><Plus size={17}/> Add game</button>;
}

