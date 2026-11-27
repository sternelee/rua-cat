/** Pointer/touch input: translates native events into game intents. */

/** Convert a mouse or touch event to stage-local coordinates. */
function localPoint(event, element) {
  const rect = element.getBoundingClientRect();
  const touch = event.touches?.[0] || event.changedTouches?.[0];
  const clientX = touch ? touch.clientX : event.clientX;
  const clientY = touch ? touch.clientY : event.clientY;
  return { x: clientX - rect.left, y: clientY - rect.top };
}

/**
 * Wire input listeners.
 * @param {HTMLElement} stage
 * @param {object} handlers { down(x,y), move(x,y), up(), activate() }
 */
export function bindInput(stage, handlers) {
  function down(event) {
    event.preventDefault();
    handlers.activate();
    const p = localPoint(event, stage);
    handlers.down(p.x, p.y);
  }

  function move(event) {
    const p = localPoint(event, stage);
    handlers.move(p.x, p.y);
  }

  stage.addEventListener("mousedown", down);
  stage.addEventListener("mousemove", move);
  stage.addEventListener("touchstart", down, { passive: false });
  stage.addEventListener("touchmove", move, { passive: false });

  window.addEventListener("mouseup", handlers.up);
  window.addEventListener("touchend", handlers.up);
  window.addEventListener("touchcancel", handlers.up);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) handlers.up();
  });
}
