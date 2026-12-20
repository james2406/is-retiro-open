import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Providers } from "./components/Providers";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import "./index.css";

ReactDOM.hydrateRoot(
  document.getElementById("root")!,
  <React.StrictMode>
    <Providers>
      <App {...window.__INITIAL_PAGE__} />
      <Analytics />
      <SpeedInsights />
    </Providers>
  </React.StrictMode>,
);
