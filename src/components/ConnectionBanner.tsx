import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

// A normal connect takes a moment; only warn once it has clearly not happened.
const SHOW_AFTER_MS = 1500;

export function ConnectionBanner({ connected }: { connected: boolean }) {
  const [overdue, setOverdue] = useState(false);

  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setOverdue(true), SHOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setOverdue(false);
    };
  }, [connected]);

  if (connected || !overdue) return null;

  return (
    <div
      role="status"
      style={{
        position: "fixed", top: 72, left: "50%", transform: "translateX(-50%)", zIndex: 1000,
        display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap",
        padding: "8px 16px", borderRadius: 20, fontSize: 13, fontWeight: 600,
        background: "#b45309", color: "white", boxShadow: "0 4px 14px rgba(0,0,0,0.3)",
      }}
    >
      <WifiOff style={{ width: 14, height: 14 }} />
      No connection to the game server. Retrying…
    </div>
  );
}
