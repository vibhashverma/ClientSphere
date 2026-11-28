'use client';
import { use } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Timeline } from '@/components/Timeline';
import { Card, Empty, ErrorBanner, Loading } from '@/components/ui';

export default function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const company = useQuery({ queryKey: ['company', id], queryFn: () => api(`/companies/${id}`) });
  const contacts = useQuery({ queryKey: ['company-contacts', id], queryFn: () => api(`/companies/${id}/contacts`) });
  if (company.isLoading) return <Loading />;
  if (company.error) return <ErrorBanner error={company.error} />;
  const c = company.data!.data;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{c.name}</h1>
      <Card title="Profile"><p className="text-sm">Domain: {c.domain ?? '—'} · Industry: {c.industry ?? '—'}</p></Card>
      <Card title="Contacts at this company">
        {contacts.isLoading ? <Loading /> : contacts.data!.data.length === 0 ? <Empty>No visible contacts.</Empty> : (
          <ul className="divide-y">{contacts.data!.data.map((x: { id: string; first_name: string; last_name: string; role_title: string | null; is_primary: boolean }) => (
            <li key={x.id} className="py-2 text-sm"><Link className="text-brand-600 underline" href={`/contacts/${x.id}`}>{x.first_name} {x.last_name}</Link> {x.role_title && <span className="text-slate-500">— {x.role_title}</span>}</li>
          ))}</ul>
        )}
      </Card>
      <Timeline relatedType="company" relatedId={id} />
    </div>
  );
}
