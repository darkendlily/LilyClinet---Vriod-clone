/**
 * Drag a prop from a library list onto the stage. Uses pointer events (not native HTML5 drag & drop,
 * which the desktop shell reserves for dropping files from Explorer). The prop lands exactly where the
 * pointer is released — inside the camera frame or off camera.
 */
import { placeAssetsAt } from '../engine/engine.svelte';
import { ui } from '../state/app.svelte';

/** time the last real drag ended, so the click that follows a drop can be ignored */
let lastDragEnd = 0;
export const justDragged = () => performance.now() - lastDragEnd < 300;

export function startPropDrag(ev: PointerEvent, assetId: string, previewUrl: string | undefined) {
  if (ev.button !== 0) return;
  // ignore presses on buttons inside the tile (the tile itself may be a button)
  const ctl = (ev.target as HTMLElement).closest('button, input, select');
  if (ctl && ctl !== ev.currentTarget) return;
  const sx = ev.clientX;
  const sy = ev.clientY;
  let ghost: HTMLElement | null = null;

  const move = (e: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return;
      ghost = document.createElement('div');
      ghost.className = 'prop-ghost';
      if (previewUrl) {
        const img = document.createElement('img');
        img.src = previewUrl;
        ghost.appendChild(img);
      }
      document.body.appendChild(ghost);
      document.body.classList.add('prop-dragging');
    }
    ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`;
  };
  const up = (e: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (!ghost) return;
    ghost.remove();
    lastDragEnd = performance.now();
    document.body.classList.remove('prop-dragging');
    if (e.type === 'pointerup' && placeAssetsAt([assetId], e.clientX, e.clientY)) ui.editLayout = true;
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}
