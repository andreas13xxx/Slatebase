---
tags: [admin]
---

# Feature-Toggles

Feature-Toggles erlauben dir als Admin, einzelne Funktionen von Slatebase für alle Nutzer ein- oder auszuschalten — ohne Code-Änderungen. Manche wirken sofort, andere erfordern einen Server-Neustart (siehe [[#Hot-Toggles vs. Cold-Toggles]] weiter unten).

---

## Feature-Toggles öffnen

| Methode | Beschreibung |
|---------|--------------|
| Einstellungen (`Ctrl+,`) | Administration → Feature-Toggles |
| Command Palette (`Ctrl+P`) | "Feature-Toggles" suchen |

---

## Verfügbare Features

Slatebase hat aktuell fünf registrierte Feature-Toggles:

| Feature | Standard | Typ | Beschreibung |
|---------|----------|-----|--------------|
| `chat` | aktiv | Hot | Echtzeit-Chat zwischen Nutzern |
| `mcp` | aktiv | Cold | Model Context Protocol Server (KI-Integration) |
| `obsidian-plugin-compat` | aktiv | Cold | Obsidian-Plugin-Kompatibilitätsschicht (⚠️ experimentell) |
| `git-sync` | aktiv | Cold | Serverseitige Git-Synchronisation von Vaults |
| `mail-import` | aktiv | Cold | Serverseitiger IMAP-Mail-Import als Markdown-Notizen |
| `passkeys` | aktiv | Hot | Anmeldung mit Passkeys; erscheint nur für erlaubte HTTPS-Origins |
| `mail-recovery` | aktiv | Hot | Passwort-Reset und Adressbestätigung per Mail; benötigt SMTP |

---

## Feature aktivieren/deaktivieren

1. Öffne die Feature-Toggles in den Einstellungen
2. Klicke den Toggle-Schalter neben dem gewünschten Feature
3. Bei einem **Hot-Toggle** wirkt die Änderung **sofort**. Bei einem **Cold-Toggle** wirkt sie erst nach dem nächsten Server-Neustart

### Auswirkungen bei Deaktivierung

- Das Feature ist für **alle Nutzer** nicht mehr verfügbar
- Zugehörige UI-Elemente (Menüeinträge, Buttons, Seiten) verschwinden meist vollständig — die Einstellungen unter „Integrationen“ für Git-Sync und Mail-Import bilden eine Ausnahme: dort bleibt der Navigationseintrag sichtbar, aber deaktiviert, mit einem Hinweis, sich an einen Administrator zu wenden
- API-Endpunkte des Features geben `403 FEATURE_DISABLED` zurück
- Bestehende Daten werden **nicht gelöscht** — bei Re-Aktivierung ist alles wieder da

---

## Hot-Toggles vs. Cold-Toggles

| Typ | Beschreibung |
|-----|--------------|
| Hot-Toggle | Wirkt sofort, kein Neustart nötig |
| Cold-Toggle | Erfordert einen Server-Neustart, um zu wirken |

Von den fünf aktuellen Toggles ist nur `chat` ein Hot-Toggle. `mcp`, `obsidian-plugin-compat`, `git-sync` und `mail-import` sind **Cold** — eine Änderung wird erst nach dem nächsten Server-Neustart wirksam.

---

## Feature-Details

### Chat (`chat`) — Hot, standardmäßig aktiv

- **Aktiviert:** Chat-Icon im Menü, Unread-Badges, Echtzeit-Nachrichten
- **Deaktiviert:** Kein Chat-Zugang, keine Benachrichtigungen
- **Daten:** Konversationen und Nachrichten bleiben erhalten

### MCP (`mcp`) — Cold, standardmäßig aktiv

- **Aktiviert:** MCP-Endpunkt aktiv, Token-Verwaltung verfügbar
- **Deaktiviert:** MCP-Endpunkt antwortet mit 403, bestehende Tokens bleiben gespeichert
- **Hinweis:** Experimentelles Feature; Änderung wirkt erst nach Server-Neustart

### Obsidian Plugin Compat (`obsidian-plugin-compat`) — Cold, standardmäßig aktiv

- **Aktiviert:** Plugin-Verwaltung sichtbar, Plugins können installiert und geladen werden
- **Deaktiviert:** Keine Plugin-Funktionalität, Plugin-Commands nicht in Command Palette
- **Hinweis:** Experimentelles Feature — Plugins können Stabilität beeinflussen; Änderung wirkt erst nach Server-Neustart

### Git-Sync (`git-sync`) — Cold, standardmäßig aktiv

- **Aktiviert:** Die Einstellungen zeigen unter „Integrationen“ den Abschnitt "Git-Synchronisation", Remotes können konfiguriert werden, der Hintergrund-Scheduler synchronisiert fällige Remotes
- **Deaktiviert:** Nav-Eintrag bleibt sichtbar, aber deaktiviert; API-Endpunkte antworten mit 403; bestehende Remote-Konfigurationen und Credentials bleiben gespeichert
- **Details:** [[Fortgeschritten/Integrationen/Git-Sync]]

### Mail-Import (`mail-import`) — Cold, standardmäßig aktiv

- **Aktiviert:** Die Einstellungen zeigen unter „Integrationen“ den Abschnitt "Mail-Import", Postfächer können konfiguriert werden, der Hintergrund-Scheduler pollt fällige Postfächer
- **Deaktiviert:** Nav-Eintrag bleibt sichtbar, aber deaktiviert; API-Endpunkte antworten mit 403; bestehende Postfach-Konfigurationen und Passwörter bleiben gespeichert
- **Details:** [[Fortgeschritten/Integrationen/Mail-Import]]

---

## Umgebungsvariablen-Override

Feature-Toggles können auch über Umgebungsvariablen gesteuert werden. Diese überschreiben die UI-Einstellung:

```
SLATEBASE_FEATURE_CHAT=false
```

> [!warning] Env-Override
> Wenn ein Feature über eine Umgebungsvariable gesetzt ist, kann es in der UI nicht geändert werden. Das ist nützlich für Deployments, bei denen bestimmte Features permanent deaktiviert sein sollen.

---

## Wann Features deaktivieren?

| Situation | Empfehlung |
|-----------|-----------|
| Kleine Installation (1–3 Nutzer) | Alle Features auf Standard belassen |
| Firmenumgebung ohne KI | `mcp` deaktivieren (Neustart nötig) |
| Plugins nicht benötigt | `obsidian-plugin-compat` deaktivieren (Neustart nötig) |
| Kein Team-Bedarf | `chat` deaktivieren |
| Keine externen Git-Remotes nötig | `git-sync` deaktivieren (Neustart nötig) |
| Kein IMAP-Postfach-Import nötig | `mail-import` deaktivieren (Neustart nötig) |

---

## Praktisches Beispiel

Teste die Auswirkung eines Feature-Toggles:

1. Öffne Feature-Toggles in den Einstellungen
2. Deaktiviere "Chat"
3. Prüfe: Der Chat-Eintrag im Nutzermenü ist verschwunden
4. Aktiviere "Chat" wieder
5. Prüfe: Der Chat-Eintrag ist sofort wieder da

---

> [!tip] Schrittweise Aktivierung
> Bei einer neuen Slatebase-Installation empfiehlt es sich, experimentelle Features (Plugins, MCP) zunächst deaktiviert zu lassen und sie nach und nach zu aktivieren, sobald du dich mit der Plattform vertraut gemacht hast.

> [!todo] Übung
> 1. Öffne die Feature-Toggles (`Ctrl+,` → Administration)
> 2. Deaktiviere ein Feature deiner Wahl
> 3. Prüfe im Nutzermenü und in der Command Palette, dass das Feature verschwunden ist
> 4. Aktiviere es wieder

---

## Verwandte Features

- [[Admin/Server-Konfiguration]] — Globale Server-Einstellungen
- [[Admin/Benutzerverwaltung]] — Nutzer und Rollen verwalten
- [[Features/Einstellungen]] — Einstellungs-Panel-Übersicht
- [[Fortgeschritten/MCP Context Server]] — MCP-Feature im Detail
- [[Fortgeschritten/Obsidian Plugins]] — Plugin-Feature im Detail
- [[Fortgeschritten/Integrationen/Git-Sync]] — Git-Sync-Feature im Detail
- [[Fortgeschritten/Integrationen/Mail-Import]] — Mail-Import-Feature im Detail
