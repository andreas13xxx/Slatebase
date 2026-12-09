---
tags: [features]
---

# Web Viewer

The web viewer opens a web page in its own tab, right next to your notes. You can read a source without switching programs.

---

## Open a web page

1. Open the [[Features/Command Palette|command palette]] (`Ctrl+P`).
2. Choose **Web viewer: Open a web page**.
3. Type an address, for example `https://example.com`.
4. Press `Enter`.

Only `http` and `https` addresses are allowed. An invalid address shows a message.

---

## Safety

The page runs in a sealed frame (sandbox) and sends no referrer to your Slatebase address (`no-referrer`). Some sites forbid being embedded. They stay empty then.

---

## Embed web pages in notes

Optionally Slatebase shows `![](https://…)` as an embedded page, in reading view and Live Preview.

> [!warning] Off by default
> The browser then loads foreign pages while reading. That can make readers trackable. In a shared vault, other readers load them without being asked. Turn it on only if you want that.

Turn it on under **Settings → Vault → Web embeds**. Off means a normal link. The setting is per vault and applies from the next change to the document.

---

> [!todo] Exercise
> Open a page with the web viewer. Then write `![](https://example.com)` in a note, turn on web embeds and compare.

---

## Related features

- [[Features/Command Palette]] — The command is started from here
- [[Features/Embeds]] — Other embeds
- [[Features/Settings]] — Turn web embeds on or off
