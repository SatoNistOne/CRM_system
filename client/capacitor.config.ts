import type { CapacitorConfig } from "@capacitor/cli";

export default {
  appId: "org.konturcrm.app",
  appName: "Контур CRM",
  webDir: "dist",
  server: { androidScheme: "https" },
} satisfies CapacitorConfig;
