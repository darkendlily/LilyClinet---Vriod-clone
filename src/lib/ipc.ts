import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface Issue {
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  fix: string;
}
export interface ModelReport {
  format: 'live2d' | 'vrm' | 'unknown';
  name: string;
  root: string;
  entry: string;
  ok: boolean;
  issues: Issue[];
  textures: { file: string; width: number; height: number; bytes: number }[];
  estimatedVramMb: number;
  totalSizeMb: number;
  expressions: string[];
  motions: string[];
  hasPhysics: boolean;
  hasPose: boolean;
  extraExpressions: string[];
  extraMotions: string[];
  vtubeConfig: string | null;
  mocVersion: number | null;
  meta: Record<string, unknown>;
}
export interface StartupInfo {
  version: string;
  dataDir: string;
  outputPort: number;
  uncleanShutdown: boolean;
  safeMode: boolean;
  portable: boolean;
  platform: string;
}
export interface HistoryEntry {
  id: string;
  timestamp: number;
  size: number;
}
export interface SysStats {
  cpuPercent: number;
  memoryMb: number;
  totalMemoryMb: number;
  cores: number;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) throw new Error(`"${cmd}" needs the desktop app`);
  return invoke<T>(cmd, args);
}

export const ipc = {
  startupInfo: () => call<StartupInfo>('startup_info'),
  ackUncleanShutdown: () => call<void>('ack_unclean_shutdown'),
  configRead: (name: string) => call<string | null>('config_read', { name }),
  configWrite: (name: string, json: string, snapshot = true) => call<void>('config_write', { name, json, snapshot }),
  configHistory: (name: string) => call<HistoryEntry[]>('config_history', { name }),
  configRestore: (name: string, id: string) => call<string>('config_restore', { name, id }),
  configExport: (path: string) => call<void>('config_export', { path }),
  configImport: (path: string) => call<string[]>('config_import', { path }),
  configBackup: () => call<string>('config_backup'),
  writeTextFile: (path: string, text: string) => call<void>('write_text_file', { path, text }),
  readTextFile: (path: string) => call<string>('read_text_file', { path }),
  inspectModel: (path: string) => call<ModelReport>('inspect_model', { path }),
  scanLibrary: (path: string) => call<string[]>('scan_library', { path }),
  registerRoot: (path: string) => call<string>('register_root', { path }),
  backupModel: (root: string) => call<string>('backup_model', { root }),
  importItemFile: (path: string) => call<string>('import_item_file', { path }),
  itemsRoot: () => call<string>('items_root'),
  deleteItemFile: (name: string) => call<void>('delete_item_file', { name }),
  saveThumb: (id: string, pngBase64: string) => call<string>('save_thumb', { id, pngBase64 }),
  cubismCoreStatus: () => call<{ installed: boolean; path: string; url: string }>('cubism_core_status'),
  installCubismCore: (path: string) => call<void>('install_cubism_core', { path }),
  outputPublish: (msg: string, retain: boolean) => call<void>('output_publish', { msg, retain }),
  outputInfo: () => call<{ port: number; clients: number; url: string }>('output_info'),
  setWebhookKey: (key: string) => call<void>('set_webhook_key', { key }),
  apiStart: (port: number, discovery: boolean) => call<number>('api_start', { port, discovery }),
  apiStop: () => call<void>('api_stop'),
  apiSend: (client: number, text: string) => call<boolean>('api_send', { client, text }),
  apiDisconnect: (client: number) => call<void>('api_disconnect', { client }),
  phoneStart: (ip: string) => call<void>('phone_start', { ip }),
  phoneStop: () => call<void>('phone_stop'),
  sysStats: () => call<SysStats>('sys_stats'),
  cursorInfo: () => call<{ x: number; y: number; w: number; h: number }>('cursor_info'),
  logTail: (lines: number) => call<string[]>('log_tail', { lines }),
  logDir: () => call<string>('log_dir'),
  revealPath: (path: string) => call<void>('reveal_path', { path }),
  resetAll: () => call<string>('reset_all'),
};

export function on<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  if (!isTauri) return Promise.resolve(() => {});
  return listen<T>(event, (e) => cb(e.payload));
}
