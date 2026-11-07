import { readAgentSettings, updateAgent, updateHost, writeAgentSettings } from '../lib/agent-settings';

/** Os cenários abaixo simulam a escolha explícita feita no onboarding. */
export function activateTestAgents(ids: string[], hostId = 'local') {
  writeAgentSettings(updateHost(readAgentSettings(), hostId, (host) => ids.reduce((current, id) => updateAgent(current, id, { enabled: true }), host)));
}
