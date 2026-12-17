/**
 * Events — the base class of Obsidian's event emitters (`Vault`, `Workspace`, `MetadataCache`,
 * `WorkspaceItem`, `SecretStorage`, plugin-defined emitters).
 *
 * A module of its own so classes that must extend it at import time (`WorkspaceItem` in
 * `view-registry.ts`) can, without importing `obsidian-api-extensions.ts`.
 *
 * @module events
 */

import type { EventRef } from './types';
import { EventSystem, tryTriggerRef } from './event-system';

/**
 * Events — Base class for Obsidian's event system.
 * Dataview and other plugins extend this for custom event emitters.
 */
export class Events {
  /**
   * `x instanceof Events` holds for anything with the emitter surface (`on`/`off`/`offref`/`trigger`).
   * Vault, Workspace and MetadataCache are separate classes with their own `EventSystem` (they add
   * behaviour of their own around it), not subclasses, yet Obsidian's are `Events`; plugins check that.
   */
  static [Symbol.hasInstance](this: unknown, value: unknown): boolean {
    // Static members are inherited: a subclass (`WorkspaceContainer`, a plugin's own emitter) keeps the
    // ordinary prototype-chain check, only `Events` itself is duck-typed.
    if (this !== Events) return Function.prototype[Symbol.hasInstance].call(this, value);
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    return typeof v['on'] === 'function' && typeof v['off'] === 'function'
      && typeof v['offref'] === 'function' && typeof v['trigger'] === 'function';
  }


  /** Created lazily so a subclass that skips the constructor (ES5 downlevel) still works. */
  private _system: EventSystem | undefined;

  private get system(): EventSystem {
    return (this._system ??= new EventSystem());
  }

  on(name: string, callback: (...data: unknown[]) => unknown, ctx?: unknown): EventRef {
    return this.system.on(name, callback as (...args: unknown[]) => void, ctx);
  }

  off(name: string, callback: (...data: unknown[]) => unknown): void {
    this.system.off(name, callback as (...args: unknown[]) => void);
  }

  /** Removes exactly the listener `ref` was handed out for (ids are unique, so earlier removals cannot shift it). */
  offref(ref: EventRef): void {
    this.system.offref(ref);
  }

  trigger(name: string, ...data: unknown[]): void {
    this.system.trigger(name, ...data);
  }

  /** Calls the listener behind `evt` with `args`, logging instead of throwing (Obsidian's internal safe-call). */
  tryTrigger(evt: EventRef, args: unknown[]): void {
    tryTriggerRef(evt, args);
  }
}
