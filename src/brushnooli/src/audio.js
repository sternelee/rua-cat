/** Audio manager: lazy init (browser autoplay rules), toggle, and one-shots. */

import { ASSETS, TUNING } from "./config.js";

export function createAudio() {
  const sounds = {};
  let enabled = true;

  function make(src, loop) {
    const audio = new Audio(src);
    audio.preload = "auto";
    audio.loop = !!loop;
    return audio;
  }

  function init() {
    if (sounds.brush) return;
    sounds.brush = make(ASSETS.audio.brush, true);
    sounds.hiss = make(ASSETS.audio.hiss, false);
    sounds.bite = make(ASSETS.audio.bite, false);
    sounds.gameOver = make(ASSETS.audio.gameOver, true);
    sounds.gameOver.volume = TUNING.gameOverVolume;
  }

  function play(name) {
    if (!enabled || !sounds[name]) return;
    try {
      sounds[name].currentTime = 0;
      sounds[name].play().catch(() => {});
    } catch (_) {
      /* autoplay blocked or audio not ready — ignore */
    }
  }

  function setLooping(name, on) {
    const audio = sounds[name];
    if (!audio) return;
    if (on) {
      if (!enabled) return;
      try {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } catch (_) {}
    } else {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch (_) {}
    }
  }

  function stopAll() {
    Object.values(sounds).forEach((audio) => {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch (_) {}
    });
  }

  function toggle() {
    enabled = !enabled;
    if (!enabled) stopAll();
    return enabled;
  }

  return { init, play, setLooping, stopAll, toggle, isEnabled: () => enabled };
}
