'use client';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { post } from '@/lib/api';
import { Button, Card, ErrorBanner, Success } from '@/components/ui';

interface Preview {
  id: string; summary: { total_rows: number; valid_rows: number; invalid_rows: number; in_file_duplicates: number };
  errors: { line: number; field: string; message: string }[]; duplicates_in_file: { line: number; duplicate_of_line: number }[];
  rows: { line: number; first_name: string; last_name: string; email: string | null; score: number; duplicate_of_existing: boolean }[];
}

export default function Imports() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<{ created: number; skipped_duplicates: number } | null>(null);
  const [clientErr, setClientErr] = useState('');
  const run = useMutation({ mutationFn: () => post('/imports/preview', { filename: file!.name, csv_text: file!.text }), onSuccess: (r) => { setPreview(r.data); setStep(2); } });
  const commit = useMutation({ mutationFn: () => post(`/imports/${preview!.id}/commit`), onSuccess: (r) => { setResult(r.data); setStep(3); } });

  async function onFile(f: File | undefined) {
    setClientErr(''); setFile(null);
    if (!f) return;
    if (!f.name.toLowerCase().endsWith('.csv')) return setClientErr('Please choose a .csv file');
    if (f.size > 5 * 1024 * 1024) return setClientErr('File is larger than 5 MB');
    setFile({ name: f.name, text: await f.text() });
  }
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Lead import</h1>
      <ol className="flex gap-4 text-sm" aria-label="Steps">{['Upload', 'Review & validate', 'Done'].map((s, i) => <li key={s} aria-current={step === i + 1 ? 'step' : undefined} className={step === i + 1 ? 'font-bold' : 'text-slate-500'}>{i + 1}. {s}</li>)}</ol>
      {step === 1 && (
        <Card title="Upload a CSV">
          <p className="mb-2 text-sm text-slate-600">Columns are mapped automatically (first_name, last_name, email, phone, company, title, source). Maximum 5 MB / 10,000 rows.</p>
          <label htmlFor="csv" className="mb-1 block text-sm font-medium">CSV file</label>
          <input id="csv" type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} />
          {clientErr && <p role="alert" className="mt-2 text-sm text-red-600">{clientErr}</p>}
          <ErrorBanner error={run.error} />
          <div className="mt-3"><Button disabled={!file || run.isPending} onClick={() => run.mutate()}>{run.isPending ? 'Validating…' : 'Validate file'}</Button></div>
        </Card>
      )}
      {step === 2 && preview && (
        <>
          <Card title="Validation report">
            <p className="text-sm" data-testid="summary">{preview.summary.total_rows} rows · <strong>{preview.summary.valid_rows} valid</strong> · {preview.summary.invalid_rows} invalid · {preview.summary.in_file_duplicates} duplicates inside the file · {preview.rows.filter((r) => r.duplicate_of_existing).length} already in CRM</p>
            {preview.errors.length > 0 && (
              <table className="mt-3 w-full text-left text-sm"><caption className="sr-only">Row errors</caption>
                <thead><tr><th scope="col">Line</th><th scope="col">Field</th><th scope="col">Problem</th></tr></thead>
                <tbody>{preview.errors.map((e, i) => <tr key={i} className="border-t"><td>{e.line}</td><td>{e.field}</td><td>{e.message}</td></tr>)}</tbody></table>
            )}
          </Card>
          <Card title="Rows to import">
            <table className="w-full text-left text-sm"><caption className="sr-only">Valid rows</caption>
              <thead><tr><th scope="col">Line</th><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Score</th><th scope="col">Status</th></tr></thead>
              <tbody>{preview.rows.map((r) => <tr key={r.line} className="border-t"><td>{r.line}</td><td>{r.first_name} {r.last_name}</td><td>{r.email}</td><td>{r.score}</td><td>{r.duplicate_of_existing ? 'Duplicate — will be skipped' : 'New'}</td></tr>)}</tbody></table>
            <ErrorBanner error={commit.error} />
            <div className="mt-3 flex gap-2"><Button disabled={commit.isPending} onClick={() => commit.mutate()}>Import valid rows</Button><Button variant="ghost" onClick={() => { setStep(1); setPreview(null); }}>Cancel</Button></div>
          </Card>
        </>
      )}
      {step === 3 && result && <Success>Import complete: {result.created} leads created, {result.skipped_duplicates} duplicates skipped.</Success>}
    </div>
  );
}
