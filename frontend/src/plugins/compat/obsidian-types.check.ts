/**
 * Compile-time check of the compat layer against Obsidian's published API (`obsidian.d.ts`).
 *
 * Nothing here runs: the file exists so `tsc` (part of the build and the pre-commit hook) fails when a
 * shim loses or lacks a member the official typings have. For each pair, the members of the official
 * type that the shim does not declare must be exactly the list written here — a known, deliberate gap.
 * Adding a member to the shim makes its entry stale (the check fails until the entry is deleted);
 * bumping the `obsidian` dev dependency to a version with new members fails until each one is
 * implemented or listed with a reason.
 *
 * Covers member names only (not signatures); signatures are checked where a shim `implements` the
 * interface. Runtime presence on `window.obsidian` is covered by `obsidian-d-ts-surface.test.ts`.
 *
 * @module obsidian-types.check
 */

import type * as O from 'obsidian'
import type { VaultAdapterShim } from './shims/vault-adapter-shim'
import type { VaultShim } from './shims/vault-shim'
import type { MetadataCacheShim } from './shims/metadata-cache-shim'
import type { FileManagerShim } from './shims/file-manager-shim'
import type { WorkspaceShim } from './shims/workspace-shim'
import type { Menu, MenuItem } from './menu'
import type { Setting } from './setting-tab'
import type { Scope, Keymap, Events, Tasks } from './obsidian-api-extensions'

/** Members of the official type `Theirs` that `Ours` does not declare. */
type Missing<Ours, Theirs> = Exclude<keyof Theirs, keyof Ours>

/** `true` when `A` and `B` are the same type, otherwise `false`. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

/** Compiles only when `T` is `true`: a mismatch is an error at the entry that failed. */
type Expect<T extends true> = T

/**
 * Members expected to be missing, per pair. `never` means the shim has everything. A line that stops
 * compiling means the list for that pair is out of date: see the module comment.
 */
export type KnownGaps = [
  Expect<Same<Missing<VaultAdapterShim, O.DataAdapter>, never>>,
  Expect<Same<Missing<VaultShim, O.Vault>, never>>,
  Expect<Same<Missing<MetadataCacheShim, O.MetadataCache>, never>>,
  Expect<Same<Missing<FileManagerShim, O.FileManager>, never>>,
  // No popout windows in a browser app (see `workspace.openPopoutLeaf`).
  Expect<Same<Missing<WorkspaceShim, O.Workspace>, 'moveLeafToPopout'>>,
  Expect<Same<Missing<Menu, O.Menu>, never>>,
  Expect<Same<Missing<MenuItem, O.MenuItem>, never>>,
  Expect<Same<Missing<Setting, O.Setting>, never>>,
  Expect<Same<Missing<Scope, O.Scope>, never>>,
  Expect<Same<Missing<Keymap, O.Keymap>, never>>,
  Expect<Same<Missing<Events, O.Events>, never>>,
  Expect<Same<Missing<Tasks, O.Tasks>, never>>,
]
