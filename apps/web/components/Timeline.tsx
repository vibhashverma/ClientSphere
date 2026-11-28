'use client';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import { activitySchema } from '@/lib/schemas';
import { Button, Card, Empty, ErrorBanner, Field, Loading } from '@/components/ui';

interface Act { id: string; type: string; subject: string; owner_name: string; created_at: string; due_at: string | null; completed_at: string | null }

export function Timeline({ relatedType, relatedId }: { relatedType: string; relatedId: string }) {
  const qc = useQueryClient();
  const key = ['timeline', relatedType, relatedId];
  const q = useQuery({ queryKey: key, queryFn: () => api(`/activities?related_type=${relatedType}&related_id=${relatedId}`) });
  const [type, setType] = useState('note');
  const [subject, setSubject] = useState('');
  const [err, setErr] = useState('');
  const add = useMutation({ mutationFn: () => post('/activities', { type, subject, related_type: relatedType, related_id: relatedId }), onSuccess: () => { setSubject(''); qc.invalidateQueries({ queryKey: key }); } });
  function submit(e: FormEvent) {
    e.preventDefault();
    const p = activitySchema.safeParse({ type, subject });
    if (!p.success) { setErr(p.error.issues[0].message); return; }
    setErr(''); add.mutate();
  }
  return (
    <Card title="Activity timeline">
      <form onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-2" noValidate>
        <div><label htmlFor="at" className="mb-1 block text-sm font-medium">Type</label>
          <select id="at" value={type} onChange={(e) => setType(e.target.value)} className="rounded-md border px-2 py-1.5 text-sm">{['note', 'task', 'call', 'email', 'meeting'].map((t) => <option key={t}>{t}</option>)}</select></div>
        <div className="min-w-[14rem] flex-1"><Field label="Subject" value={subject} error={err} onChange={(e) => setSubject(e.target.value)} /></div>
        <Button type="submit" disabled={add.isPending} className="mb-3">Log activity</Button>
      </form>
      <ErrorBanner error={add.error} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBanner error={q.error} /> : q.data!.data.length === 0 ? <Empty>No activity yet.</Empty> : (
        <ol className="space-y-2">
          {q.data!.data.map((a: Act) => (
            <li key={a.id} className="rounded border-l-4 border-brand-600 bg-slate-50 p-2 text-sm">
              <span className="mr-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs uppercase">{a.type}</span><strong>{a.subject}</strong>
              <div className="text-xs text-slate-500">{a.owner_name} · {new Date(a.created_at).toLocaleString()}{a.completed_at ? ' · done' : ''}</div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
