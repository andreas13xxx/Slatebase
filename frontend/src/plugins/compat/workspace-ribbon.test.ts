import { describe, it, expect, vi, afterEach } from 'vitest';
import { WorkspaceRibbon } from './view-registry';
import { getRibbonIcons, removeRibbonIconsForPlugin } from './ribbon-icon-registry';
import { withPluginContext } from './plugin-execution-context';

describe('WorkspaceRibbon.addRibbonItemButton', () => {
  afterEach(() => {
    removeRibbonIconsForPlugin('p1');
    vi.restoreAllMocks();
  });

  it('registers a toolbar icon for the running plugin and returns an element', () => {
    const cb = vi.fn();
    const el = withPluginContext('p1', () => new WorkspaceRibbon().addRibbonItemButton('x', 'star', 'Title', cb));
    expect(el).toBeInstanceOf(HTMLElement);
    const entry = getRibbonIcons().find((i) => i.pluginId === 'p1');
    expect(entry?.title).toBe('Title');
    entry?.callback(new MouseEvent('click'));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('warns and registers nothing outside a plugin context', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = getRibbonIcons().length;
    const el = new WorkspaceRibbon().addRibbonItemButton('y', 'star', 'T', () => {});
    expect(el).toBeInstanceOf(HTMLElement);
    expect(getRibbonIcons().length).toBe(before);
    expect(warn).toHaveBeenCalled();
  });
});
