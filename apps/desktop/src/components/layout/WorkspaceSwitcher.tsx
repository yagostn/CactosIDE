import { useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Building2, Check, ChevronDown, Pencil, Plus, Trash2, User } from 'lucide-react';
import { CactosAuthContext } from '../AuthGate';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../shared/Menu';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';
import {
  activeTenant,
  createLocalWorkspace,
  deleteLocalWorkspace,
  fetchRemoteWorkspaces,
  listTenants,
  PERSONAL_TENANT,
  renameLocalWorkspace,
  setActiveTenant,
  syncOrganizationPolicies,
  syncTenants,
  type RemoteWorkspace,
  type Tenant,
} from '../../lib/tenancy';
import { useTenancyStore } from '../../stores/tenancy-store';
import { askConfirm } from '../shared/dialogs';

/**
 * Seletor de Workspace da sidebar (ou do header com a sidebar recolhida).
 * Sem login Cactos, o Pessoal e os espaços locais continuam disponíveis sem chamadas de rede.
 * Trocar de Workspace não encerra terminais, processos nem agentes: só muda o que é listado.
 */
/** Rótulo discreto do tipo de espaço: Pessoal, Local (neste computador) ou Equipe (organização). */
export const tenantTag = (tenant: Pick<Tenant, 'id' | 'kind'>): string =>
  tenant.kind === 'organization'
    ? 'Equipe'
    : tenant.id === PERSONAL_TENANT.id
      ? 'Pessoal'
      : 'Local';

/**
 * `variant="home"` mostra o mesmo seletor na Home (sem sidebar): gatilho maior, menu agrupado em "Seus espaços" e "Equipes" e
 * o item "Criar espaço de trabalho". A lógica (sincronização, troca, persistência, criação) é a mesma da sidebar.
 */
