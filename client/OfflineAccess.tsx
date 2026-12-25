import { useEffect, useState } from "react";
import { Download, CloudCheck } from "lucide-react";

interface InstallEvent extends Event {
  prompt: () => Promise<unknown>;
}
export function OfflineAccess() {
  const [ready, setReady] = useState(false);
  const [install, setInstall] = useState<InstallEvent>();
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    const offer = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallEvent);
    };
    const installed = () => setInstall(undefined);
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", installed);
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then(() => setReady(true))
      .catch(() => setReady(false));
    return () => {
      window.removeEventListener("beforeinstallprompt", offer);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  if (!ready) return null;
  return (
    <div className="offline-access">
      <div>
        <CloudCheck size={18} />
        Offline scorecard enabled
      </div>
      {install && (
        <button
          onClick={async () => {
            setInstall(undefined);
            await install.prompt();
          }}
        >
          <Download size={16} />
          Install app
        </button>
      )}
    </div>
  );
}
