import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Each HTML page is a separate build entry.
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("index.html", import.meta.url)),
        mapEditor: fileURLToPath(new URL("map-editor.html", import.meta.url))
      }
    }
  }
});
