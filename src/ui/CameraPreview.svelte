<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Eye, EyeOff } from '@lucide/svelte';
  import { getWebcam, live } from '../engine/engine.svelte';
  import { settings } from '../state/app.svelte';

  interface Props {
    height?: number;
  }
  let { height = 220 }: Props = $props();
  let box: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let timer = 0;

  // Privacy: the camera image is hidden unless the user turns it on; the face mesh alone is shown.
  $effect(() => {
    const cam = getWebcam();
    const v = cam?.videoElement;
    if (!v || !box) return;
    if (settings.privacy.showCameraPreview) {
      v.className = 'cam-video';
      box.prepend(v);
    } else if (v.parentElement === box) v.remove();
  });

  onMount(() => {
    const cam = getWebcam();
    if (cam) cam.wantLandmarks = true;
    const ctx = canvas.getContext('2d')!;
    timer = window.setInterval(() => {
      const w = (canvas.width = canvas.clientWidth * devicePixelRatio);
      const h = (canvas.height = canvas.clientHeight * devicePixelRatio);
      ctx.clearRect(0, 0, w, h);
      const lm = getWebcam()?.landmarks;
      if (!lm) return;
      const vw = getWebcam()!.videoElement.videoWidth || 16;
      const vh = getWebcam()!.videoElement.videoHeight || 9;
      // object-fit: contain mapping
      const s = Math.min(w / vw, h / vh);
      const ox = (w - vw * s) / 2;
      const oy = (h - vh * s) / 2;
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#8b7bff';
      for (let i = 0; i < lm.length; i += 2) {
        // mirrored like a mirror image
        const x = ox + (1 - lm[i]) * vw * s;
        const y = oy + lm[i + 1] * vh * s;
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }, 66);
  });
  onDestroy(() => {
    clearInterval(timer);
    const cam = getWebcam();
    if (cam) {
      cam.wantLandmarks = false;
      if (cam.videoElement.parentElement === box) cam.videoElement.remove();
    }
  });
</script>

<div class="preview" bind:this={box} style="height:{height}px">
  <canvas bind:this={canvas}></canvas>
  {#if !live.webcam || live.webcam.state !== 'running'}<div class="msg muted">Tracking is off</div>{:else if !live.webcam.faceFound}<div class="msg warn">No face detected</div>{/if}
  <button class="btn sm toggle" onclick={() => (settings.privacy.showCameraPreview = !settings.privacy.showCameraPreview)} title="The camera image is only shown here, never recorded or sent anywhere.">
    {#if settings.privacy.showCameraPreview}<EyeOff size={13} /> Hide camera image{:else}<Eye size={13} /> Show camera image{/if}
  </button>
</div>

<style>
  .preview {
    position: relative;
    border-radius: 12px;
    overflow: hidden;
    background: #07070b;
    border: 1px solid var(--line);
  }
  .preview :global(.cam-video) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    transform: scaleX(-1);
    opacity: 0.85;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .msg {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-weight: 600;
  }
  .warn {
    color: var(--warn);
  }
  .toggle {
    position: absolute;
    right: 8px;
    bottom: 8px;
  }
</style>
