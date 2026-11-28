'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Empty, ErrorBanner, Loading, Pager, Success } from '@/components/ui';

interface Lead { id: string; first_name: string; last_name: string; email: string | null; company_name: string | null; status: string; score: number; owner_id: string; version: number }

export default function Leads() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [msg, setMsg] = useState('');
  const list = useQuery({ queryKey: ['leads', page, q, status], queryFn: () => api(`/leads?page=${page}&page_size=10&q=${encodeURIComponent(q)}${status ? `&status=${status}` : ''}`) });
  const pipelines = useQuery({ queryKey: ['pipelines'], queryFn: () => api('/pipelines'), enabled: ['sales_rep', 'sales_manager', 'admin'].includes(user!.role) });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api('/admin/users'), enabled: ['sales_manager', 'admin'].includes(user!.role) });
  const convert = useMutation({
    mutationFn: (l: Lead) => post(`/leads/${l.id}/convert`, { version: l.version, opportunity: { name: `${l.company_name ?? l.last_name} opportunity`, pipeline_id: pipelines.data!.data[0].id, amount: '0' } }),
    onSuccess: () => { setMsg('Lead converted to contact, company and opportunity.'); qc.invalidateQueries({ queryKey: ['leads'] }); },
  });
  const assign = useMutation({
    mutationFn: ({ l, owner }: { l: Lead; owner: string }) => post(`/leads/${l.id}/assign`, { owner_id: owner, version: l.version }),
    onSuccess: () => { setMsg('Lead reassigned.'); qc.invalidateQueries({ queryKey: ['leads'] }); },
  });
  const canConvert = ['sales_rep', 'sales_manager', 'admin'].includes(user!.role);
  const canAssign = ['sales_manager', 'admin'].includes(user!.role);
  const sellers = (users.data?.data ?? []).filter((u: { role: string }) => ['sales_rep', 'sales_manager'].includes(u.role));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Leads</h1>
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="q">Search leads</label>
          <input id="q" className="rounded-md border px-3 py-1.5 text-sm" placeholder="Search name, email, company" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <label className="sr-only" htmlFor="st">Status</label>
          <select id="st" className="rounded-md border px-2 py-1.5 text-sm" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>{['new', 'working', 'qualified', 'converted', 'disqualified'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        {msg && <Success>{msg}</Success>}
        <ErrorBanner error={convert.error ?? assign.error} />
        {list.isLoading ? <Loading /> : list.error ? <ErrorBanner error={list.error} /> : list.data!.data.length === 0 ? <Empty>No leads match.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Leads</caption>
              <thead><tr className="border-b text-slate-500"><th scope="col" className="py-2">Name</th><th scope="col">Company</th><th scope="col">Status</th><th scope="col">Score</th><th scope="col">Actions</th></tr></thead>
              <tbody>
                {list.data!.data.map((l: Lead) => (
                  <tr key={l.id} className="border-b">
                    <td className="py-2">{l.first_name} {l.last_name}<div className="text-xs text-slate-500">{l.email}</div></td>
                    <td>{l.company_name}</td><td>{l.status}</td><td>{l.score}</td>
                    <td className="space-x-2 py-2">
                      {canConvert && l.status !== 'converted' && <Button variant="ghost" disabled={convert.isPending || !pipelines.data} onClick={() => convert.mutate(l)}>Convert</Button>}
                      {canAssign && l.status !== 'converted' && (
                        <select aria-label={`Assign ${l.first_name} ${l.last_name}`} className="rounded-md border px-2 py-1 text-xs" value="" onChange={(e) => e.target.value && assign.mutate({ l, owner: e.target.value })}>
                          <option value="">Assign to…</option>{sellers.map((u: { id: string; full_name: string }) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                        </select>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} total={list.data!.meta.total} size={10} onPage={setPage} />
          </div>
        )}
      </Card>
    </div>
  );
}
