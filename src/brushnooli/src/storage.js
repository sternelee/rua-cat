/** Persisted high score. Storage failures (private mode, disabled cookies) are non-fatal. */

import { TUNING } from "./config.js";

export function loadBest() {
  try {
    return Number(localStorage.getItem(TUNING.storageKey) || 0) || 0;
  } catch (_) {
    return 0;
  }
}

export function saveBest(score) {
  try {
    localStorage.setItem(TUNING.storageKey, String(score));
  } catch (_) {
    /* ignore */
  }
}
