// Routeur par fragment (#/…) : fonctionne hors ligne et depuis le cache du service worker.
import { useEffect, useState } from 'react';

export interface Route {
  path: string;
  params: URLSearchParams;
  dir: 'forward' | 'back';
}

let lastDir: Route['dir'] = 'forward';
const read = (): Route => {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path = '/', query = ''] = raw.split('?');
  return { path, params: new URLSearchParams(query), dir: lastDir };
};

export function go(to: string, opts: { replace?: boolean; back?: boolean } = {}): void {
  lastDir = opts.back ? 'back' : 'forward';
  const url = `#${to}`;
  if (opts.replace) {
    history.replaceState(null, '', url);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else location.hash = url;
}

export function useRoute(): Route {
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => {
      setR(read());
      lastDir = 'forward';
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}
