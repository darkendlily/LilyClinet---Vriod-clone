import { isTauri } from './ipc';

type Level = 'debug' | 'info' | 'warn' | 'error';
export interface LogEntry {
  t: number;
  level: Level;
  scope: string;
  msg: string;
}

const ring: LogEntry[] = [];
const listeners = new Set<(e: LogEntry) => void>();
let plugin: typeof import('@tauri-apps/plugin-log') | null = null;
if (isTauri) import('@tauri-apps/plugin-log').then((m) => (plugin = m)).catch(() => {});

function write(level: Level, scope: string, msg: string, err?: unknown) {
  const text = err ? `${msg}: ${err instanceof Error ? err.message : String(err)}` : msg;
  const e: LogEntry = { t: Date.now(), level, scope, msg: text };
  ring.push(e);
  if (ring.length > 1000) ring.shift();
  listeners.forEach((l) => l(e));
  const line = `[${scope}] ${text}`;
  (level === 'debug' ? console.debug : level === 'info' ? console.info : level === 'warn' ? console.warn : console.error)(line);
  if (plugin && level !== 'debug') plugin[level](line).catch(() => {});
}

export function logger(scope: string) {
  return {
    debug: (m: string) => write('debug', scope, m),
    info: (m: string) => write('info', scope, m),
    warn: (m: string, e?: unknown) => write('warn', scope, m, e),
    error: (m: string, e?: unknown) => write('error', scope, m, e),
  };
}
export const recentLogs = () => ring.slice();
export function onLog(cb: (e: LogEntry) => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
