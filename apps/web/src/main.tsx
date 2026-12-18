import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './table-redesign.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('缺少根节点 #root');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service Worker 不可用/注册失败时静默降级为普通网页
    });
  });
}
