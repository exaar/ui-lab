function Card({ title }: { title: string }) {
  return <div className="rounded-lg bg-zinc-800 p-3 text-zinc-200">{title}</div>;
}

export function App() {
  return (
    <main className="flex flex-col gap-2 p-4">
      <h1 className="text-xl font-bold text-white">Spending</h1>
      <nav className="flex gap-2">
        <a className="text-sm text-zinc-400">One</a>
        <a className="text-sm text-zinc-400">Two</a>
        <a className="text-sm text-zinc-400">Three</a>
      </nav>
      <Card title="Rent" />
      <Card title="Food" />
    </main>
  );
}
