import '@fontsource-variable/manrope';
import '@noctis/ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { registerServiceWorker } from './lib/pwa.ts';

const el = document.getElementById('root');
if (!el) throw new Error('#root manquant');
createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
registerServiceWorker();
