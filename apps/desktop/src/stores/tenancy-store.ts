import { create } from 'zustand';
import type { Tenant } from '../lib/tenancy';

type TenancyStore = {
  active: Tenant | null;
  tenants: Tenant[];
  /** Muda a cada troca de Workspace; efeitos que listam dados por Workspace dependem dele. */
  revision: number;
  set: (active: Tenant, tenants: Tenant[]) => void;
  bump: () => void;
};

export const useTenancyStore = create<TenancyStore>((set) => ({
  active: null,
  tenants: [],
  revision: 0,
  set: (active, tenants) => set({ active, tenants }),
  bump: () => set((state) => ({ revision: state.revision + 1 })),
}));
