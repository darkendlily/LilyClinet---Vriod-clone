// Copies the MediaPipe WASM runtime into public/ so tracking works offline (no CDN at runtime).
import { cpSync, mkdirSync } from 'node:fs';
mkdirSync('public/mediapipe/wasm', { recursive: true });
cpSync('node_modules/@mediapipe/tasks-vision/wasm', 'public/mediapipe/wasm', { recursive: true });
console.log('MediaPipe WASM copied to public/mediapipe/wasm');
