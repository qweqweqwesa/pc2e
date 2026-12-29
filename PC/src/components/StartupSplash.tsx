import { useState, type ReactNode } from "react";
import { TrafficLights } from "./Controls";

export function StartupNotice({ message, children }: { message: string; children: ReactNode }) {
  const [notice, setNotice] = useState("");
  return (
    <main className="startup-notice">
      <header className="startup-titlebar" data-tauri-drag-region="">
        <TrafficLights onNotice={setNotice} />
      </header>
      <h1>아카이브</h1>
      <p className="startup-status" role="alert">{message}</p>
      {notice && <p className="startup-status" role="status">{notice}</p>}
      <div className="startup-actions">{children}</div>
    </main>
  );
}
