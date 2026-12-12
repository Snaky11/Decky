import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import { call, type Game } from './model';

type ImageRequest = { value: Promise<string | null>; expires: number };
const images = new Map<string, ImageRequest>();
const maxArtworkEntries = 72;
export const ArtworkRevision = createContext(0);
export const WorkshopArtwork = createContext<ReadonlySet<string>>(new Set());
export function clearImages() { images.clear(); }
export function invalidateImage(id: string, kind: string) {
  images.delete(`${id}:${kind}:true`);
  images.delete(`${id}:${kind}:false`);
}

export function Art({game, enabled, kind = 'cover'}: {game: Game; enabled: boolean; kind?: 'cover' | 'background'}) {
  const [src, setSrc] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const revision = useContext(ArtworkRevision);
  const workshop=useContext(WorkshopArtwork).has(`${game.id}:${kind}`);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
    }, {rootMargin: '240px'});
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let active = true;
    setSrc(null);
    const custom = kind === 'cover' ? game.customCover : game.customBackground;
    const provider = game.retro?.metadata.artworkId;
    if (!visible || (!workshop&&!custom && !game.steamId && !(enabled && (game.platform === 'Epic Games'||provider)))) return;
    const key = `${game.id}:${kind}:${enabled}${provider&&!custom?`:${provider}`:''}${workshop?':workshop':''}`;
    let pending = images.get(key);
    if (!pending || pending.expires <= Date.now()) {
      const request: ImageRequest = {
        expires: Infinity,
        value: call<string | null>('artwork', {id: game.id, kind}).catch(() => null),
      };
      void request.value.then(result => { if (!result) request.expires = Date.now() + 30_000; });
      pending = request;
    }
    images.delete(key);
    images.set(key,pending);
    if (images.size > maxArtworkEntries) {
      const oldest = images.keys().next().value;
      if (oldest !== undefined) images.delete(oldest);
    }
    void pending.value.then(url => { if (active) setSrc(url); });
    return () => { active = false; };
  }, [game.id, game.customCover, game.customBackground, game.steamId, game.platform, game.retro?.metadata.artworkId, enabled, kind, visible, revision,workshop]);
  return <div ref={frame} className="art-frame" aria-hidden="true">
    {src ? <img className="game-image" src={src} alt="" draggable={false} onError={() => {
      invalidateImage(game.id, kind);
      if(game.retro?.metadata.artworkId)images.delete(`${game.id}:${kind}:${enabled}:${game.retro.metadata.artworkId}`);
      setSrc(null);
    }}/> :
      kind === 'background' ? null : <div className="cover-fallback"><Gamepad2 size={32} strokeWidth={1.2}/></div>}
  </div>;
}

