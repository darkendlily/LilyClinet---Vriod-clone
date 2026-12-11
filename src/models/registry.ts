import type { ModelAdapter } from './adapter';

/** Model formats. Adapters are code-split so the 3D stack only loads when a VRM is used. */
export const formats = {
  live2d: { label: 'Live2D Cubism', create: async () => new (await import('./live2d/adapter')).Live2DAdapter() },
  vrm: { label: 'VRM (3D)', create: async () => new (await import('./vrm/adapter')).VrmAdapter() },
} satisfies Record<string, { label: string; create: () => Promise<ModelAdapter> }>;

export type FormatId = keyof typeof formats;

export function createAdapter(format: string): Promise<ModelAdapter> {
  const f = (formats as Record<string, { create: () => Promise<ModelAdapter> }>)[format];
  if (!f) throw new Error(`Unsupported model format "${format}".`);
  return f.create();
}
