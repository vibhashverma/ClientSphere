'use client';
import { use } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, del, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Timeline } from '@/components/Timeline';
import { Button, Card, Empty, ErrorBanner, Loading } from '@/components/ui';

export default function OppPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const qc = useQueryClient();
  const opp = useQuery({ queryKey: ['opp', id], queryFn: () => api(`/opportunities/${id}`) });
  const team = useQuery({ queryKey: ['opp-team', id], queryFn: () => api(`/opportunities/${id}/team`) });
  const history = useQuery({ queryKey: ['opp-history', id], queryFn: () => api(`/opportunities/${id}/history`) });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api('/admin/users'), enabled: ['admin', 'sales_manager'].includes(user!.role) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['opp-team', id] });
  const add = useMutation({ mutationFn: (uid: string) => post(`/opportunities/${id}/team`, { user_id: uid }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (uid: string) => del(`/opportunities/${id}/team/${uid}`), onSuccess: refresh });
  if (opp.isLoading) return <Loading />;
  if (opp.error) return <ErrorBanner error={opp.error} />;
  const o = opp.data!.data;
  const canManage = o.owner_id === user!.id || ['admin', 'sales_manager'].includes(user!.role);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{o.name}</h1>
      <Card title="Summary"><p className="text-sm">Amount: {o.amount !== undefined ? `$${o.amount}` : 'hidden for your role'} · Expected close: {o.expected_close_date?.slice(0, 10) ?? '—'}</p></Card>
      <Card title="Opportunity team">
        {team.isLoading ? <Loading /> : team.data!.data.length === 0 ? <Empty>No collaborators.</Empty> : (
          <ul className="divide-y">{team.data!.data.map((m: { user_id: string; full_name: string; team_role: string }) => (
            <li key={m.user_id} className="flex items-center justify-between py-2 text-sm"><span>{m.full_name} <span className="text-slate-500">({m.team_role})</span></span>
              {canManage && <Button variant="ghost" onClick={() => remove.mutate(m.user_id)}>Remove</Button>}</li>
          ))}</ul>
        )}
        {canManage && users.data && (
          <div className="mt-3"><label className="mr-2 text-sm" htmlFor="addm">Add collaborator</label>
            <select id="addm" className="rounded border px-2 py-1 text-sm" value="" onChange={(e) => e.target.value && add.mutate(e.target.value)}>
              <option value="">Choose…</option>{users.data.data.filter((u: { role: string }) => u.role === 'sales_rep' || u.role === 'sales_manager').map((u: { id: string; full_name: string }) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select></div>
        )}
        <ErrorBanner error={add.error ?? remove.error} />
      </Card>
      <Card title="Stage history">
        <ol className="space-y-1 text-sm">{(history.data?.data ?? []).map((h: { id: number; from_stage: string | null; to_stage: string; changed_by_name: string; changed_at: string }) => (
          <li key={h.id}>{h.from_stage ?? 'created'} → <strong>{h.to_stage}</strong> <span className="text-slate-500">by {h.changed_by_name}, {new Date(h.changed_at).toLocaleString()}</span></li>
        ))}</ol>
      </Card>
      <Timeline relatedType="opportunity" relatedId={id} />
    </div>
  );
}
