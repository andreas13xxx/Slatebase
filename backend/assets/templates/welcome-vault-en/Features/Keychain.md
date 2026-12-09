---
tags: [features]
---

# Keychain

The keychain stores named secrets of a vault, for example API keys or tokens. Plugins read them from here instead of writing them in plain text into their settings.

---

## Where are the values?

- **Encrypted on the server** (AES-256-GCM), not in the vault
- **Not** in Git Sync and not on other devices
- All **active plugins** of the vault can read all entries

> [!warning] Trust only plugins you know
> Every active plugin in the vault sees all entries. Do not install plugins you would not hand the key to.

---

## Manage entries

Open **Settings → Vault → Keychain**.

- **Add:** enter a name and a value. Names use lowercase letters, digits and single hyphens.
- **View:** values are hidden until you reveal them.
- **Replace:** save a new value under the same name.
- **Delete:** with confirmation.

Limits: 200 entries per vault, 10 KB per value.

---

## Who may do what?

| Access | Can |
|--------|-----|
| Read access | see names only |
| Write access | read, change, delete values |

Running plugins see changes at once.

---

> [!todo] Exercise
> Create the entry `test-key`, reveal the value and delete it again.

---

## Related features

- [[Advanced/Obsidian Plugins]] — Plugins in the vault
- [[Features/Settings]] — Where the keychain lives
- [[Features/Vault Management]] — Sharing vaults and permissions
