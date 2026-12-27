import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import { App } from './App';
import { DesktopStartup } from './DesktopLifecycle';
import { productLogo } from './ProductBrand';
import './styles.css';
import './modelCapabilityInfo.css';
import './meterStatistics.css';
import './scopeCursors.css';
import './theme.css';
import './chassis.css';
import './terminalEditor.css';
import './terminalScripts.css';
import './studioThemes.css';
import './responsive.css';
import './catalogBrowser.css';
import './log419.css';
import './flow419.css';
import './wave419.css';
import './tools419.css';
import './meter419.css';
import './flow503.css';
import './wave503.css';
import './unified.css';
import './wave504.css';
import './interface504.css';
import './bundledFonts.css';

const favicon = document.createElement('link');
favicon.rel = 'icon';
favicon.href = productLogo;
document.head.append(favicon);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DesktopStartup><App /></DesktopStartup>
  </StrictMode>,
);
