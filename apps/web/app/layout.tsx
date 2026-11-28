'use client';
import './globals.css';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/lib/auth';

export default function RootLayout({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
  return (
    <html lang="en">
      <head><title>ClientSphere CRM</title><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
      <body>
        <QueryClientProvider client={qc}><AuthProvider>{children}</AuthProvider></QueryClientProvider>
      </body>
    </html>
  );
}
