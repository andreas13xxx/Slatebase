import { describe, it, expect, afterEach } from 'vitest';
import { loadMermaid, registerObsidianApiExtensions } from './obsidian-api-extensions';
import { DIAGRAM_LIMITS } from '../../components/diagram-renderer';

type W = { mermaid?: unknown; pele?: unknown };

afterEach(() => {
  delete (window as unknown as W).mermaid;
  delete (window as unknown as W).pele;
});

describe('loadMermaid (Obsidian 1.15 surface)', () => {
  it('exposes the rendering API plugins rely on', async () => {
    const mermaid = (await loadMermaid()) as Record<string, unknown> & {
      mermaidAPI: Record<string, unknown>;
    };
    expect(typeof mermaid.initialize).toBe('function');
    expect(typeof mermaid.render).toBe('function');
    expect(typeof mermaid.parse).toBe('function');
    expect(typeof mermaid.mermaidAPI.getConfig).toBe('function');
    expect(typeof mermaid.mermaidAPI.setConfig).toBe('function');
  }, 60000);

  it('sets window.mermaid to the wrapper and window.pele to the real Pele', async () => {
    const mermaid = await loadMermaid();
    const w = window as unknown as W;
    expect(w.mermaid).toBe(mermaid);
    expect(w.pele).not.toBe(mermaid);
    const pele = w.pele as { render: unknown; mount: unknown; parse: unknown; enableZoom: unknown };
    expect(typeof pele.render).toBe('function');
    expect(typeof pele.mount).toBe('function');
    expect(typeof pele.enableZoom).toBe('function');
  }, 60000);

  it('window.pele.render(text) returns { svg } synchronously, as Pele documents', async () => {
    await loadMermaid();
    const pele = (window as unknown as { pele: { render(text: string): { svg: string; mermaidType: string } } }).pele;
    const result = pele.render('pie\n  "a": 1');
    expect(result).not.toBeInstanceOf(Promise);
    expect(result.svg.startsWith('<svg')).toBe(true);
    expect(result.mermaidType).toBe('pie');
  }, 60000);

  it('window.pele.mount draws into an element', async () => {
    await loadMermaid();
    const pele = (window as unknown as { pele: { mount(el: HTMLElement, text: string): { destroy(): void } } }).pele;
    const el = document.createElement('div');
    document.body.appendChild(el);
    const mounted = pele.mount(el, 'flowchart LR\n  A --> B');
    expect(el.querySelector('svg.pele')).not.toBeNull();
    mounted.destroy();
    el.remove();
  }, 60000);
});

describe('Mermaid-like wrapper over Pele', () => {
  it('render(id, text) resolves to { svg } with the id as prefix', async () => {
    const mermaid = await loadMermaid();
    const result = await mermaid.render('d1', 'flowchart LR\n  A --> B');
    expect(result.svg.startsWith('<svg')).toBe(true);
    expect(result.diagramType).toBe('flowchart-v2');
    expect(typeof result.bindFunctions).toBe('function');
  }, 60000);

  it('render rejects invalid syntax', async () => {
    const mermaid = await loadMermaid();
    await expect(mermaid.render('d2', 'flowchart LR\n  A -->')).rejects.toThrow();
  }, 60000);

  it('render drops javascript: links and keeps obsidian:// links', async () => {
    const mermaid = await loadMermaid();
    const { svg } = await mermaid.render(
      'd3',
      'flowchart LR\n  A --> B\n  click A "javascript:alert(1)"\n  click B "obsidian://open?vault=v"',
    );
    expect(svg).not.toContain('javascript:');
    expect(svg).toContain('obsidian://open?vault=v');
  }, 60000);

  it('render escapes HTML in labels', async () => {
    const mermaid = await loadMermaid();
    const { svg } = await mermaid.render('d4', 'flowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B');
    expect(svg).not.toContain('<img');
    expect(svg).not.toMatch(/\sonerror=/);
  }, 60000);

  it('parse returns the type, false with suppressErrors, and throws otherwise', async () => {
    const mermaid = await loadMermaid();
    await expect(mermaid.parse('sequenceDiagram\n  A->>B: x')).resolves.toMatchObject({ diagramType: 'sequence' });
    await expect(mermaid.parse('kaputt', { suppressErrors: true })).resolves.toBe(false);
    await expect(mermaid.parse('kaputt')).rejects.toThrow();
  }, 60000);

  it('render and parse refuse diagrams over the Slatebase size limits', async () => {
    const mermaid = await loadMermaid();
    const lines = Array.from({ length: DIAGRAM_LIMITS.maxEdges + 1 }, (_, i) => `  A${i} --> B${i}`);
    const big = 'flowchart TD\n' + lines.join('\n');
    await expect(mermaid.render('d6', big)).rejects.toMatchObject({ code: 'limit' });
    await expect(mermaid.parse(big)).rejects.toMatchObject({ code: 'limit' });
  }, 60000);

  it('initialize and setConfig are visible through getConfig', async () => {
    const mermaid = await loadMermaid();
    mermaid.initialize({ theme: 'dark' });
    mermaid.mermaidAPI.setConfig({ fontSize: 14 });
    expect(mermaid.mermaidAPI.getConfig()).toMatchObject({ theme: 'dark', fontSize: 14 });
    const { svg } = await mermaid.mermaidAPI.render('d5', 'pie\n  "a": 1');
    expect(svg.startsWith('<svg')).toBe(true);
  }, 60000);
});

describe('lazy loaders (Obsidian 1.15)', () => {
  it('registers loadPixi, loadPrism and loadPdfJs as functions', () => {
    const w = window as unknown as { obsidian?: Record<string, unknown> };
    const previous = w.obsidian;
    w.obsidian = {};
    try {
      registerObsidianApiExtensions();
      for (const name of ['loadPixi', 'loadPrism', 'loadPdfJs']) {
        expect(typeof w.obsidian[name]).toBe('function');
      }
    } finally {
      w.obsidian = previous;
    }
  });

  it('loadPrism resolves to the real Prism and sets window.Prism', async () => {
    const w = window as unknown as { obsidian?: Record<string, unknown>; Prism?: unknown };
    const previous = w.obsidian;
    w.obsidian = {};
    try {
      registerObsidianApiExtensions();
      const prism = (await (w.obsidian['loadPrism'] as () => Promise<Record<string, unknown>>)());
      expect(typeof prism['highlight']).toBe('function');
      expect(w.Prism).toBe(prism);
    } finally {
      w.obsidian = previous;
      delete w.Prism;
    }
  }, 60000);
});
