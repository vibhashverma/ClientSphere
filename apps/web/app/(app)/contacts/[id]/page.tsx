'use client';
import { use, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, del, patch, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Timeline } from '@/components/Timeline';
import { Button, Card, Empty, ErrorBanner, Field, Loading, Success } from '@/components/ui';

interface Company { id: string; name: string; role_title: string | null; is_primary: boolean }

export default function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const qc = useQueryClient();
  const contact = useQuery({ queryKey: ['contact', id], queryFn: () => api(`/contacts/${id}`) });
  const companies = useQuery({ queryKey: ['contact-companies', id], queryFn: () => api(`/contacts/${id}/companies`) });
  const [title, setTitle] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => patch(`/contacts/${id}`, { title, version: contact.data!.data.version }),
    onSuccess: () => { setSaved(true); setTitle(null); qc.invalidateQueries({ queryKey: ['contact', id] }); },
  });
  const unlink = useMutation({ mutationFn: (cid: string) => del(`/contacts/${id}/companies/${cid}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['contact-companies', id] }) });
  const makePrimary = useMutation({ mutationFn: (cid: string) => post(`/contacts/${id}/companies`, { company_id: cid, is_primary: true }), onSuccess: () => qc.invalidateQueries({ queryKey: ['contact-companies', id] }) });

  if (contact.isLoading) return <Loading />;
  if (contact.error) return <ErrorBanner error={contact.error} />;
  const c = contact.data!.data;
  const conflict = save.error instanceof ApiError && save.error.code === 'version_conflict';
  const canWrite = user!.role !== 'support';
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{c.first_name} {c.last_name}</h1>
      <Card title="Profile">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-slate-500">Email</dt><dd>{c.email ?? '—'}</dd></div>
          {'phone' in c && <div><dt className="text-slate-500">Phone</dt><dd>{c.phone ?? '—'}</dd></div>}
          {'personal_phone' in c && <div><dt className="text-slate-500">Personal phone</dt><dd>{c.personal_phone ?? '—'}</dd></div>}
          <div><dt className="text-slate-500">Title</dt><dd>{c.title ?? '—'}</dd></div>
        </dl>
        {!('personal_phone' in c) && <p className="mt-2 text-xs text-slate-500">Some fields are hidden for your role.</p>}
        {canWrite && (
          <form className="mt-4 max-w-sm" onSubmit={(e) => { e.preventDefault(); setSaved(false); save.mutate(); }}>
            <Field label="Edit title" value={title ?? c.title ?? ''} onChange={(e) => setTitle(e.target.value)} />
            <Button type="submit" disabled={title === null || save.isPending}>Save</Button>
          </form>
        )}
        {saved && <Success>Saved.</Success>}
        {conflict ? (
          <div role="alert" className="my-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
            Someone else changed this contact. <Button variant="ghost" onClick={() => { save.reset(); setTitle(null); contact.refetch(); }}>Reload latest</Button>
          </div>
        ) : <ErrorBanner error={save.error} />}
      </Card>
      <Card title="Companies (relationship view)">
        {companies.isLoading ? <Loading /> : companies.data!.data.length === 0 ? <Empty>Not linked to any company you can see.</Empty> : (
          <ul className="divide-y">
            {companies.data!.data.map((co: Company) => (
              <li key={co.id} className="flex items-center justify-between py-2 text-sm">
                <span><Link className="text-brand-600 underline" href={`/companies/${co.id}`}>{co.name}</Link> {co.role_title && <span className="text-slate-500">— {co.role_title}</span>} {co.is_primary && <span className="ml-1 rounded bg-green-100 px-1.5 text-xs text-green-800">primary</span>}</span>
                {canWrite && <span className="space-x-2">{!co.is_primary && <Button variant="ghost" onClick={() => makePrimary.mutate(co.id)}>Make primary</Button>}<Button variant="ghost" onClick={() => unlink.mutate(co.id)}>Unlink</Button></span>}
              </li>
            ))}
          </ul>
        )}
        <ErrorBanner error={unlink.error ?? makePrimary.error} />
      </Card>
      <Timeline relatedType="contact" relatedId={id} />
    </div>
  );
}
