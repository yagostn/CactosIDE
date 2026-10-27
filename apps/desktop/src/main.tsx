import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactFlowProvider } from '@xyflow/react';
import { App } from './App';
import { AuthGate } from './components/AuthGate';
import { TooltipProvider } from './components/shared/Tooltip';
import { DialogHost } from './components/shared/dialogs';
import { VoiceHud } from './components/shared/VoiceHud';
import { OnboardingGate } from './startup/OnboardingGate';
import { StartupGate } from './startup/StartupGate';
import { PersonalizationGate } from './startup/personalization/PersonalizationGate';
import { bootMark } from './startup/boot-log';
import { desktopOs } from './lib/platform';
import '@xyflow/react/dist/style.css';
import './styles.css';
import './preferences.css';
import './panels.css';
import './styles/tokens.css';
import './styles/design-system.css';
import './styles/chat.css';
import './styles/canvas.css';
import './styles/shell.css';
import './styles/right-panel.css';
import './styles/status-terminal.css';
import './startup/startup.css';

document.documentElement.dataset.os = desktopOs;
bootMark('html-parsed');

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ReactFlowProvider>
        <TooltipProvider>
          <DialogHost />
          <VoiceHud />
          <StartupGate>
            <OnboardingGate>
              <AuthGate>
                <PersonalizationGate>
                  <App />
                </PersonalizationGate>
              </AuthGate>
            </OnboardingGate>
          </StartupGate>
        </TooltipProvider>
      </ReactFlowProvider>
    </QueryClientProvider>
  </StrictMode>,
);
