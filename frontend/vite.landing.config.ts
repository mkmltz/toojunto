import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const brandAssets = [
  "apple-touch-icon.png",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon.ico",
  "icon-192.png",
  "icon-512.png",
  "landing-hero.svg",
  "site.webmanifest",
  "toojunto-logo.svg",
];

export default defineConfig({
  root: resolve(__dirname, "landing"),
  publicDir: false,
  plugins: [
    react(),
    {
      name: "copy-required-landing-brand-assets",
      closeBundle() {
        const target = resolve(__dirname, "dist-landing", "brand");
        mkdirSync(target, { recursive: true });
        for (const asset of brandAssets) {
          cpSync(resolve(__dirname, "public", "brand", asset), resolve(target, asset));
        }
      },
    },
  ],
  build: {
    outDir: resolve(__dirname, "dist-landing"),
    emptyOutDir: true,
  },
});
