import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    // 开发模式：/api 转发给 Node 服务（pnpm serve），避免 CORS。
    // 目标端口跟随服务端的 PORT 环境变量（多实例/演示脚本会改端口）
    proxy: {
      "/api": { target: `http://localhost:${process.env.PORT || 3000}`, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
  },
});
