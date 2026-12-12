import { useEffect, useState } from 'react';
import mark from './assets/mark.svg?raw';
import wordmark from './assets/wordmark.svg?raw';

const view = mark.match(/viewBox="([^"]+)"/)?.[1];
const cards = Array.from(mark.matchAll(/<path[^>]+d="([^"]+)"[^>]*\/>/g), part => part[1]);

export function Mark({className = '', animated = false}: {className?: string; animated?: boolean}) {
  return <svg aria-hidden="true" className={`mark ${className}${animated ? ' animated-mark' : ''}`} viewBox={view} fill="currentColor">
    {cards.map((d, i) => <path key={i} d={d} fillRule="evenodd" className={`card-layer layer-${i}`}/>)}
  </svg>;
}

export function Wordmark({className = ''}: {className?: string}) {
  return <span className={`wordmark ${className}`} role="img" aria-label="Decky" dangerouslySetInnerHTML={{__html: wordmark}} />;
}

export function Splash({animated, finish}: {animated: boolean; finish: () => void}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      if (document.visibilityState === 'visible') frame = requestAnimationFrame(() => setVisible(true));
      else setVisible(false);
    };
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      document.removeEventListener('visibilitychange', update);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <div className={`splash ${animated ? 'splash-animated' : 'splash-still'}`} data-paused={!visible}
    aria-label="Decky startup screen" role="status" onAnimationEnd={event => {
      if (event.target === event.currentTarget) finish();
    }}>
    <Mark animated={animated}/><Wordmark/>
  </div>;
}

