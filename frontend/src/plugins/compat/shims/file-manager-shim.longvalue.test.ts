import { describe, it, expect, vi } from 'vitest';
import { FileManagerShim } from './file-manager-shim';
import { stringifyYaml } from '../obsidian-api-extensions';
import type { IVaultShim, TFile } from '../types';

const LONG = 'The storage-neutral record view exposed by the tasknotes.task 0.3.0-rc.7 record contract.';

describe('long frontmatter values are not folded (as in Obsidian)', () => {
  it('processFrontMatter keeps a long value on one line when another key changes', async () => {
    const content = `---\ndescription: ${LONG}\n---\nbody\n`;
    const modify = vi.fn();
    const vault = { read: vi.fn().mockResolvedValue(content), modify } as unknown as IVaultShim;
    const shim = new FileManagerShim(vault);
    await shim.processFrontMatter({ path: 'a.md' } as TFile, (fm) => {
      fm['extra'] = 1;
    });
    expect(modify.mock.calls[0]?.[1]).toBe(`---\ndescription: ${LONG}\nextra: 1\n---\nbody\n`);
  });

  it('processFrontMatter does not rewrite an unchanged file with a long value', async () => {
    const content = `---\ndescription: ${LONG}\n---\nbody\n`;
    const modify = vi.fn();
    const vault = { read: vi.fn().mockResolvedValue(content), modify } as unknown as IVaultShim;
    await new FileManagerShim(vault).processFrontMatter({ path: 'a.md' } as TFile, () => {});
    expect(modify).not.toHaveBeenCalled();
  });

  it('stringifyYaml keeps a long value on one line', () => {
    expect(stringifyYaml({ description: LONG })).toBe(`description: ${LONG}\n`);
  });
});
