/** Composição leve da arquitetura real: canvas, terminal, chat e agentes. Só transform e opacity. */
export function FlowStage() {
  return (
    <div className="fr-flow" aria-hidden>
      <div className="fr-flow-canvas">
        <span>Canvas</span>
        <i />
        <i />
      </div>
      <div className="fr-flow-links">
        <span className="fr-flow-node">Agente</span>
        <span className="fr-flow-node">Agente</span>
      </div>
      <div className="fr-flow-side">
        <div className="fr-flow-term"><b>~/cactos</b> $</div>
        <div className="fr-flow-chat">Chat</div>
      </div>
    </div>
  );
}
