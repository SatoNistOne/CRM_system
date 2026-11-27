import { defineConfig, type ProxyOptions } from "vite";
import { lanOrigin } from "./lan-config.ts";

const localOrigin = "http://127.0.0.1:5173";
const proxy: Record<string, ProxyOptions> = {
  "^/(auth|users|customers|deals|tasks|stats|ws)([/?]|$)": {
    target: "http://127.0.0.1:8000",
    ws: true,
    configure(server) {
      server.on("proxyReqWs", (outgoing, incoming) => {
        if (incoming.headers.host && incoming.headers.origin === "http://" + incoming.headers.host) {
          outgoing.setHeader("origin", localOrigin);
        }
      });
    },
  },
};

export default defineConfig({
  base: "./",
  server: { proxy },
  preview: { proxy },
  plugins: [{
    name: "crm-lan-origin",
    apply: "build",
    generateBundle() {
      const origin = lanOrigin(process.env.CRM_LAN_URL);
      if (origin) this.emitFile({ type: "asset", fileName: "lan-origin.json", source: JSON.stringify(origin) });
    },
  }],
});
