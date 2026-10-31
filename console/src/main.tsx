import React from 'react';
import ReactDOM from 'react-dom/client';
import { enableStudioDevValidations } from 'ag-studio';
import App from './App.js';
import './index.css';

if (import.meta.env.DEV) {
  enableStudioDevValidations();
}

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
