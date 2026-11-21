import type { CapacitorConfig } from "@capacitor/cli";
import { lanOrigin } from "./lan-config.ts";

const origin = lanOrigin(process.env.CRM_LAN_URL);

export default {
  appId: "org.konturcrm.app",
  appName: "Контур CRM",
  webDir: "dist",
  server: origin ? { url: origin, cleartext: true } : { androidScheme: "https" },
} satisfies CapacitorConfig;
