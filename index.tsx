
import React from 'react';
import './index.css';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { requestPersistentStorage } from './components/InstallPrompt';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary label="app">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);

// App instalado (standalone) = engajamento comprovado: pede armazenamento
// persistente em idle, fora do caminho da primeira pintura, pra proteger
// modelo offline/imagens/dados da limpeza automática do navegador.
// No navegador comum o pedido acontece no InstallPrompt, ao instalar.
const isStandalone =
  window.matchMedia?.('(display-mode: standalone)').matches === true ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

if (isStandalone) {
  const requestWhenIdle = () => { void requestPersistentStorage(); };
  const idleWindow = window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  };
  if (idleWindow.requestIdleCallback) {
    idleWindow.requestIdleCallback(requestWhenIdle, { timeout: 5000 });
  } else {
    window.setTimeout(requestWhenIdle, 2000);
  }
}
