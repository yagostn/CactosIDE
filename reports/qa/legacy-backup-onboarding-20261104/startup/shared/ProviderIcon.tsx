import { GitBranch, Github, Trello } from 'lucide-react';
import { agentDefinition } from '../../lib/agent-catalog';
import { agentLogo } from '../../lib/agent-meta';
import { agentMeta, initialsOf, integrationMeta } from './provider-registry';

type Props =
  | { kind: 'agent'; id: string; size?: number }
  | { kind: 'integration'; id: string; size?: number }
  | { kind: 'git'; size?: number };

/** Ícone de provedor com tamanho único e fallback acessível (iniciais) quando não há marca no repositório. Decorativo: o nome vem do texto ao lado. */
export function ProviderIcon(props: Props) {
  const size = props.size ?? 28;
  const frame = { width: size, height: size };
  if (props.kind === 'git') return <span className="pv-icon" style={frame} aria-hidden><GitBranch size={size * 0.6} /></span>;
  if (props.kind === 'agent') {
    const meta = agentMeta(props.id);
    const logo = agentLogo(props.id);
    if (logo) return <span className="pv-icon" style={frame} aria-hidden><img src={logo} alt="" width={size * 0.64} height={size * 0.64} /></span>;
    return <span className="pv-icon pv-icon--initials" style={{ ...frame, fontSize: size * 0.38 }} aria-hidden>{initialsOf(agentDefinition(props.id)?.name ?? meta?.name ?? props.id)}</span>;
  }
  if (props.id === 'github') return <span className="pv-icon" style={frame} aria-hidden><Github size={size * 0.6} /></span>;
  if (props.id === 'trello') return <span className="pv-icon" style={frame} aria-hidden><Trello size={size * 0.6} /></span>;
  return <span className="pv-icon pv-icon--initials" style={{ ...frame, fontSize: size * 0.38 }} aria-hidden>{initialsOf(integrationMeta(props.id)?.name ?? props.id)}</span>;
}
