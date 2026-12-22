import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '../ui/base.css';
import './host.css';
import { unlockSound } from '../lib/feedback.ts';
import { HostApp } from './app.tsx';

addEventListener('pointerdown', unlockSound);
createRoot(document.getElementById('root')!).render(<StrictMode><HostApp /></StrictMode>);
