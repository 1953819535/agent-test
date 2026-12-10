// src/composables/useBreakpoints.js
import { useMediaQuery } from "@vueuse/core";

export function useBreakpoints() {
  const isNarrow = useMediaQuery("(max-width: 1080px)");
  const isMobile = useMediaQuery("(max-width: 639.98px)");
  return { isNarrow, isMobile };
}
