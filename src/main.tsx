import "@fontsource-variable/onest";
import "@fontsource-variable/jetbrains-mono";
import "./styles/theme.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { installBrowserManners } from "./lib/browserManners";
import { motionOff } from "./lib/motion";

installBrowserManners();
if (motionOff()) document.documentElement.dataset.motion = "off";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
