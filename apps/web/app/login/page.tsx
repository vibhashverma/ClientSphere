'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { loginSchema } from '@/lib/schemas';
import { useAuth } from '@/lib/auth';
import { Button, ErrorBanner, Field } from '@/components/ui';

export default function Login() {
  const { login } = useAuth();
  const router = useRouter();
  const [v, setV] = useState({ organization: 'acme', email: '', password: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null);
    const p = loginSchema.safeParse(v);
    if (!p.success) { setErrs(Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message]))); return; }
    setErrs({}); setBusy(true);
    try { await login(p.data.organization, p.data.email, p.data.password); router.push('/dashboard'); }
    catch (err) { setError(err); } finally { setBusy(false); }
  }
  return (
    <main className="mx-auto mt-20 max-w-sm rounded-lg border bg-white p-6 shadow-sm">
      <h1 className="mb-4 text-2xl font-semibold">Sign in to ClientSphere</h1>
      <form onSubmit={submit} noValidate>
        <Field label="Organization" value={v.organization} error={errs.organization} onChange={(e) => setV({ ...v, organization: e.target.value })} />
        <Field label="Email" type="email" autoComplete="username" value={v.email} error={errs.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
        <Field label="Password" type="password" autoComplete="current-password" value={v.password} error={errs.password} onChange={(e) => setV({ ...v, password: e.target.value })} />
        <ErrorBanner error={error} />
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <p className="mt-4 text-xs text-slate-500">Demo (synthetic data): raj@acme.test, maya@acme.test, mia@acme.test, sam@acme.test, admin@acme.test</p>
    </main>
  );
}
