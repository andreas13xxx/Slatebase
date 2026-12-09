import { describe, it, expect, vi, afterEach } from 'vitest';

// Pele's chunk cannot be fetched (offline, blocked).
vi.mock('pele', () => {
  throw new Error('chunk load failed');
});

type W = { mermaid?: unknown; pele?: unknown };

afterEach(() => {
  delete (window as unknown as W).mermaid;
  delete (window as unknown as W).pele;
});

describe('loadMermaid when Pele cannot be loaded', () => {
  it('rejects and leaves window.mermaid and window.pele unset', async () => {
    const { loadMermaid } = await import('./obsidian-api-extensions');
    await expect(loadMermaid()).rejects.toThrow();
    const w = window as unknown as W;
    expect(w.mermaid).toBeUndefined();
    expect(w.pele).toBeUndefined();
  }, 60000);
});
