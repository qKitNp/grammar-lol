import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Overlay } from "./components/Overlay";
import { LiveOverlay } from "./components/LiveOverlay";
import "./styles/globals.css";

const isOverlay =
  new URLSearchParams(window.location.search).get("window") === "overlay";
const liveWindow = new URLSearchParams(window.location.search).get("window");
const isLive = liveWindow === "live-highlights" || liveWindow === "live-suggestions";

if (isOverlay || isLive) {
  document.documentElement.classList.add("overlay-window");
  document.body.classList.add("overlay-window");
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isLive ? <LiveOverlay highlights={liveWindow === "live-highlights"} /> : isOverlay ? <Overlay /> : <App />}
  </React.StrictMode>,
);
