/**
 * FileManagerShim — Obsidian-compatible FileManager API emulation.
 *
 * Provides:
 * - `renameFile(file, newPath)`: Rename/move a file and update all links
 * - `processFrontMatter(file, fn)`: Read/modify YAML frontmatter programmatically
 * - `generateMarkdownLink(file, sourcePath, subpath?, alias?)`: Generate a wikilink or markdown link
 *
 * Uses the VaultShim's rename/read/modify operations under the hood.
 *
 * @module file-manager-shim
 */

import { showConfirmDialog } from '../../../state/dialogBridge';
import { translateNow } from '../../../i18n';
import { parse as parseYamlDoc, stringify as stringifyYamlDoc } from 'yaml'
import type { DataWriteOptions, IVaultShim, TFile, TFolder } from '../types'
import { renameInExplorer } from '../../../state/fileNavigation'
import { computeLinkpath, toNewLinkFormat } from '../link-text'
import { getAppConfigValue } from '../../../state/vaultAppConfigStore';
import { resolveNewNoteFolderBy } from '../../../utils/newNoteLocation';
import { getCanvasIndexObject } from '../canvas-link-index'
import { recordGapRead, recordGapCall, isObjectPrototypeMember } from '../api-gap-registry'

/** Options for {@link IFileManagerShim.createNewNote} (Obsidian 1.16). */
export interface NewNoteOptions {
  /** Path of the current file; picks the folder when new notes go "in the same folder as the current file". */
  sourcePath?: string;
  /** Folder to create the note in, instead of the default location. */
  parent?: TFolder;
  /** Name or path of the note, relative to the folder. Defaults to "Untitled". */
  name?: string;
}

/**
 * IFileManagerShim — Obsidian FileManager interface subset.
 */
export interface IFileManagerShim {
  /** Rename/move a file to a new path. Updates vault references. */
  renameFile(file: TFile, newPath: string): Promise<void>;
  /** Read and optionally modify the frontmatter of a markdown file. */
  processFrontMatter(file: TFile, fn: (frontmatter: Record<string, unknown>) => void, options?: DataWriteOptions): Promise<void>;
  /** Generate a markdown link string to a file. */
  generateMarkdownLink(file: TFile, sourcePath: string, subpath?: string, alias?: string): string;
  /** Get the default parent folder for new files. */
  getNewFileParent(sourcePath: string): TFolder;
  /** Create a new markdown file with the given name in the given folder. */
  createNewMarkdownFile(folder: TFolder, name: string): Promise<TFile>;
  /** Create a note in the default location with the default name (Obsidian 1.16); another extension gives an empty file of that type. */
  createNewNote(options?: NewNoteOptions): Promise<TFile>;
  /** Create a new file of any extension, with optional initial content, in the given folder. */
  createNewFile(folder: TFolder, name: string, extension: string, data?: string): Promise<TFile>;
  /** Prompt user for deletion and delete the file (moves to trash). Resolves to whether it was deleted. */
  promptForFileDeletion(file: TFile): Promise<boolean>;
  /** Prompt user for deletion and delete the folder (moves to trash). Resolves to whether it was deleted. */
  promptForFolderDeletion(folder: TFolder): Promise<boolean>;
  /** Create a new, uniquely-named folder inside the given parent folder. */
  createNewFolder(parentFolder: TFolder, name?: string): Promise<TFolder>;
  /** Create a new markdown file in the default new-file location and open it. */
  createAndOpenMarkdownFile(filename: string): Promise<TFile>;
  /** Move a file to trash (soft-delete). Resolves to `false` when it could not be trashed (Obsidian 1.15.1). */
  trashFile(file: TFile): Promise<boolean>;
  /** Ask the user, then trash the file or folder. Resolves to `false` if cancelled or trashing failed (Obsidian 1.15.1). */
  promptForDeletion(file: TFile | TFolder): Promise<boolean>;
  /** Get an available path for an attachment file. */
  getAvailablePathForAttachment(filename: string, sourcePath?: string): Promise<string>;
}

/**
 * FileManagerShim — Implements Obsidian's FileManager API.
 *
 * Delegates to the VaultShim for actual file operations.
 */
export class FileManagerShim implements IFileManagerShim {
  private readonly vault: IVaultShim;

  /**
   * Obsidian's internal per-file-type link updaters. Only `canvas` is emulated,
   * as the index of embedded files that Datacore reads
   * (`linkUpdaters.canvas.canvas.index[path]`). Other entries are `undefined`.
   */
  readonly linkUpdaters: Record<string, unknown> = {
    canvas: { canvas: { index: getCanvasIndexObject() } },
  };

