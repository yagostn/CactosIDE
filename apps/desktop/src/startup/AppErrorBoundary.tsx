import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null; componentStack: string };

/** Keeps a renderer exception from turning the entire desktop window into a silent black screen. */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null, componentStack: '' };

  static getDerivedStateFromError(error: unknown): State {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
      componentStack: '',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Cactos IDE] Interface render failed', error, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? '' });
  }

  render() {
    const { error, componentStack } = this.state;
    if (!error) return this.props.children;

    return (
      <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, color: '#e8ecea', background: '#101312', fontFamily: 'Geist, system-ui, sans-serif' }}>
        <section role="alert" style={{ width: 'min(680px, 100%)', padding: 24, border: '1px solid #343b38', borderRadius: 14, background: '#171b19' }}>
          <p style={{ margin: '0 0 8px', color: '#10b981', fontSize: 12, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase' }}>Cactos IDE</p>
          <h1 style={{ margin: '0 0 10px', fontSize: 22 }}>A interface encontrou um erro</h1>
          <p style={{ margin: '0 0 18px', color: '#b3bdb8', lineHeight: 1.5 }}>A janela continua ativa. Recarregue a interface; se o problema voltar, compartilhe os detalhes abaixo para diagnóstico.</p>
          <p style={{ margin: '0 0 16px', color: '#f0aaa1', fontFamily: 'Geist Mono, monospace', fontSize: 12, overflowWrap: 'anywhere' }}>{error.message}</p>
          <button onClick={() => window.location.reload()} style={{ padding: '9px 14px', border: 0, borderRadius: 8, color: '#06110c', background: '#10b981', fontWeight: 700, cursor: 'pointer' }}>Recarregar interface</button>
          <details style={{ marginTop: 18, color: '#aab4af' }}>
            <summary style={{ cursor: 'pointer' }}>Detalhes técnicos</summary>
            <pre style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{error.stack ?? error.message}{componentStack}</pre>
          </details>
        </section>
      </main>
    );
  }
}
