import path from "node:path";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    // 开发模式：/api 转发给 Node 服务（pnpm dev），目标端口跟随服务端的 PORT 环境变量
    proxy: {
      "/api": { target: `http://localhost:${process.env.PORT || 3000}`, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
  },
});
