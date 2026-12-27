import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import "@/index.css";
import "./styles.css";
import "./home.css";
import "./accounts.css";
import "./investments.css";
import "./activity.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
