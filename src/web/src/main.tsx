// Browser entry point. B6 owns src/web/src/styles/**; the global stylesheet is wired here (B7).
import './styles/index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import { ensureJalaliReady } from './lib/jalali';

async function bootstrap(): Promise<void> {
  // Load the jalaali-js fallback chunk only when the runtime lacks the Persian Intl calendar.
  try {
    await ensureJalaliReady();
  } catch {
    // Intl-based formatting keeps working in modern browsers even if the fallback chunk fails.
  }

  const container = document.getElementById('root');
  if (!container) throw new Error('Root element #root not found');

  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
