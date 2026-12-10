// src/composables/useTheme.js
import { ref } from "vue";

const THEME_KEY = "agent.themeDark";
const themeDark = ref(localStorage.getItem(THEME_KEY) === "1");
let animTimer = null;

function applyTheme() {
  document.documentElement.classList.toggle("dark", themeDark.value);
}

applyTheme();

export function useTheme() {
  function toggleTheme() {
    document.documentElement.classList.add("theme-anim");
    clearTimeout(animTimer);
    animTimer = setTimeout(() => {
      document.documentElement.classList.remove("theme-anim");
    }, 300);

    themeDark.value = !themeDark.value;
    localStorage.setItem(THEME_KEY, themeDark.value ? "1" : "0");
    applyTheme();
  }

  return {
    themeDark,
    toggleTheme,
  };
}
