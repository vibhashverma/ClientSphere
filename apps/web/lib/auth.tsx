'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, post, refresh, setToken } from './api';

export type Role = 'sales_rep' | 'sales_manager' | 'marketing' | 'support' | 'admin';
export interface User { id: string; email: string; full_name: string; role: Role; organization_id: string }
interface AuthCtx { user: User | null; loading: boolean; login: (o: string, e: string, p: string) => Promise<void>; logout: () => Promise<void> }
const Ctx = createContext<AuthCtx>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      if (await refresh()) setUser((await api<User>('/auth/me')).data);
      setLoading(false);
    })();
  }, []);
  const login = async (organization: string, email: string, password: string) => {
    const r = await post('/auth/login', { organization, email, password });
    setToken(r.data.access_token); setUser(r.data.user);
  };
  const logout = async () => { await post('/auth/logout'); setToken(null); setUser(null); };
  return <Ctx.Provider value={{ user, loading, login, logout }}>{children}</Ctx.Provider>;
}

// Navigation is a convenience only; the API enforces every permission.
export const NAV: Record<Role, { href: string; label: string }[]> = {
  sales_rep: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/leads', label: 'Leads' }, { href: '/contacts', label: 'Contacts' }, { href: '/opportunities', label: 'Pipeline' }, { href: '/analytics', label: 'Forecast' }],
  sales_manager: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/leads', label: 'Leads' }, { href: '/contacts', label: 'Contacts' }, { href: '/opportunities', label: 'Pipeline' }, { href: '/analytics', label: 'Forecast' }],
  marketing: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/leads', label: 'Leads' }, { href: '/contacts', label: 'Contacts' }, { href: '/imports', label: 'Import' }],
  support: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/contacts', label: 'Contacts' }],
  admin: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/leads', label: 'Leads' }, { href: '/contacts', label: 'Contacts' }, { href: '/opportunities', label: 'Pipeline' }, { href: '/analytics', label: 'Forecast' }, { href: '/imports', label: 'Import' }, { href: '/admin/automation', label: 'Automation' }, { href: '/admin/integrations', label: 'Integrations' }, { href: '/admin/audit', label: 'Audit' }],
};
