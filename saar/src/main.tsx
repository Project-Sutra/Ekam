import React from 'react';
import ReactDOM from 'react-dom/client';
import { ErrorBoundary } from './app/ErrorBoundary';
import { SaarApp } from './app/SaarApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <SaarApp />
    </ErrorBoundary>
  </React.StrictMode>
);
