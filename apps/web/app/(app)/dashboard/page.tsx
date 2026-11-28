'use client';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { api, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Empty, ErrorBanner, Loading } from '@/components/ui';

export default function Dashboard() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const tasks = useQuery({ queryKey: ['tasks'], queryFn: () => api('/activities/mine') });
  const leads = useQuery({ queryKey: ['leads', 'count'], queryFn: () => api('/leads?page_size=1') });
  const opps = useQuery({ queryKey: ['opps', 'count'], queryFn: () => api('/opportunities?page_size=1') });
  const done = useMutation({ mutationFn: (id: string) => post(`/activities/${id}/complete`), onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }) });
  const role = user!.role;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Welcome, {user!.full_name}</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="Visible leads"><p className="text-3xl font-bold" data-testid="lead-count">{leads.data?.meta.total ?? '…'}</p></Card>
        <Card title="Visible opportunities"><p className="text-3xl font-bold" data-testid="opp-count">{opps.data?.meta.total ?? '…'}</p>{role === 'support' && <p className="text-xs text-slate-500">Support users cannot see opportunities.</p>}</Card>
        <Card title="Open tasks"><p className="text-3xl font-bold">{tasks.data?.data.length ?? '…'}</p></Card>
      </div>
      <Card title="My tasks and follow-ups">
        {tasks.isLoading ? <Loading /> : tasks.error ? <ErrorBanner error={tasks.error} /> : tasks.data!.data.length === 0 ? <Empty>No open tasks.</Empty> : (
          <ul className="divide-y">
            {tasks.data!.data.map((t: { id: string; subject: string; due_at: string | null; related_type: string; related_id: string }) => (
              <li key={t.id} className="flex items-center justify-between py-2 text-sm">
                <span><Link className="text-brand-600 underline" href={`/${t.related_type === 'opportunity' ? 'opportunities' : t.related_type + 's'}/${t.related_id}`}>{t.subject}</Link>{t.due_at && <span className="ml-2 text-slate-500">due {new Date(t.due_at).toLocaleDateString()}</span>}</span>
                <Button variant="ghost" onClick={() => done.mutate(t.id)}>Complete</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
