import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes } from 'react';
import { ApiError } from '@/lib/api';

export const Card = ({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
    {(title || actions) && <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-semibold">{title}</h2>{actions}</div>}
    {children}
  </section>
);
export const Button = ({ variant = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' }) => (
  <button {...p} className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${variant === 'primary' ? 'bg-brand-600 text-white hover:bg-brand-700' : variant === 'danger' ? 'bg-red-600 text-white' : 'border border-slate-300 bg-white hover:bg-slate-100'} ${className}`} />
);
export const Loading = () => <p role="status" className="py-6 text-sm text-slate-500">Loading…</p>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-slate-500">{children}</p>;
export const ErrorBanner = ({ error }: { error: unknown }) => !error ? null : (
  <div role="alert" className="my-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
    {(error as Error).message}
    {error instanceof ApiError && error.requestId ? <span className="ml-2 text-xs text-red-500">(ref {error.requestId.slice(0, 8)})</span> : null}
  </div>
);
export const Success = ({ children }: { children: ReactNode }) => <div role="status" className="my-2 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">{children}</div>;
export const Field = ({ label, error, ...p }: { label: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) => {
  const id = `f-${label.replace(/\W/g, '')}`;
  return (
    <div className="mb-3">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <input id={id} aria-invalid={!!error} aria-describedby={error ? id + '-e' : undefined} {...p} className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm" />
      {error && <p id={id + '-e'} className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
};
export const Pager = ({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) => (
  <nav aria-label="Pagination" className="mt-3 flex items-center gap-2 text-sm">
    <Button variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
    <span>Page {page} of {Math.max(1, Math.ceil(total / size))} ({total} total)</span>
    <Button variant="ghost" disabled={page * size >= total} onClick={() => onPage(page + 1)}>Next</Button>
  </nav>
);
