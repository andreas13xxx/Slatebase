/**
 * The base classes of Obsidian's settings controls: `BaseComponent`, `ValueComponent`,
 * `AbstractTextComponent` and `TextComponent`.
 *
 * A module of their own (re-exported from `setting-tab.ts`) so both `setting-tab.ts` and
 * `obsidian-api-extensions.ts` can extend them without importing each other.
 *
 * @module base-components
 */

/**
 * BaseComponent — real Obsidian's shared base of every Setting UI control.
 * `install-globals.ts` registers this same class as `window.obsidian.BaseComponent`
 * (imported from here, not redefined) so both sides of the API stay one class.
 */
export class BaseComponent {
  disabled = false
  then(cb: (component: this) => void): this { cb(this); return this }
  setDisabled(disabled: boolean): this { this.disabled = disabled; return this }
}

/** ValueComponent<T> — BaseComponent plus the get/set value pattern. */
export class ValueComponent<T> extends BaseComponent {
  getValue(): T { return undefined as unknown as T }
  setValue(_value: T): this { return this }
  registerOptionListener(_listeners: unknown, _key: string): this { return this }
}

/**
 * AbstractTextComponent<E> — shared base of TextComponent/TextAreaComponent.
 * Real Obsidian: `AbstractTextComponent<E> extends ValueComponent<string>`.
 */
export abstract class AbstractTextComponent<E extends HTMLInputElement | HTMLTextAreaElement> extends ValueComponent<string> {
  inputEl: E
  private changeCallback: ((value: string) => void) | null = null

  constructor(inputEl: E) {
    super()
    this.inputEl = inputEl
    this.inputEl.addEventListener('input', () => { this.onChanged() })
  }

  /** Called on every edit. Subclasses (SearchComponent, plugin components) override it. */
  onChanged(): void {
    if (this.changeCallback) this.changeCallback(this.inputEl.value)
  }

  getValue(): string { return this.inputEl.value }
  setValue(value: string): this { this.inputEl.value = value; return this }
  setPlaceholder(placeholder: string): this { this.inputEl.placeholder = placeholder; return this }
  onChange(callback: (value: string) => void): this { this.changeCallback = callback; return this }
  setTooltip(tooltip: string): this { this.inputEl.title = tooltip; return this }
  /** BaseComponent's generic setDisabled, specialized to the wrapped input element. */
  override setDisabled(disabled: boolean): this { this.inputEl.disabled = disabled; return super.setDisabled(disabled) }
}

/**
 * TextComponent — Wraps an input[type=text] element with fluent API.
 */
export class TextComponent extends AbstractTextComponent<HTMLInputElement> {
  constructor(containerEl: HTMLElement) {
    const inputEl = document.createElement('input')
    inputEl.type = 'text'
    inputEl.className = 'setting-text-input'
    containerEl.appendChild(inputEl)
    super(inputEl)
  }
}
