import { useCallback, useContext, useEffect, useState, type FormEvent } from 'react';
import { Building2, Check, ChevronDown, User } from 'lucide-react';
import { CactosAuthContext } from '../AuthGate';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';
import {
  acceptInvite,
  activeTenant,
  createOrganization,
  fetchRemoteWorkspaces,
  listTenants,
  setActiveTenant,
  syncOrganizationPolicies,
  syncTenants,
  type RemoteWorkspace,
} from '../../lib/tenancy';
import { useTenancyStore } from '../../stores/tenancy-store';

/**
 * Seletor de Workspace no header. Sem login Cactos só existe o Pessoal e nenhuma chamada de rede é feita.
 * Trocar de Workspace não encerra terminais, processos nem agentes: só muda o que é listado.
 */
export function WorkspaceSwitcher() {
  const user = useContext(CactosAuthContext);
  const { active, tenants, set, bump } = useTenancyStore();
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [joining, setJoining] = useState(false);
  const [inviteToken, setInviteToken] = useState('');
  const signedIn = Boolean(user);

  const refresh = useCallback(async () => {
    let remote: RemoteWorkspace[];
    try {
      remote = await fetchRemoteWorkspaces(signedIn);
      setError(null);
    } catch (caught) {
      // API fora do ar: mantém o último conjunto conhecido em vez de apagar o acesso.
      setError(caught instanceof Error ? caught.message : 'Falha ao sincronizar Workspaces.');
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
    // Reconfirma papéis na API periodicamente e ao voltar o foco: rebaixamento/remoção chega ao desktop em minutos.
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 5 * 60_000);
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
    bump();
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!orgName.trim()) return;
    try {
      await createOrganization(orgName.trim());
      setCreating(false);
      setOrgName('');
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível criar a organização.');
    }
  };

  const join = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await acceptInvite(inviteToken);
      setJoining(false);
      setInviteToken('');
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Convite inválido ou expirado.');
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
            <span className="cx-truncate">{shown?.name ?? 'Pessoal'}</span>
            <ChevronDown size={12} aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <>
            {tenants.map((tenant) => (
              <MenuItem
                key={tenant.id}
                icon={tenant.kind === 'personal' ? <User size={14} /> : <Building2 size={14} />}
                trailing={tenant.id === shown?.id ? <Check size={13} aria-hidden /> : undefined}
                onSelect={() => {
                  close();
                  void choose(tenant.id);
                }}
              >
                {tenant.name}
              </MenuItem>
            ))}
            {signedIn && (
              <>
                <MenuSeparator />
                <MenuItem
                  onSelect={() => {
                    close();
                    setCreating(true);
                  }}
                >
                  Criar organização
                </MenuItem>
                <MenuItem
                  onSelect={() => {
                    close();
                    setJoining(true);
                  }}
                >
                  Entrar com convite
                </MenuItem>
              </>
            )}
            {error && <small className="cx-menu-note">{error}</small>}
          </>
        )}
      </Menu>
      <Modal open={creating} onOpenChange={setCreating} title="Criar organização" width={420}>
        <form onSubmit={(event) => void create(event)}>
          <label htmlFor="org-name" className="cx-label">
            Nome
          </label>
          <input
            id="org-name"
            className="cx-input"
            value={orgName}
            maxLength={80}
            autoFocus
            onChange={(event) => setOrgName(event.target.value)}
          />
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={orgName.trim().length < 2}>
            Criar
          </Button>
        </form>
      </Modal>
      <Modal open={joining} onOpenChange={setJoining} title="Entrar com convite" width={420}>
        <form onSubmit={(event) => void join(event)}>
          <label htmlFor="invite-token" className="cx-label">
            Código do convite
          </label>
          <input
            id="invite-token"
            className="cx-input"
            value={inviteToken}
            autoFocus
            autoComplete="off"
            onChange={(event) => setInviteToken(event.target.value)}
          />
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={inviteToken.trim().length < 8}>
            Entrar
          </Button>
        </form>
      </Modal>
    </>
  );
}
