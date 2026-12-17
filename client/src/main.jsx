import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles.css';
import { rememberedLanguage, setLanguage } from './i18n.js';

// the language this browser used last, loaded before the first screen (the person's own is applied once signed in);
// Trackr's code after it, so text worked out as it loads is in it
setLanguage(rememberedLanguage()).catch(() => {})
  .then(() => import('./App.jsx'))
  .then(({ default: App }) => createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <BrowserRouter><App /></BrowserRouter>
    </React.StrictMode>,
  ));
