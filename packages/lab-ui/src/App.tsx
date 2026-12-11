import { useEffect } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { Toast } from "@heroui/react";
import { TopBar } from "./components/TopBar";
import { TreePanel } from "./components/TreePanel";
import { Canvas } from "./components/Canvas";
import { SetupBanner } from "./components/SetupBanner";
import { GitBanner } from "./components/GitBanner";
import { EditPanel } from "./components/EditPanel";
import { StaleBanner } from "./components/StaleBanner";
import { handleLabKey, isTypingTarget } from "./keys";

export function App() {
  useEffect(() => {
    const on = (down: boolean) => (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.repeat && e.code === "Space") { e.preventDefault(); return; }
      if (handleLabKey({ key: e.key, code: e.code, down, ctrl: e.ctrlKey || e.metaKey })) e.preventDefault();
    };
    const d = on(true), u = on(false);
    addEventListener("keydown", d);
    addEventListener("keyup", u);
    return () => { removeEventListener("keydown", d); removeEventListener("keyup", u); };
  }, []);

  return (
    <ReactFlowProvider>
      <div className="flex h-full flex-col bg-background text-foreground">
        <TopBar />
        <div className="grid min-h-0 flex-1 grid-cols-[248px_1fr]">
          <TreePanel />
          <main className="relative min-h-0">
            <Canvas />
            <SetupBanner />
            <GitBanner />
            <EditPanel />
            <StaleBanner />
          </main>
        </div>
      </div>
      <Toast.Provider placement="bottom" />
    </ReactFlowProvider>
  );
}
