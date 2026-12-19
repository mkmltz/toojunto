import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LandingSite } from "./LandingSite";
import "./styles/landing.css";

createRoot(document.getElementById("root")!).render(<StrictMode><LandingSite /></StrictMode>);
