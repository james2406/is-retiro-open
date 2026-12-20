import { createRoot } from "react-dom/client";
import App from "../src/App";
import { Providers } from "../src/components/Providers";

createRoot(document.getElementById("root")!).render(
  <Providers>
    <App initialData={null} initialLocale={location.pathname === "/en" ? "en" : "es"} />
  </Providers>,
);
