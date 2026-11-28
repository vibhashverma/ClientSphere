'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import { Button, Card, Empty, ErrorBanner, Loading } from '@/components/ui';

interface Exec { id: string; rule_name: string; entity: string; depth: number; state: string; attempts: number; last_error: string | null; created_at: string }

export default function AutomationAdmin() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api('/automation/rules') });
  const execs = useQuery({ queryKey: ['execs'], queryFn: () => api('/automation/executions'), refetchInterval: 5000 });
  const requeue = useMutation({ mutationFn: (id: string) => post(`/automation/executions/${id}/requeue`), onSuccess: () => qc.invalidateQueries({ queryKey: ['execs'] }) });
  const create = useMutation({
    mutationFn: () => post('/automation/rules', { name: 'Follow up new web leads', trigger_event: 'lead.created', conditions: [{ field: 'source', op: 'eq', value: 'web_form' }], actions: [{ type: 'create_task', subject: 'Call the new lead', due_in_days: 1 }, { type: 'wait', minutes: 1440 }, { type: 'notify', message: 'Follow-up reminder: web lead' }] }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Workflow automation</h1>
      <Card title="Rules" actions={<Button onClick={() => create.mutate()} disabled={create.isPending}>Add sample rule</Button>}>
        <ErrorBanner error={create.error} />
        {rules.isLoading ? <Loading /> : rules.data!.data.length === 0 ? <Empty>No rules yet.</Empty> : (
          <ul className="divide-y text-sm">{rules.data!.data.map((r: { id: string; name: string; trigger_event: string; actions: { type: string }[]; is_active: boolean }) => (
            <li key={r.id} className="py-2"><strong>{r.name}</strong> — on <code>{r.trigger_event}</code> → {r.actions.map((a) => a.type).join(', ')} {r.is_active ? '' : '(inactive)'}</li>
          ))}</ul>
        )}
      </Card>
      <Card title="Execution history">
        <ErrorBanner error={requeue.error} />
        {execs.isLoading ? <Loading /> : execs.data!.data.length === 0 ? <Empty>No executions.</Empty> : (
          <table className="w-full text-left text-sm"><caption className="sr-only">Executions</caption>
            <thead><tr className="text-slate-500"><th scope="col">Rule</th><th scope="col">State</th><th scope="col">Depth</th><th scope="col">Attempts</th><th scope="col">Note</th><th scope="col"></th></tr></thead>
            <tbody>{execs.data!.data.map((e: Exec) => (
              <tr key={e.id} className="border-t"><td>{e.rule_name}</td><td><span className={`rounded px-1.5 text-xs ${e.state === 'succeeded' ? 'bg-green-100' : e.state === 'dead' || e.state === 'failed' ? 'bg-red-100' : 'bg-slate-200'}`}>{e.state}</span></td><td>{e.depth}</td><td>{e.attempts}</td><td className="text-xs">{e.last_error}</td>
                <td>{(e.state === 'dead' || e.state === 'failed') && <Button variant="ghost" onClick={() => requeue.mutate(e.id)}>Requeue</Button>}</td></tr>
            ))}</tbody></table>
        )}
      </Card>
    </div>
  );
}

