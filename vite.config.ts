import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // El motor .docx solo se descarga al entrar al asistente de plantillas.
        manualChunks: { "docx-engine": ["pizzip", "docxtemplater", "@xmldom/xmldom"] },
      },
    },
  },
  test: { environment: "node" },
} as never);