  constructor(vault: IVaultShim) {
    this.vault = vault;
  }

  /**
   * Rename/move a file to a new path.
   * Delegates to vault.rename() which handles the API call and event emission.
   *
   * Like Obsidian, this also updates all wikilinks elsewhere in the vault
   * that point to the renamed file — handled server-side by the same
   * moveContent/renameContent endpoint vault.rename() calls (Link-Migration,
   * see .kiro/specs/graph-polish-link-integrity/), not by this shim itself.
   */
  async renameFile(file: TFile, newPath: string): Promise<void> {
    await this.vault.rename(file, newPath);
  }

  /**
   * Read and optionally modify the YAML frontmatter of a markdown file.
   *
   * Reads the file content, parses the frontmatter section, calls the provided
   * function with the frontmatter object, then writes the modified content back.
   *
   * If the file has no frontmatter, an empty object is passed to the function.
   * If the function modifies the object, the file is updated with the new frontmatter.
   *
   * @param file - The markdown file to process
   * @param fn - Function that receives the frontmatter object. Modify it in place.
   * @param options - Obsidian 1.4.4+ write options, forwarded to vault.modify().
   *   Custom mtime/ctime are accepted but not persisted — see Vault.modify().
   */
  async processFrontMatter(file: TFile, fn: (frontmatter: Record<string, unknown>) => void, options?: DataWriteOptions): Promise<void> {
    const content = await this.vault.read(file);

    const { frontmatter, body, hasFrontmatter } = parseFrontmatter(content);

    // Let the caller mutate the frontmatter object
    fn(frontmatter);

    // Serialize the frontmatter back to YAML
    const newFrontmatterStr = serializeFrontmatter(frontmatter);

    // Reconstruct the file content
    let newContent: string;
    if (Object.keys(frontmatter).length === 0 && !hasFrontmatter) {
      // No frontmatter was added and none existed before — keep original
      newContent = content;
    } else if (Object.keys(frontmatter).length === 0) {
      // Frontmatter was removed — strip the --- delimiters
      newContent = body;
    } else {
      newContent = `---\n${newFrontmatterStr}---\n${body}`;
    }

    // Only write if content actually changed
    if (newContent !== content) {
      await this.vault.modify(file, newContent, options);
    }
  }

  /**
   * Generate a markdown link or wikilink to a file.
   *
   * Obsidian uses the vault config "useMarkdownLinks" to decide format:
   * - Wikilinks (default): `[[filename]]` or `[[filename|alias]]` or `[[filename#heading]]`
   * - Markdown links: `[alias](path)` or `[filename](path#heading)`
   *
   * The link path follows the vault's `newLinkFormat` (shortest / relative /
   * absolute), so a file name shared by two files falls back to its full path.
   * Wikilinks drop `.md` but keep every other extension; markdown links keep
   * the extension and are URL-encoded.
   *
   * @param file - Target file
   * @param sourcePath - Path of the note the link is written into
   * @param subpath - Optional heading/block reference (e.g. "#heading")
   * @param alias - Optional display text; empty string means "use the file name"
   */
  generateMarkdownLink(file: TFile, sourcePath: string, subpath?: string, alias?: string): string {
    const useMarkdownLinks = this.vault.getConfig('useMarkdownLinks') === true;
    const format = toNewLinkFormat(this.vault.getConfig('newLinkFormat'));
    const allPaths = this.vault.getFiles().map((f) => f.path);
    const linkpath = computeLinkpath(file, sourcePath, allPaths, format, !useMarkdownLinks);

    if (useMarkdownLinks) {
      const displayText = alias || file.basename;
      return `[${displayText}](${encodeURI(linkpath + (subpath ?? ''))})`;
    }

    const linkTarget = linkpath + (subpath ?? '');
    return alias ? `[[${linkTarget}|${alias}]]` : `[[${linkTarget}]]`;
  }

  /**
   * Get the default parent folder for new files.
   *
   * In Obsidian, this uses the "default location for new notes" setting.
   * In Slatebase, we return the vault root (path='') as the default.
   * If a sourcePath is given, we return its parent folder.
   */
  getNewFileParent(sourcePath: string): TFolder {
    if (sourcePath) {
      const lastSlash = sourcePath.lastIndexOf('/');
      if (lastSlash > 0) {
        const dirPath = sourcePath.slice(0, lastSlash);
        const dirName = dirPath.includes('/') ? dirPath.slice(dirPath.lastIndexOf('/') + 1) : dirPath;
        return {
          path: dirPath,
          name: dirName,
          children: [],
          parent: null,
          isRoot: () => false,
        };
      }
    }
    // Default: vault root
    return {
      path: '',
      name: '',
      children: [],
      parent: null,
      isRoot: () => true,
    };
  }

