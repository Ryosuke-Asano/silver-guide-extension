import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": server,
      "/p": server,
      "/health": server,
      "/dev/api": server,
    },
  },
});
