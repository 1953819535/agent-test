/**
 * 前端入口：Tailwind CSS + shadcn-vue（tweakcn "AstroVista" 主题，明暗双套）。
 * 暗色模式挂在 .dark 上（Header 可切换，选择持久化）。
 */
import { createApp } from "vue";
import App from "./App.vue";
import "./index.css";

createApp(App).mount("#app");
