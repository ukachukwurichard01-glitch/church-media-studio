import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.churchmediastudio.remote",
  appName: "Church Media Studio Remote",
  webDir: "dist",
  android: {
    allowMixedContent: true
  }
};

export default config;