import { useEffect, useState } from "react";
import { Greeting } from "../../src/App";

export default { title: "Greeting", kind: "component", source: "src/App.tsx", viewport: { w: 390, h: 300 } };

export const Short = () => <Greeting name="Ann" />;
export const Broken = (): never => { throw new Error("broken on purpose"); };
// Frames often open a menu by clicking it on mount: that click must reach the app and never select anything.
export const AutoClicked = () => {
  const [n, setN] = useState(0);
  useEffect(() => { document.getElementById("auto")?.click(); }, []);
  return <button id="auto" onClick={() => setN((x) => x + 1)}>auto {n}</button>;
};
