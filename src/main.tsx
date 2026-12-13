import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ensureSeed } from './db/seed';
import './styles/index.css';

// Register the service worker so the app works offline and can be
// installed on the Android home screen.
registerSW({ immediate: true });

// Seed the database (business, 29 items, default owner PIN) on first run,
// THEN mount the app so the UI always has data to show.
ensureSeed().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <HashRouter>
        <App />
      </HashRouter>
    </React.StrictMode>
  );
});