  /**
   * Create a new markdown file with the given name in the specified folder.
   * Delegates to createNewFile() with the 'md' extension.
   *
   * @param folder - Target folder
   * @param name - Desired file name (without .md extension)
   * @returns The created TFile
   */
  async createNewMarkdownFile(folder: TFolder, name: string): Promise<TFile> {
    return this.createNewFile(folder, name, 'md');
  }

  /**
   * Create a new file of any extension, with optional initial content, in the
   * specified folder.
   *
   * Generates a unique filename if a file with the same name already exists
   * by appending a number suffix (e.g. "Drawing 1.canvas", "Drawing 2.canvas").
   *
   * Undocumented but stable internal API — createNewMarkdownFile is Obsidian's
   * thin public wrapper around this for the 'md' case; plugins that create
   * non-markdown files (canvases, Excalidraw drawings) call it directly.
   *
   * @param folder - Target folder
   * @param name - Desired file name (without extension)
   * @param extension - File extension, with or without a leading dot
   * @param data - Optional initial file content
   * @returns The created TFile
   */
  async createNewFile(folder: TFolder, name: string, extension: string, data?: string): Promise<TFile> {
    const ext = extension.startsWith('.') ? extension.slice(1) : extension;
    const baseName = name.endsWith(`.${ext}`) ? name.slice(0, -(ext.length + 1)) : name;
    let filePath = folder.path && folder.path !== '/' ? `${folder.path}/${baseName}.${ext}` : `${baseName}.${ext}`;

    // Check if file already exists and generate unique name
    let attempt = 0;
    while (this.vault.getAbstractFileByPath(filePath) !== null) {
      attempt++;
      const uniqueName = `${baseName} ${attempt}`;
      filePath = folder.path && folder.path !== '/' ? `${folder.path}/${uniqueName}.${ext}` : `${uniqueName}.${ext}`;
    }

    return await this.vault.create(filePath, data ?? '');
  }

