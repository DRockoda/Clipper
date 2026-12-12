import { TooltipProvider } from '@clipper/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LanguageProvider } from './components/LanguageProvider';
import { exposeTestHooks } from './dev/test-hooks';
import { loadAllFonts } from './fonts';
import { loadPresets } from './state/presets';
import { applyAccessibility } from './state/accessibility';
import { applyLanguage } from './state/i18n';
import { initStore } from './store';
import './styles.css';

initStore();
applyAccessibility();
applyLanguage();
void loadAllFonts();
loadPresets();
void window.clipper.app.getInfo().then((info) => {
  if (info.devCapture) exposeTestHooks();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </LanguageProvider>
  </StrictMode>,
);
