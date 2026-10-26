import { useState } from 'react';
import { Check, ChevronRight, FilterX, GitBranch, GitCommitHorizontal, Moon, SlidersHorizontal, CalendarClock, SquareTerminal, MonitorSmartphone } from 'lucide-react';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import {
  ALL_PROPERTIES,
  activeFilterCount,
  type GroupBy,
  type ProjectOrder,
  type SortBy,
  type VisibleProperty,
  type WorkspaceOptions,
} from '../../lib/workspace-options';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../shared/Menu';

const GROUPS: Array<[GroupBy, string]> = [
  ['none', 'Nenhum'],
  ['status', 'Status'],
  ['project', 'Projeto'],
];
const SORTS: Array<[SortBy, string]> = [
  ['agent-activity', 'Atividade do agente'],
  ['recent', 'Mais recentes'],
  ['name', 'Nome'],
];
const ORDERS: Array<[ProjectOrder, string]> = [
  ['manual', 'Manual'],
  ['name', 'Nome'],
  ['recent', 'Mais recentes'],
];
const PROPERTY_LABEL: Record<VisibleProperty, string> = {
  avatar: 'Avatar do proprietário',
  branch: 'Branch',
  host: 'Host',
  agent: 'Agente ativo',
  duration: 'Duração',
};

type Panel = 'hosts' | 'projects' | 'sort' | 'order' | 'properties' | null;

type Props = {
  options: WorkspaceOptions;
  onChange: (options: WorkspaceOptions) => void;
  projects: Project[];
  sshConnections: SshConnection[];
};

function Unavailable({ icon, label, reason }: { icon: React.ReactNode; label: string; reason: string }) {
  return (
    <MenuItem icon={icon} disabled title={reason} trailing={<span className="cx-menu-badge">Indisponível</span>} onSelect={() => undefined}>
      {label}
    </MenuItem>
  );
}

