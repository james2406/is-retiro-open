import { createRoot } from "react-dom/client";
import { resolveParkHours } from "../src/utils/parkHours";
import App from "../src/App";
import { Providers } from "../src/components/Providers";

createRoot(document.getElementById("root")!).render(
  <Providers>
    <App initialData={null} initialHours={resolveParkHours()} locale={location.pathname === "/en" ? "en" : "es"} />
  </Providers>,
);
