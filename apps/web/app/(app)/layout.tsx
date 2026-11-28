'use client';
import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { NAV, useAuth } from '@/lib/auth';
import { Button, Loading } from '@/components/ui';

export default function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => { if (!loading && !user) router.replace('/login'); }, [loading, user, router]);
  if (loading || !user) return <Loading />;
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b bg-slate-900 p-3 text-white md:min-h-screen md:w-56 md:border-b-0">
        <p className="mb-3 text-lg font-bold">ClientSphere</p>
        <nav aria-label="Main" className="flex flex-wrap gap-1 md:flex-col">
          {NAV[user.role].map((n) => (
            <Link key={n.href} href={n.href} aria-current={path.startsWith(n.href) ? 'page' : undefined}
              className={`rounded px-2 py-1.5 text-sm hover:bg-slate-700 ${path.startsWith(n.href) ? 'bg-slate-700 font-semibold' : ''}`}>{n.label}</Link>
          ))}
        </nav>
        <div className="mt-6 text-xs text-slate-300">
          <p data-testid="whoami">{user.full_name}</p><p className="capitalize">{user.role.replace('_', ' ')}</p>
          <Button variant="ghost" className="mt-2 !text-slate-900" onClick={async () => { await logout(); router.push('/login'); }}>Sign out</Button>
        </div>
      </aside>
      <main className="flex-1 p-4 md:p-6">{children}</main>
    </div>
  );
}
