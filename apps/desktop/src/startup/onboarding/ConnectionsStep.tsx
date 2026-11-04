import { GitHubSetupStep } from './GitHubSetupStep';
import { IntegrationsStep } from './IntegrationsStep';

/** "Conexões": GitHub (conta autorizada + Git local) e integrações opcionais. Tudo pode ser configurado depois. */
export function ConnectionsStep() {
  return (
    <div className="fr-stack-col">
      <GitHubSetupStep />
      <IntegrationsStep />
    </div>
  );
}
