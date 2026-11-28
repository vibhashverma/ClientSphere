'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import { contactSchema } from '@/lib/schemas';
import { Button, Card, Empty, ErrorBanner, Field, Loading, Pager } from '@/components/ui';

export default function Contacts() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ first_name: '', last_name: '', email: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const list = useQuery({ queryKey: ['contacts', page, q], queryFn: () => api(`/contacts?page=${page}&page_size=10&q=${encodeURIComponent(q)}`) });
  const create = useMutation({
    mutationFn: () => post('/contacts', { ...form, email: form.email || undefined }),
    onSuccess: () => { setForm({ first_name: '', last_name: '', email: '' }); qc.invalidateQueries({ queryKey: ['contacts'] }); },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const p = contactSchema.safeParse(form);
    if (!p.success) { setErrs(Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message]))); return; }
    setErrs({}); create.mutate();
  }
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Contacts</h1>
      <Card title="Contacts">
        <label className="sr-only" htmlFor="cq">Search contacts</label>
        <input id="cq" className="mb-3 rounded-md border px-3 py-1.5 text-sm" placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        {list.isLoading ? <Loading /> : list.error ? <ErrorBanner error={list.error} /> : list.data!.data.length === 0 ? <Empty>No contacts found.</Empty> : (
          <>
            <ul className="divide-y">
              {list.data!.data.map((c: { id: string; first_name: string; last_name: string; email: string | null }) => (
                <li key={c.id} className="py-2 text-sm"><Link className="font-medium text-brand-600 underline" href={`/contacts/${c.id}`}>{c.first_name} {c.last_name}</Link><span className="ml-2 text-slate-500">{c.email}</span></li>
              ))}
            </ul>
            <Pager page={page} total={list.data!.meta.total} size={10} onPage={setPage} />
          </>
        )}
      </Card>
      <Card title="New contact">
        <form onSubmit={submit} noValidate className="max-w-sm">
          <Field label="First name" value={form.first_name} error={errs.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
          <Field label="Last name" value={form.last_name} error={errs.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
          <Field label="Email" type="email" value={form.email} error={errs.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <ErrorBanner error={create.error} />
          <Button type="submit" disabled={create.isPending}>Create contact</Button>
        </form>
      </Card>
    </div>
  );
}
