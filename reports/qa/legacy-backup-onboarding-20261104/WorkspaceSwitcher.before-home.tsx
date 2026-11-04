import { useCallback, useContext, useEffect, useState, type FormEvent } from 'react';
import { Building2, Check, ChevronDown, User } from 'lucide-react';
import { CactosAuthContext } from '../AuthGate';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';
import {
  activeTenant,
  createLocalWorkspace,
  fetchRemoteWorkspaces,
  listTenants,
  PERSONAL_TENANT,
  setActiveTenant,
  syncOrganizationPolicies,
  syncTenants,
  type RemoteWorkspace,
} from '../../lib/tenancy';
import { useTenancyStore } from '../../stores/tenancy-store';

/**
 * Seletor de Workspace da sidebar (ou do header com a sidebar recolhida).
 * Sem login Cactos, o Pessoal e os espaços locais continuam disponíveis sem chamadas de rede.
 * Trocar de Workspace não encerra terminais, processos nem agentes: só muda o que é listado.
 */
export function WorkspaceSwitcher() {
  const user = useContext(CactosAuthContext);
  const { active, tenants, set, bump } = useTenancyStore();
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [spaceName, setSpaceName] = useState('');
  const signedIn = Boolean(user);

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
    if (id === active?.id) return;
    const next = await setActiveTenant(id);
    set(next, await listTenants());
    setError(null);
    bump();
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (spaceName.trim().length < 2 || busy || !creating) return;
    setBusy(true);
    setFormError(null);
    try {
      const created = await createLocalWorkspace(spaceName.trim());
      await choose(created.id);
      setCreating(false);
      setSpaceName('');
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'Não foi possível criar o espaço.');
    } finally {
      setBusy(false);
    }
  };

  const shown = active ?? tenants[0];
  return (
    <>
      <Menu
        label="Workspace"
        width={240}
        trigger={({ open, toggle, ref, menuId }) => (
          <button
            ref={ref}
            type="button"
            className="cx-workspace-switcher"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            title={error ?? `Workspace atual: ${shown?.name ?? 'Pessoal'}`}
            onClick={toggle}
          >
            {shown?.kind === 'organization' ? <Building2 size={13} aria-hidden /> : <User size={13} aria-hidden />}
            <span className="cx-truncate">{shown?.name ?? 'Pessoal'}</span>
            <ChevronDown size={12} aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <>
            {(tenants.length ? tenants : [PERSONAL_TENANT]).map((tenant) => (
              <MenuItem
                key={tenant.id}
                icon={tenant.kind === 'personal' ? <User size={14} /> : <Building2 size={14} />}
                trailing={tenant.id === shown?.id ? <Check size={13} aria-hidden /> : undefined}
                onSelect={() => {
                  close();
                  void choose(tenant.id).catch((caught) => setError(caught instanceof Error ? caught.message : 'Não foi possível trocar de espaço.'));
                }}
              >
                {tenant.name}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem
              icon={<User size={14} />}
              onSelect={() => { close(); setFormError(null); setCreating(true); }}
            >
              Criar espaço local
            </MenuItem>
            {error && <small className="cx-menu-note">{error}</small>}
          </>
        )}
      </Menu>
      <Modal open={creating} onOpenChange={(open) => { if (!open) { setCreating(false); setFormError(null); } }} title="Criar espaço local" width={420}>
        <form onSubmit={(event) => void create(event)}>
          <label htmlFor="space-name" className="cx-label">
            Nome
          </label>
          <input
            id="space-name"
            className="cx-input"
            value={spaceName}
            maxLength={80}
            autoFocus
            onChange={(event) => setSpaceName(event.target.value)}
          />
          <p className="cx-menu-note">Este espaço fica neste computador e mantém seus projetos separados do Pessoal.</p>
          {formError && <p role="alert">{formError}</p>}
          <Button type="submit" disabled={spaceName.trim().length < 2 || busy}>
            Criar
          </Button>
        </form>
      </Modal>
    </>
  );
}