export function WorkspaceSwitcher({ variant = 'sidebar' }: { variant?: 'sidebar' | 'home' } = {}) {
  const user = useContext(CactosAuthContext);
  const { active, tenants, set, bump } = useTenancyStore();
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Tenant | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [spaceName, setSpaceName] = useState('');
  const signedIn = Boolean(user);
  const switching = useRef(false);
  const home = variant === 'home';

  const refresh = useCallback(async () => {
    let remote: RemoteWorkspace[];
    try {
      remote = await fetchRemoteWorkspaces(signedIn);
      setError(null);
    } catch (caught) {
      // API fora do ar: mantém o último conjunto conhecido em vez de apagar o acesso.
      const message = caught instanceof Error ? caught.message : 'Falha ao sincronizar Workspaces.';
      setError(message.startsWith('Este servidor ainda não oferece organizações') ? null : message);
      const [current, all] = await Promise.all([activeTenant(), listTenants()]);
      set(current, all);
      return;
    }
    const before = useTenancyStore.getState().active?.id;
    const all = await syncTenants(remote);
    await syncOrganizationPolicies(remote);
    const current = await activeTenant();
    set(current, all);
    if (before && before !== current.id) bump();
  }, [signedIn, set, bump]);

  useEffect(() => {
    void refresh().catch(() => undefined);
    // Reconfirma papéis na API a cada minuto e ao voltar o foco: rebaixamento/remoção chega ao desktop em minutos.
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 60_000);
    const onFocus = () => void refresh().catch(() => undefined);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const choose = async (id: string) => {
    // Troca rápida: enquanto uma troca está em andamento, as demais são ignoradas (evita corrida entre backend e interface).
    if (id === active?.id || switching.current) return;
    switching.current = true;
    try {
      const next = await setActiveTenant(id);
      set(next, await listTenants());
      setError(null);
      bump();
    } finally {
      switching.current = false;
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (spaceName.trim().length < 2 || busy || (!creating && !editing)) return;
    setBusy(true);
    setFormError(null);
    try {
      if (editing) {
        await renameLocalWorkspace(editing.id, spaceName.trim());
        const [current, all] = await Promise.all([activeTenant(), listTenants()]);
        set(current, all);
        bump();
        setEditing(null);
      } else {
        const created = await createLocalWorkspace(spaceName.trim());
        await choose(created.id);
        setCreating(false);
      }
      setSpaceName('');
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'Não foi possível salvar o espaço.');
    } finally {
      setBusy(false);
    }
  };

  const removeLocal = async (tenant: Tenant) => {
    if (tenant.id === PERSONAL_TENANT.id || tenant.kind !== 'personal' || busy) return;
    const confirmed = await askConfirm({
      title: `Excluir espaço “${tenant.name}”?`,
      description:
        'Os projetos, configurações e histórico deste espaço serão removidos da IDE. As pastas e os arquivos no seu computador não serão apagados.',
      confirmLabel: 'Excluir espaço',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      await deleteLocalWorkspace(tenant.id);
      const [current, all] = await Promise.all([activeTenant(), listTenants()]);
      set(current, all);
      bump();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const shown = active ?? tenants[0];
  const teamSpaces = tenants.filter((tenant) => tenant.kind === 'organization');
  const renderItem = (tenant: Tenant, close: () => void) => {
    const local = tenant.kind === 'personal' && tenant.id !== PERSONAL_TENANT.id;
    const select = () => {
      close();
      void choose(tenant.id).catch((caught) =>
        setError(caught instanceof Error ? caught.message : 'Não foi possível trocar de espaço.'),
      );
    };
    return (
      <div className="cx-workspace-menu-row" key={tenant.id}>
        <MenuItem
          icon={tenant.kind === 'personal' ? <User size={14} /> : <Building2 size={14} />}
          trailing={tenant.id === shown?.id ? <Check size={13} aria-hidden /> : undefined}
          onSelect={select}
          title={tenant.name}
        >
          {tenant.name}
          {home && tenantTag(tenant) !== tenant.name && (
            <small className="cx-menu-tag">{tenantTag(tenant)}</small>
          )}
        </MenuItem>
        {local && (
          <span className="cx-workspace-menu-actions">
            <button
              type="button"
              role="menuitem"
              className="cx-workspace-menu-action"
              aria-label={`Editar espaço ${tenant.name}`}
              title={`Editar ${tenant.name}`}
              onClick={() => { close(); setSpaceName(tenant.name); setFormError(null); setEditing(tenant); }}
            ><Pencil size={13} aria-hidden /></button>
            <button
              type="button"
              role="menuitem"
              className="cx-workspace-menu-action cx-workspace-menu-action--danger"
              aria-label={`Excluir espaço ${tenant.name}`}
              title={`Excluir ${tenant.name}`}
              disabled={busy}
              onClick={() => { close(); void removeLocal(tenant); }}
            ><Trash2 size={13} aria-hidden /></button>
          </span>
        )}
      </div>
    );
  };
  return (
    <>
      <Menu
        label={home ? 'Espaço de trabalho' : 'Workspace'}
        width={home ? 300 : 240}
        trigger={({ open, toggle, ref, menuId }) => (
          <button
            ref={ref}
            type="button"
            className={
              home ? 'cx-workspace-switcher cx-workspace-switcher--home' : 'cx-workspace-switcher'
            }
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            title={error ?? `Workspace atual: ${shown?.name ?? 'Pessoal'}`}
            onClick={toggle}
          >
            {shown?.kind === 'organization' ? (
              <Building2 size={home ? 16 : 13} aria-hidden />
            ) : (
              <User size={home ? 16 : 13} aria-hidden />
            )}
            <span className="cx-truncate">{shown?.name ?? 'Pessoal'}</span>
            <ChevronDown size={home ? 14 : 12} aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <>
            {home && <MenuLabel>Seus espaços</MenuLabel>}
            {(tenants.length ? tenants : [PERSONAL_TENANT])
              .filter((tenant) => !home || tenant.kind !== 'organization')
              .map((tenant) => renderItem(tenant, close))}
            {home && teamSpaces.length > 0 && (
              <>
                <MenuSeparator />
                <MenuLabel>Equipes</MenuLabel>
                {teamSpaces.map((tenant) => renderItem(tenant, close))}
              </>
            )}
            <MenuSeparator />
            <MenuItem
              icon={home ? <Plus size={14} /> : <User size={14} />}
              onSelect={() => {
                close();
                setFormError(null);
                setCreating(true);
              }}
            >
              {home ? 'Criar espaço de trabalho' : 'Criar espaço local'}
            </MenuItem>
            {error && <small className="cx-menu-note">{error}</small>}
          </>
        )}
      </Menu>
      <Modal
        open={creating || editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
            setFormError(null);
          }
        }}
        title={
          editing ? 'Editar espaço local' : home ? 'Criar espaço de trabalho' : 'Criar espaço local'
        }
        width={420}
      >
        <form onSubmit={(event) => void create(event)}>
          <label htmlFor="space-name" className="cx-label">
            {editing ? 'Novo nome' : 'Nome'}
          </label>
          <input
            id="space-name"
            className="cx-input"
            value={spaceName}
            maxLength={80}
            autoFocus
            onChange={(event) => setSpaceName(event.target.value)}
          />
          <p className="cx-menu-note">
            {editing
              ? 'A alteração muda apenas o nome. Projetos e arquivos continuam no mesmo lugar.'
              : 'Este espaço fica neste computador e mantém seus projetos separados do Pessoal.'}
          </p>
          {formError && <p role="alert">{formError}</p>}
          <div className="cx-modal-footer">
            <Button variant="primary" type="submit" disabled={spaceName.trim().length < 2 || busy}>
              {editing ? 'Salvar alterações' : 'Criar'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
