'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Card, ErrorBanner, Loading } from '@/components/ui';

export default function Analytics() {
  const forecast = useQuery({ queryKey: ['forecast'], queryFn: () => api('/analytics/forecast') });
  const conv = useQuery({ queryKey: ['conversion'], queryFn: () => api('/analytics/conversion') });
  const vel = useQuery({ queryKey: ['velocity'], queryFn: () => api('/analytics/velocity') });
  const f = forecast.data?.data;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Sales intelligence</h1>
      <p className="text-sm text-slate-600">Figures are plain arithmetic over deals you are allowed to see (no machine learning). Formulas: apps/intelligence/app/analytics.py</p>
      <ErrorBanner error={forecast.error ?? conv.error ?? vel.error} />
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Forecast">
          {forecast.isLoading ? <Loading /> : f && (
            <>
              <p className="text-3xl font-bold" data-testid="weighted-total">${f.weighted_open_total}</p><p className="text-xs text-slate-500">weighted open pipeline · {forecast.data!.meta.opportunities_considered} deals</p>
              <ul className="mt-3 text-sm">{Object.entries(f.categories).map(([k, v]) => <li key={k} className="flex justify-between border-t py-1"><span>{k.replace('_', ' ')}</span><span>${String(v)}</span></li>)}</ul>
            </>
          )}
        </Card>
        <Card title="Sales velocity">
          {vel.isLoading ? <Loading /> : vel.data && (vel.data.data.velocity_per_day ? <p className="text-3xl font-bold">${vel.data.data.velocity_per_day}<span className="text-sm font-normal"> / day</span></p> : <p className="text-sm">{vel.data.data.note}</p>)}
        </Card>
        <Card title="Stage conversion">
          {conv.isLoading ? <Loading /> : conv.data && (
            <table className="w-full text-sm"><caption className="sr-only">Conversion by stage</caption><thead><tr className="text-left text-slate-500"><th scope="col">Stage</th><th scope="col">Reached</th><th scope="col">Advanced</th><th scope="col">%</th></tr></thead>
              <tbody>{conv.data.data.stages.map((s: { stage: string; reached: number; advanced: number; conversion_pct: string }) => <tr key={s.stage} className="border-t"><td>{s.stage}</td><td>{s.reached}</td><td>{s.advanced}</td><td>{s.conversion_pct}</td></tr>)}</tbody></table>
          )}
        </Card>
      </div>
    </div>
  );
}
