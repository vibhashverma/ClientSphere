import Link from 'next/link';

export default function Home() {
  return (
    <main className="mx-auto max-w-2xl p-10 text-center">
      <h1 className="text-4xl font-bold">ClientSphere</h1>
      <p className="mt-3 text-slate-600">Enterprise CRM, sales pipeline and workflow automation.</p>
      <Link href="/login" className="mt-6 inline-block rounded-md bg-brand-600 px-5 py-2 font-medium text-white">Sign in</Link>
    </main>
  );
}