export function WorkspaceOptionsMenu({ options, onChange, projects, sshConnections }: Props) {
  const [panel, setPanel] = useState<Panel>(null);
  const toggle = (name: Exclude<Panel, null>) => setPanel((current) => (current === name ? null : name));
  const filters = activeFilterCount(options);
  const hostLabel =
    options.host === null
      ? 'Todos os hosts'
      : options.host === 'local'
        ? 'Local'
        : (sshConnections.find((connection) => connection.id === options.host)?.name ?? 'Host removido');
  const projectLabel =
    options.projectIds === null
      ? 'Todos os projetos'
      : `${options.projectIds.length} selecionado${options.projectIds.length === 1 ? '' : 's'}`;

  return (
    <Menu
      label="Opções do espaço de trabalho"
      align="end"
      width={300}
      trigger={({ open, toggle: toggleMenu, ref, menuId }) => (
        <span className="cx-badge-wrap">
          <IconButton
            ref={ref}
            label="Opções do espaço de trabalho"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            active={filters > 0}
            onClick={toggleMenu}
          >
            <SlidersHorizontal size={15} aria-hidden />
          </IconButton>
          {filters > 0 && <span className="cx-dot-badge" aria-label={`${filters} filtros ativos`} />}
        </span>
      )}
    >
      {() => (
        <div className="cx-options">
          <MenuLabel>Mostrar</MenuLabel>
          <MenuItem trailing={<><span>{hostLabel}</span><ChevronRight size={14} /></>} onSelect={() => toggle('hosts')}>
            Hosts
          </MenuItem>
          {panel === 'hosts' && (
            <div className="cx-submenu" role="group" aria-label="Hosts">
              <MenuItem role="menuitemradio" checked={options.host === null} trailing={options.host === null ? <Check size={14} /> : null} onSelect={() => onChange({ ...options, host: null })}>Todos os hosts</MenuItem>
              <MenuItem role="menuitemradio" checked={options.host === 'local'} trailing={options.host === 'local' ? <Check size={14} /> : null} onSelect={() => onChange({ ...options, host: 'local' })}>Local</MenuItem>
              {sshConnections.map((connection) => (
                <MenuItem key={connection.id} role="menuitemradio" checked={options.host === connection.id} trailing={options.host === connection.id ? <Check size={14} /> : null} onSelect={() => onChange({ ...options, host: connection.id })}>
                  SSH · {connection.name}
                </MenuItem>
              ))}
            </div>
          )}
          <MenuItem trailing={<><span>{projectLabel}</span><ChevronRight size={14} /></>} onSelect={() => toggle('projects')}>
            Projetos
          </MenuItem>
          {panel === 'projects' && (
            <div className="cx-submenu" role="group" aria-label="Projetos">
              <MenuItem role="menuitemcheckbox" checked={options.projectIds === null} trailing={options.projectIds === null ? <Check size={14} /> : null} onSelect={() => onChange({ ...options, projectIds: null })}>Todos os projetos</MenuItem>
              {projects.map((project) => {
                const checked = options.projectIds?.includes(project.id) ?? false;
                return (
                  <MenuItem
                    key={project.id}
                    role="menuitemcheckbox"
                    checked={checked}
                    trailing={checked ? <Check size={14} /> : null}
                    onSelect={() => {
                      const current = options.projectIds ?? [];
                      const next = checked ? current.filter((id) => id !== project.id) : [...current, project.id];
                      onChange({ ...options, projectIds: next.length === 0 ? null : next });
                    }}
                  >
                    {project.name}
                  </MenuItem>
                );
              })}
            </div>
          )}

          <MenuSeparator />
          <MenuLabel>Agrupar por</MenuLabel>
          <div className="cx-segmented" role="radiogroup" aria-label="Agrupar por">
            {GROUPS.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={options.groupBy === value} data-active={options.groupBy === value || undefined} onClick={() => onChange({ ...options, groupBy: value })}>
                {label}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={false} disabled title="Indisponível: a Cactos ainda não associa Pull Requests a cada worktree." className="cx-segmented-disabled">
              PR
            </button>
          </div>

          <MenuSeparator />
          <MenuItem trailing={<><span>{SORTS.find(([value]) => value === options.sortBy)?.[1]}</span><ChevronRight size={14} /></>} onSelect={() => toggle('sort')}>Ordenar por</MenuItem>
          {panel === 'sort' && (
            <div className="cx-submenu" role="group" aria-label="Ordenar por">
              {SORTS.map(([value, label]) => (
                <MenuItem key={value} role="menuitemradio" checked={options.sortBy === value} trailing={options.sortBy === value ? <Check size={14} /> : null} onSelect={() => onChange({ ...options, sortBy: value })}>{label}</MenuItem>
              ))}
            </div>
          )}
          <MenuItem trailing={<><span>{ORDERS.find(([value]) => value === options.projectOrder)?.[1]}</span><ChevronRight size={14} /></>} onSelect={() => toggle('order')}>Ordem do projeto</MenuItem>
          {panel === 'order' && (
            <div className="cx-submenu" role="group" aria-label="Ordem do projeto">
              {ORDERS.map(([value, label]) => (
                <MenuItem key={value} role="menuitemradio" checked={options.projectOrder === value} trailing={options.projectOrder === value ? <Check size={14} /> : null} onSelect={() => onChange({ ...options, projectOrder: value })}>{label}</MenuItem>
              ))}
            </div>
          )}
          <MenuLabel>Layout do cartão</MenuLabel>
          <div className="cx-segmented" role="radiogroup" aria-label="Layout do cartão">
            {([['compact', 'Compacto'], ['detailed', 'Detalhado']] as const).map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={options.layout === value} data-active={options.layout === value || undefined} onClick={() => onChange({ ...options, layout: value })}>{label}</button>
            ))}
          </div>
          <MenuItem trailing={<><span>{options.properties.length}</span><ChevronRight size={14} /></>} onSelect={() => toggle('properties')}>Mostrar propriedades</MenuItem>
          {panel === 'properties' && (
            <div className="cx-submenu" role="group" aria-label="Propriedades visíveis">
              {ALL_PROPERTIES.map((property) => {
                const checked = options.properties.includes(property);
                return (
                  <MenuItem key={property} role="menuitemcheckbox" checked={checked} trailing={checked ? <Check size={14} /> : null} onSelect={() => onChange({ ...options, properties: checked ? options.properties.filter((item) => item !== property) : ALL_PROPERTIES.filter((item) => item === property || options.properties.includes(item)) })}>
                    {PROPERTY_LABEL[property]}
                  </MenuItem>
                );
              })}
            </div>
          )}

          <MenuSeparator />
          <MenuLabel>Filtros</MenuLabel>
          <MenuItem role="menuitemcheckbox" checked={options.hideDefaultBranch} icon={<GitBranch size={14} />} trailing={<span className="cx-switch" data-on={options.hideDefaultBranch || undefined} />} onSelect={() => onChange({ ...options, hideDefaultBranch: !options.hideDefaultBranch })}>
            Ocultar branch padrão
          </MenuItem>
          <MenuItem role="menuitemcheckbox" checked={options.hideDetachedHead} icon={<GitCommitHorizontal size={14} />} trailing={<span className="cx-switch" data-on={options.hideDetachedHead || undefined} />} onSelect={() => onChange({ ...options, hideDetachedHead: !options.hideDetachedHead })}>
            Ocultar HEAD desanexado
          </MenuItem>
          <Unavailable icon={<Moon size={14} />} label="Ocultar em suspensão" reason="A Cactos não suspende worktrees." />
          <Unavailable icon={<CalendarClock size={14} />} label="Ocultar criados por automação" reason="A origem de criação do worktree não é registrada." />
          <Unavailable icon={<SquareTerminal size={14} />} label="Ocultar criados por CLI" reason="A origem de criação do worktree não é registrada." />
          <Unavailable icon={<MonitorSmartphone size={14} />} label="Ocultar de outros clientes" reason="Não há sincronização entre clientes." />
          <MenuSeparator />
          <MenuItem icon={<FilterX size={14} />} disabled={filters === 0} onSelect={() => onChange({ ...options, host: null, projectIds: null, hideDefaultBranch: false, hideDetachedHead: false })}>
            Limpar filtros
          </MenuItem>
        </div>
      )}
    </Menu>
  );
}
