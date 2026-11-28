'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, post } from '@/lib/api';
import { Button, Card, ErrorBanner, Loading, Success } from '@/components/ui';

const KINDS = ['lead_capture', 'telephony_mock', 'email_sandbox', 'calendar_sandbox'];

export default function Integrations() {
  const qc = useQueryClient();
  const [secret, setSecret] = useState<{ kind: string; secret: string } | null>(null);
  const list = useQuery({ queryKey: ['integrations'], queryFn: () => api('/integrations') });
  const setup = useMutation({ mutationFn: (k: string) => post(`/integrations/${k}/setup`), onSuccess: (r) => { setSecret(r.data.secret ? { kind: r.data.kind, secret: r.data.secret } : null); qc.invalidateQueries({ queryKey: ['integrations'] }); } });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Integrations</h1>
      <p className="text-sm text-amber-800">Email, calendar and telephony are SANDBOX/MOCK adapters. Only the lead-capture endpoint and webhook signature checks are real.</p>
      <ErrorBanner error={list.error ?? setup.error} />
      {secret && <Success>Secret for {secret.kind} (shown once): <code className="break-all">{secret.secret}</code></Success>}
      <Card>
        {list.isLoading ? <Loading /> : (
          <ul className="divide-y text-sm">{KINDS.map((k) => {
            const c = list.data!.data.find((x: { kind: string }) => x.kind === k);
            return (<li key={k} className="flex items-center justify-between py-2"><span><strong>{k}</strong> {c ? <span className="ml-2 rounded bg-green-100 px-1.5 text-xs">{c.status}{c.mock ? ' · mock' : ''}</span> : <span className="ml-2 text-slate-500">not configured</span>}</span>
              <Button variant="ghost" onClick={() => setup.mutate(k)}>{c ? 'Rotate secret' : 'Connect'}</Button></li>);
          })}</ul>
        )}
      </Card>
    </div>
  );
}
