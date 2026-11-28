'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import { Card, Empty, ErrorBanner, Loading } from '@/components/ui';

interface Stage { id: string; name: string; position: number; probability: number }
interface Opp { id: string; name: string; stage_id: string; amount?: string; version: number }

export default function Kanban() {
  const qc = useQueryClient();
  const [notice, setNotice] = useState('');
  const pipelines = useQuery({ queryKey: ['pipelines'], queryFn: () => api('/pipelines') });
  const opps = useQuery({ queryKey: ['opps', 'all'], queryFn: () => api('/opportunities?page_size=100') });
  const move = useMutation({
    mutationFn: ({ o, to }: { o: Opp; to: string }) => post(`/opportunities/${o.id}/transition`, { to_stage_id: to, version: o.version }),
    onSuccess: () => { setNotice('Stage updated.'); },
    onError: () => setNotice(''),
    onSettled: () => qc.invalidateQueries({ queryKey: ['opps'] }),
  });
  if (pipelines.isLoading || opps.isLoading) return <Loading />;
  if (pipelines.error || opps.error) return <ErrorBanner error={pipelines.error ?? opps.error} />;
  const pipe = pipelines.data!.data[0];
  const stages: Stage[] = pipe.stages;
  const items: Opp[] = opps.data!.data;
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold">Pipeline: {pipe.name}</h1>
      <p className="text-sm text-slate-600">Drag a card to another column, or use the “Move to” menu on each card (keyboard friendly). The server decides which moves are allowed.</p>
      <div role="status" className="min-h-6 text-sm text-green-700">{notice}</div>
      <ErrorBanner error={move.error} />
      {items.length === 0 ? <Empty>No opportunities visible to you.</Empty> : null}
      <div className="flex gap-3 overflow-x-auto pb-4">
        {stages.map((s) => (
          <section key={s.id} aria-label={`${s.name} column`} data-testid={`col-${s.name}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { const o = items.find((x) => x.id === e.dataTransfer.getData('text/plain')); if (o && o.stage_id !== s.id) move.mutate({ o, to: s.id }); }}
            className="w-64 shrink-0 rounded-lg bg-slate-100 p-2">
            <h2 className="mb-2 text-sm font-semibold">{s.name} <span className="font-normal text-slate-500">({items.filter((o) => o.stage_id === s.id).length})</span></h2>
            <div className="space-y-2">
              {items.filter((o) => o.stage_id === s.id).map((o) => (
                <Card key={o.id}>
                  <div draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', o.id)} className="cursor-grab">
                    <Link href={`/opportunities/${o.id}`} className="text-sm font-medium text-brand-600 underline">{o.name}</Link>
                    {o.amount !== undefined && <p className="text-xs text-slate-600">${o.amount}</p>}
                  </div>
                  <label className="mt-2 block text-xs">Move to
                    <select className="ml-1 rounded border px-1 py-0.5" value={o.stage_id} onChange={(e) => move.mutate({ o, to: e.target.value })}>
                      {stages.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </label>
                </Card>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
