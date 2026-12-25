import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    {
      name: "offline-scorecard",
      apply: "build",
      writeBundle({ dir }) {
        if (!dir) throw Error("Missing build directory");
        const files = [
          "index.html",
          "manifest.webmanifest",
          "icon-192.png",
          "icon-512.png",
          "ball.svg",
          ...readdirSync(join(dir, "assets"))
            .filter((f) => /\.(js|css|woff2?)$/.test(f))
            .map((f) => "assets/" + f),
        ].sort();
        const source = readFileSync("client/worker.js", "utf8");
        const hash = createHash("sha256").update(source);
        for (const file of files)
          hash.update(file).update(readFileSync(join(dir, file)));
        writeFileSync(
          join(dir, "sw.js"),
          source
            .replace("__REVISION__", hash.digest("hex").slice(0, 20))
            .replace("__FILES__", JSON.stringify(files.map((f) => "/" + f))),
        );
      },
    },
  ],
  server: {
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.local/**"],
    },
  },
  build: { outDir: "dist/public" },
});
