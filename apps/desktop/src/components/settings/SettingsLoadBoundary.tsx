import { Component, type ReactNode } from 'react';

type Props = {
  children: ReactNode;
  onRetry: () => void;
  onBack: () => void;
};

type State = { failed: boolean };

/** Evita tela vazia se a renderização de Configurações falhar; o retry remonta a tela. */
export class SettingsLoadBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch() {
    // Não registrar stack/URL: em builds locais pode conter caminhos do usuário.
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <main className="cx-settings-load-error" role="alert">
        <div>
          <h1>Configurações indisponíveis</h1>
          <p>Não foi possível carregar esta tela. O restante dos dados e sessões permanece preservado.</p>
          <div className="cx-settings-load-actions">
            <button type="button" className="cx-button cx-button--primary" onClick={this.props.onRetry}>
              Tentar novamente
            </button>
            <button type="button" className="cx-button" onClick={this.props.onBack}>
              Voltar ao app
            </button>
          </div>
        </div>
      </main>
    );
  }
}
