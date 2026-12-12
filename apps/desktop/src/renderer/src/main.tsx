import { TooltipProvider } from '@clipper/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { exposeTestHooks } from './dev/test-hooks';
import { loadBundledFonts } from './fonts';
import { loadPresets } from './state/presets';
import { applyAccessibility } from './state/accessibility';
import { initStore } from './store';
import './styles.css';

initStore();
applyAccessibility();
void loadBundledFonts();
loadPresets();
void window.clipper.app.getInfo().then((info) => {
  if (info.devCapture) exposeTestHooks();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
