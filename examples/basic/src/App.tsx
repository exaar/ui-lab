// Smallest app UI Lab can open: two hash pages, data from /api (one endpoint has no fixture on purpose).
import { useEffect, useState } from "react";

export function Greeting({ name }: { name: string }) {
  return <h1 style={{ fontSize: 28, margin: "0 0 16px" }}>Hello, {name}</h1>;
}

function Home() {
  const [name, setName] = useState("…");
  const [count, setCount] = useState(0);
  useEffect(() => { void fetch("/api/hello").then((r) => r.json()).then((d) => setName(d.name)); }, []);
  return (
    <main style={{ padding: 24 }}>
      <Greeting name={name} />
      <button onClick={() => setCount((c) => c + 1)} style={{ padding: "10px 16px", borderRadius: 10 }}>Clicked {count}</button>
      <p><a href="#/about">About</a></p>
    </main>
  );
}

function About() {
  const [news, setNews] = useState("loading");
  useEffect(() => { void fetch("/api/news").then((r) => setNews(r.ok ? "ok" : `no news (${r.status})`)); }, []);
  return <main style={{ padding: 24 }}><h1>About</h1><p>{news}</p><a href="#/">Home</a></main>;
}

export function App() {
  const [route, setRoute] = useState(location.hash);
  useEffect(() => { const on = () => setRoute(location.hash); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  return route === "#/about" ? <About /> : <Home />;
}
