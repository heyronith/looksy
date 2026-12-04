import { useEffect, useState } from "react";
import { KeyboardWindow } from "./windows/KeyboardWindow";
import { SettingsWindow } from "./windows/SettingsWindow";

function routeFromHash(): "settings" | "keyboard" {
  const hash = window.location.hash.replace(/^#/, "");
  if (hash.startsWith("/keyboard") || hash === "keyboard") return "keyboard";
  return "settings";
}

export default function App() {
  const [route, setRoute] = useState<"settings" | "keyboard">(routeFromHash);

  useEffect(() => {
    const onHashChange = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  if (route === "keyboard") {
    return <KeyboardWindow />;
  }
  return <SettingsWindow />;
}
