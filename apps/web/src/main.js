/**
 * PrimeVue 版前端入口：默认 Aura 主题（primevue.dev 默认样式，不做自定义皮肤）。
 *   - 暗色模式挂在 .app-dark 上（Header 可切换），全部组件跟随默认 token
 *   - ToastService：store 的 notify() 桥接到 PrimeVue 提示
 *   - ConfirmationService：删除会话等破坏性操作的确认弹窗
 */
import { createApp } from "vue";
import PrimeVue from "primevue/config";
import Aura from "@primeuix/themes/aura";
import ToastService from "primevue/toastservice";
import ConfirmationService from "primevue/confirmationservice";
import Tooltip from "primevue/tooltip";

import App from "./App.vue";
import "./style.css";

const app = createApp(App);
app.use(PrimeVue, {
  theme: { preset: Aura, options: { darkModeSelector: ".app-dark" } },
});
app.use(ToastService);
app.use(ConfirmationService);
app.directive("tooltip", Tooltip);
app.mount("#app");
