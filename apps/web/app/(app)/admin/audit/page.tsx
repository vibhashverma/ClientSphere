'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Card, Empty, ErrorBanner, Loading } from '@/components/ui';

export default function Audit() {
  const audit = useQuery({ queryKey: ['audit'], queryFn: () => api('/admin/audit-logs?page_size=30') });
  const sens = useQuery({ queryKey: ['sensitive'], queryFn: () => api('/admin/sensitive-access-logs?page_size=30') });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Audit</h1>
      <Card title="Sensitive data access (who saw phone numbers / deal amounts)">
        {sens.isLoading ? <Loading /> : sens.error ? <ErrorBanner error={sens.error} /> : sens.data!.data.length === 0 ? <Empty>No sensitive access recorded.</Empty> : (
          <table className="w-full text-left text-sm"><caption className="sr-only">Sensitive access</caption><thead><tr className="text-slate-500"><th scope="col">When</th><th scope="col">User</th><th scope="col">Entity</th><th scope="col">Fields</th><th scope="col">Channel</th></tr></thead>
            <tbody>{sens.data!.data.map((l: { id: number; created_at: string; actor_name: string; entity: string; fields: string[]; channel: string }) => <tr key={l.id} className="border-t"><td>{new Date(l.created_at).toLocaleString()}</td><td>{l.actor_name}</td><td>{l.entity}</td><td>{l.fields.join(', ')}</td><td>{l.channel}</td></tr>)}</tbody></table>
        )}
      </Card>
      <Card title="Change history">
        {audit.isLoading ? <Loading /> : audit.error ? <ErrorBanner error={audit.error} /> : (
          <table className="w-full text-left text-sm"><caption className="sr-only">Changes</caption><thead><tr className="text-slate-500"><th scope="col">When</th><th scope="col">Entity</th><th scope="col">Action</th><th scope="col">Request</th></tr></thead>
            <tbody>{audit.data!.data.map((l: { id: number; created_at: string; entity: string; action: string; request_id: string }) => <tr key={l.id} className="border-t"><td>{new Date(l.created_at).toLocaleString()}</td><td>{l.entity}</td><td>{l.action}</td><td className="text-xs">{l.request_id?.slice(0, 8)}</td></tr>)}</tbody></table>
        )}
      </Card>
    </div>
  );
}
