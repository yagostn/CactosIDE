import type { MonitorSignal } from './contract';
import { classifyAgentEvent } from './activity';

type Listen = (event: string, handler: (event: { payload: unknown }) => void) => Promise<() => void>;

function sessionIdOf(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const id = record.sessionId ?? record.session_id;
  return typeof id === 'string' ? id : null;
}

/**
 * Liga o monitor ao barramento já existente (`agent-event`, `agent-session-exit`).
 * O conteúdo da mensagem não é guardado — só o tipo do evento.
 */
export async function bindAgentEvents(listen: Listen, onSignal: (signal: MonitorSignal, sessionId: string) => void): Promise<() => void> {
  const stops: Array<() => void> = [];
  stops.push(await listen('agent-event', (event) => {
    const payload = event.payload;
    const sessionId = sessionIdOf(payload);
    const eventType = typeof payload === 'object' && payload !== null && typeof (payload as { eventType?: unknown }).eventType === 'string' ? (payload as { eventType: string }).eventType : '';
    const signal = classifyAgentEvent(eventType);
    if (sessionId && signal) onSignal(signal, sessionId);
  }));
  stops.push(await listen('agent-session-exit', (event) => {
    const sessionId = sessionIdOf(event.payload);
    if (sessionId) onSignal('AgentStopped', sessionId);
  }));
  return () => {
    for (const stop of stops) stop();
  };
}
