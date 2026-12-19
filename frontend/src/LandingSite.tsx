import { useState } from "react";
import { LandingPage } from "./pages/LandingPage";

export type LandingConfig = {
  mode: "prelaunch" | "production";
  appUrl: string;
};

const PRODUCTION_APP_URL = "https://app.toojunto.com.br";

export function resolveLandingConfig(env: Record<string, string | boolean | undefined> = import.meta.env): LandingConfig {
  const mode = env.VITE_LANDING_MODE === "production" ? "production" : "prelaunch";
  const configuredUrl = String(env.VITE_LANDING_APP_URL || PRODUCTION_APP_URL).replace(/\/$/, "");
  if (mode === "production" && configuredUrl !== PRODUCTION_APP_URL) {
    throw new Error(`VITE_LANDING_APP_URL deve ser ${PRODUCTION_APP_URL} no build comercial.`);
  }
  return { mode, appUrl: configuredUrl };
}

export function LandingSite({ config = resolveLandingConfig() }: { config?: LandingConfig }) {
  const [aviso, setAviso] = useState("");

  function abrirAplicativo(rota: "/login" | "/cadastro") {
    if (config.mode === "prelaunch") {
      setAviso("O aplicativo estará disponível em breve. A landing page está em modo pré-lançamento.");
      document.getElementById("landing-launch-status")?.scrollIntoView({ block: "center" });
      return;
    }
    window.location.assign(`${config.appUrl}${rota}`);
  }

  return <>
    {aviso && <div className="launch-notice" id="landing-launch-status" role="status">{aviso}</div>}
    <LandingPage onEntrar={() => abrirAplicativo("/login")} onCadastrar={() => abrirAplicativo("/cadastro")} />
  </>;
}