  /**
   * Create a note in the default location with the default name (Obsidian 1.16).
   *
   * The folder comes from `options.parent`, otherwise from the vault's `newFileLocation` /
   * `newFileFolderPath` (app.json), the same rule the file explorer uses. A name with a file
   * extension other than `md`, such as `Board.canvas`, creates an empty file of that type.
   * A name that is already taken gets a number suffix. Slatebase has no default note template,
   * so the note starts empty.
   *
   * @param options - Folder, name and the path of the current file
   * @returns The created TFile
   */
  async createNewNote(options: NewNoteOptions = {}): Promise<TFile> {
    const rawName = (options.name ?? '').trim() || 'Untitled';
    const extMatch = /^.+\.([A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*)$/.exec(rawName);
    const extension = extMatch ? extMatch[1] : 'md';
    const name = extMatch ? rawName.slice(0, -(extension.length + 1)) : rawName;

    const parentPath = options.parent
      ? options.parent.path
      : resolveNewNoteFolderBy(
          getAppConfigValue('newFileLocation'),
          getAppConfigValue('newFileFolderPath'),
          options.sourcePath || null,
          (path) => {
            const found = this.vault.getAbstractFileByPath(path);
            return found !== null && 'children' in found;
          },
        );
    const folder = options.parent ?? this.getFolderStub(parentPath);
    return this.createNewFile(folder, name || 'Untitled', extension);
  }

  /** A minimal TFolder for a path, enough for createNewFile() which only reads `path`. */
  private getFolderStub(path: string): TFolder {
    return {
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      children: [],
      parent: null,
      isRoot: () => path === '',
    };
  }

  /**
   * Create a new, uniquely-named folder inside the given parent folder.
   *
   * Unlike createNewFile()/vault.create(), vault.createFolder() throws if the
   * path already exists (folders have no "create or get" semantics) — this
   * generates a unique name up front by appending a number suffix, mirroring
   * createNewFile()'s conflict handling.
   *
   * @param parentFolder - Folder to create the new folder inside
   * @param name - Desired folder name (default: "Untitled")
   * @returns The created TFolder
   */
  async createNewFolder(parentFolder: TFolder, name = 'Untitled'): Promise<TFolder> {
    let folderPath = parentFolder.path ? `${parentFolder.path}/${name}` : name;

    let attempt = 0;
    while (this.vault.getAbstractFileByPath(folderPath) !== null) {
      attempt++;
      const uniqueName = `${name} ${attempt}`;
      folderPath = parentFolder.path ? `${parentFolder.path}/${uniqueName}` : uniqueName;
    }

    return await this.vault.createFolder(folderPath);
  }

  /**
   * Create a new markdown file in the default new-file location and open it.
   *
   * In real Obsidian, createNewMarkdownFile() alone does not open the file —
   * this method exists to do both. In Slatebase, vault.create() (which
   * createNewMarkdownFile() delegates to) already opens every newly created
   * file as a tab as a side effect, so this is a thin alias that resolves the
   * default folder via getNewFileParent() before delegating.
   *
   * @param filename - Desired file name (without .md extension)
   * @returns The created TFile
   */
  async createAndOpenMarkdownFile(filename: string): Promise<TFile> {
    const folder = this.getNewFileParent('');
    return this.createNewMarkdownFile(folder, filename);
  }

  /**
   * Prompt the user for file deletion, then delete the file.
   *
   * The prompt is the point of this method — a plugin calls it precisely when it
   * wants the user, not itself, to make the call. Deleting straight away (which
   * this used to do) turns a plugin's "ask before removing this" into an
   * unannounced deletion, and the trash being recoverable does not make that the
   * behaviour the plugin asked for.
   *
   * @param file - The file to delete
   */
  async promptForFileDeletion(file: TFile): Promise<boolean> {
    if (!(await showConfirmDialog({ title: translateNow('contextMenu.delete'), message: translateNow('dialogs.deleteConfirm', { name: file.name }), confirmLabel: translateNow('contextMenu.delete') }))) return false;
    await this.vault.delete(file);
    return true;
  }

  /**
   * Prompt the user for folder deletion, then delete the folder.
   * Mirrors promptForFileDeletion() — see its doc comment for why the prompt
   * matters and isn't skipped.
   *
   * @param folder - The folder to delete
   */
  async promptForFolderDeletion(folder: TFolder): Promise<boolean> {
    if (!(await showConfirmDialog({ title: translateNow('contextMenu.delete'), message: translateNow('dialogs.deleteFolderConfirm', { name: folder.name }), confirmLabel: translateNow('contextMenu.delete') }))) return false;
    await this.vault.delete(folder);
    return true;
  }

  /**
   * Move a file to trash (soft-delete).
   * Delegates to vault.trash() which uses the backend's soft-delete mechanism.
   */
  async trashFile(file: TFile): Promise<boolean> {
    try {
      await this.vault.trash(file);
      return true;
    } catch (err) {
      console.warn('[FileManager] trashFile failed:', err);
      return false;
    }
  }

  /**
   * Ask the user for confirmation, then move the file or folder to trash.
   * Resolves to `false` when the user cancels or trashing fails (Obsidian 1.15.1).
   */
  async promptForDeletion(file: TFile | TFolder): Promise<boolean> {
    if (!(await showConfirmDialog({ title: translateNow('contextMenu.delete'), message: translateNow('dialogs.deleteConfirm', { name: file.name }), confirmLabel: translateNow('contextMenu.delete') }))) return false;
    return this.trashFile(file as TFile);
  }

  /**
   * Ask the user to rename a file via the File Explorer's inline rename.
   * Plugins like Excalidraw call this for rename dialogs.
   */
  async promptForFileRename(file: TFile): Promise<void> {
    // Hand over to the File Explorer's own inline rename, so tree refresh, open
    // tabs, favorites and link migration all run through the one existing flow.
    renameInExplorer(file.path, 'file')
  }

  /**
   * Get an available (non-conflicting) path for an attachment file.
   * Delegates to the vault's getAvailablePathForAttachments helper.
   */
  async getAvailablePathForAttachment(filename: string, sourcePath?: string): Promise<string> {
    return (this.vault as unknown as { getAvailablePathForAttachments: (f: string, s?: string) => Promise<string> })
      .getAvailablePathForAttachments(filename, sourcePath);
  }

  /**
   * Wraps a FileManagerShim instance with a Proxy for non-emulated API
   * interception. Mirrors AppShim/WorkspaceShim/VaultShim's pattern.
   */
  static wrapWithProxy(instance: FileManagerShim): FileManagerShim & Record<string, unknown> {
    const emulatedProperties = new Set<string | symbol>([
      'renameFile',
      'processFrontMatter',
      'generateMarkdownLink',
      'getNewFileParent',
      'createNewMarkdownFile',
      'createNewFile',
      'createNewNote',
      'createNewFolder',
      'createAndOpenMarkdownFile',
      'promptForFileDeletion',
      'promptForFolderDeletion',
      'trashFile',
      'promptForDeletion',
      'promptForFileRename',
      'getAvailablePathForAttachment',
      'linkUpdaters',
    ]);

    return new Proxy(instance, {
      get(target: FileManagerShim, prop: string | symbol): unknown {
        // `target` (not the Proxy) is passed as the receiver so getters run
        // with `this` bound to the real instance — see WorkspaceShim.wrapWithProxy
        // for why a proxy receiver here silently breaks getters that read
        // un-allowlisted private fields.
        if (emulatedProperties.has(prop)) {
          const value = Reflect.get(target, prop, target);
          if (typeof value === 'function') {
            return value.bind(target);
          }
          return value;
        }

        if (typeof prop === 'symbol') {
          return Reflect.get(target, prop, target);
        }

        // A callable `then` makes this object "thenable" — if the proxy is ever
        // returned from an async function or otherwise flows through a Promise,
        // the native Promise resolution algorithm calls it as `then(resolve,
        // reject)` instead of just settling with the proxy, and since the no-op
        // below never calls resolve/reject, that await hangs forever. Must stay
        // a plain `undefined`, not fall into the generic callable-no-op path.
        if (prop === 'then') {
          return undefined;
        }

        if (isObjectPrototypeMember(prop)) {
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value;
        }

        if (recordGapRead('FileManager', prop)) {
          console.warn(
            `[FileManagerShim] Access to non-emulated fileManager method/property "${prop}". ` +
            `Slatebase returns a no-op function here, which is truthy — feature ` +
            `detection like \`if (fileManager.${prop})\` will take the wrong branch. ` +
            `Inspect all gaps with window.__slatebasePluginApiGaps().`
          );
        }

        return (...args: unknown[]) => {
          recordGapCall('FileManager', prop);
          void args;
          return undefined;
        };
      },
    }) as FileManagerShim & Record<string, unknown>;
  }
}

// ─── Internal Frontmatter Helpers ──────────────────────────────────────────────

/**
 * Parse YAML frontmatter from a markdown file's content.
 * Returns the parsed frontmatter object, the body (everything after frontmatter),
 * and whether frontmatter was originally present.
 */
function parseFrontmatter(content: string): {
  frontmatter: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
} {
  // Frontmatter must start at the very beginning of the file with ---
  if (!content.startsWith('---')) {
    return { frontmatter: {}, body: content, hasFrontmatter: false };
  }

  // Find the closing ---
  const endIndex = content.indexOf('\n---', 3);
  if (endIndex === -1) {
    return { frontmatter: {}, body: content, hasFrontmatter: false };
  }

  const yamlStr = content.slice(4, endIndex); // Skip opening "---\n"
  const body = content.slice(endIndex + 4); // Skip closing "\n---"
  // Strip leading newline from body if present
  const cleanBody = body.startsWith('\n') ? body.slice(1) : body;

  const frontmatter = parseFrontmatterYaml(yamlStr);

  return { frontmatter, body: cleanBody, hasFrontmatter: true };
}

/**
 * Parse a frontmatter YAML block using the real `yaml` parser, so nested
 * objects/arrays round-trip correctly (plugins like Day Planner store
 * structured data — e.g. `planner: { log: [...] }` — in frontmatter).
 * Falls back to an empty object on malformed YAML, matching Obsidian's
 * tolerant behavior for unparsable frontmatter.
 */
function parseFrontmatterYaml(yamlStr: string): Record<string, unknown> {
  try {
    const parsed: unknown = parseYamlDoc(yamlStr);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch (error) {
    console.error('[FileManagerShim] Failed to parse frontmatter YAML:', error);
    return {};
  }
}

/**
 * Serialize a frontmatter object back to a YAML string using the real
 * `yaml` stringifier — handles nested objects/arrays, not just flat
 * scalars, so a plugin-written value like `{log: [...]}` becomes proper
 * nested YAML instead of stringifying to "[object Object]".
 */
function serializeFrontmatter(frontmatter: Record<string, unknown>): string {
  if (Object.keys(frontmatter).length === 0) return '';
  // lineWidth 0: never fold long values. Obsidian writes them on one line, and a
  // folded rewrite makes a plugin's own file differ from the text it wrote (TaskNotes
  // then reports "Preserved customized mdbase support resource").
  return stringifyYamlDoc(frontmatter, { lineWidth: 0 });
}
