---
tags: [admin]
---

# Server-Konfiguration

Die Server-Konfiguration ermöglicht dir, globale Einstellungen deiner Slatebase-Instanz anzupassen. Hier steuerst du Verhalten, das alle Nutzer betrifft.

---

## Server-Konfiguration öffnen

| Methode | Beschreibung |
|---------|--------------|
| Einstellungen (`Ctrl+,`) | Administration → Server-Konfiguration |
| Command Palette (`Ctrl+P`) | "Server-Konfiguration" suchen |

---

## Konfigurationsebenen

Slatebase nutzt ein mehrstufiges Konfigurationssystem:

| Ebene | Priorität | Beschreibung |
|-------|-----------|--------------|
| Umgebungsvariablen | Höchste | `SLATEBASE_*` Env-Vars überschreiben alles |
| Konfigurations-UI | Mittel | Änderungen über die Admin-Oberfläche |
| Default-Werte | Niedrigste | Sinnvolle Voreinstellungen |

---

## Verfügbare Einstellungen

### Allgemein

| Einstellung | Beschreibung | Standard |
|-------------|--------------|----------|
| Server-Port | HTTP-Port | `3000` |
| Host | Bind-Adresse | `localhost` |
| Vault-Verzeichnis | Speicherort für Vaults | `./data/vaults` |

### Sicherheit

| Einstellung | Beschreibung | Standard |
|-------------|--------------|----------|
| Session-Dauer | Gleitende Gültigkeit einer inaktiven Session (Stunden), im Admin-Menü einstellbar | 24 Stunden |
| Max. Session-Lebensdauer | Absolute Obergrenze unabhängig von Aktivität (Tage), im Admin-Menü einstellbar; muss ≥ Session-Dauer sein | 7 Tage |
| Rate-Limiting | Max. Login-Versuche pro Zeitfenster | 5 pro 15 Min |
| Trusted Proxies | IP-Bereiche vertrauenswürdiger Proxies | Keine |

### Echtzeit (SSE)

| Einstellung | Beschreibung | Standard |
|-------------|--------------|----------|
| SSE-Verbindungen (gesamt) | Maximale gleichzeitige Echtzeit-Verbindungen über alle Nutzer, im Admin-Menü einstellbar | 1000 |
| SSE-Verbindungen pro Nutzer | Pro Nutzer meist = offene Browser-Tabs, im Admin-Menü einstellbar | 3 |

### Papierkorb & Versionen

| Einstellung | Beschreibung | Standard |
|-------------|--------------|----------|
| Papierkorb-Aufbewahrung | Tage bis zur endgültigen Löschung | 30 Tage |
| Max. Versionen pro Datei | Anzahl gespeicherter Dateiversionen | 20 |
| Cleanup-Intervall | Wie oft der Cleanup-Job läuft | 24 Stunden |

### Plugin-Proxy

Obsidian-Plugins nutzen `requestUrl()` für CORS-freie Anfragen. Slatebase leitet diese serverseitig über `POST /api/v1/proxy` weiter — **nur an die hier erlaubten Hosts** (SSRF-Schutz). Die Liste pflegst du unter **Administration → Server-Konfiguration → Plugin-Proxy**.

| Einstellung | Beschreibung | Standard |
|-------------|--------------|----------|
| Erlaubte Proxy-Ziele | Ein Host pro Zeile, Wildcard-Präfix `*.` erlaubt | GitHub-Hosts (für Plugin-Updates & Sprachpakete) |

- Ein **Host** pro Zeile, z. B. `api.github.com` oder `*.githubusercontent.com` — kein Schema, kein Pfad, kein Port.
- Eine **leere Liste deaktiviert den Proxy** vollständig (Plugins erhalten `403 PROXY_NOT_CONFIGURED`).
- Private/interne/Loopback-Adressen bleiben **immer** blockiert, unabhängig von der Liste.
- Änderungen **greifen sofort** — kein Neustart nötig.
- Ist die Umgebungsvariable `SLATEBASE_PROXY_ALLOWED_ORIGINS` gesetzt, **gewinnt sie** und das UI-Feld ist gesperrt (die SSRF-Grenze bleibt beim Server-Betreiber).

> [!tip] GitHub-Standard
> Die vorkonfigurierten GitHub-Hosts decken die häufigsten Plugin-Anfragen ab (Update-Prüfungen, Sprachpaket-Downloads). Für LiveSync (CouchDB) oder andere Dienste ergänze deren Domain.

---

### Öffentliche Basis-Adresse für die Anmeldung mit Google oder Microsoft

Kalender und Mail-Import können sich mit **Google** oder **Microsoft** anmelden (siehe [[Fortgeschritten/Integrationen/Kalender]], [[Fortgeschritten/Integrationen/Mail-Import]]). Die OAuth-App wird **nicht** am Server eingerichtet: Jede Vault-Besitzerin und jeder Vault-Besitzer legt eine eigene App an und trägt Client-ID und Secret in den Einstellungen des Vaults ein ([[Features/Google-OAuth-App]]). Deine einzige Aufgabe als Administrator ist die **Adresse für Links** unter **Administration → Server-Konfiguration → E-Mail**.

- Aus dieser Adresse entsteht die Weiterleitungs-Adresse, die jeder Besitzer beim Anbieter einträgt (`<Adresse für Links>/calendar-oauth/callback` und `<Adresse für Links>/mail-oauth/callback`). Sie wird nie aus einer Anfrage übernommen.
- Sie muss einer der erlaubten Origins sein und HTTPS nutzen. Ohne sie zeigt Slatebase den Besitzern keine Weiterleitungs-Adresse, und eine Anmeldung ist nicht möglich.
- Client-Secrets werden pro Vault verschlüsselt gespeichert und sind für Administratoren in der Oberfläche nicht sichtbar.

---

## Server neustarten

In den Einstellungen unter "Administration" findest du die Option "Server neustarten":

1. Klicke auf "Server neustarten"
2. Bestätige die Aktion im Dialog
3. Der Server fährt herunter und startet neu
4. Alle aktiven Verbindungen werden kurz unterbrochen

### Wann ist ein Neustart nötig?

- Nach Änderungen an Umgebungsvariablen
- Bei Cold-Toggle-Änderungen (aktuell keine)
- Bei manuellen Dateisystem-Änderungen im Data-Verzeichnis
- Nach Server-Updates

> [!warning] Neustart-Auswirkungen
> Ein Server-Neustart unterbricht alle aktiven Verbindungen. Nutzer werden kurz getrennt und verbinden sich automatisch wieder. Offene SSE-Verbindungen bauen sich nach dem Neustart selbst wieder auf.

---

## Umgebungsvariablen

Wichtige Umgebungsvariablen für die Server-Konfiguration:

| Variable | Beschreibung |
|----------|--------------|
| `SLATEBASE_PORT` | Server-Port (Standard: 3000) |
| `SLATEBASE_HOST` | Bind-Adresse (Standard: localhost, Docker: 0.0.0.0) |
| `SLATEBASE_DATA_DIR` | Datenverzeichnis |
| `SLATEBASE_CSRF_SECRET` | CSRF-Token-Secret (min. 32 Zeichen) |
| `SLATEBASE_MODULE_SECRET_KEY` | Verschlüsselungs-Secret für Git-Sync- und Mail-Import-Zugangsdaten |
| `SLATEBASE_TRUSTED_PROXIES` | Kommaseparierte IP-Bereiche |
| `SLATEBASE_PROXY_ALLOWED_ORIGINS` | Erlaubte Domains für Plugin-Proxy — normalerweise über die Admin-UI gepflegt; gesetzt überschreibt und sperrt sie das UI-Feld |

> [!tip] .env-Datei
> Für lokale Entwicklung kannst du eine `.env`-Datei im Backend-Verzeichnis verwenden. Für Produktion empfehlen sich Docker-Secrets oder die Umgebungsvariablen deines Hosting-Providers.

---

## Docker-Deployment

Bei Docker-Deployments beachte:

- `SLATEBASE_HOST=0.0.0.0` setzen (damit der Container erreichbar ist)
- Volume-Mount auf `/app/data` für persistente Daten
- Trusted-Proxy-Subnet konfigurieren wenn hinter Reverse-Proxy
- Healthcheck: HTTP 401 auf `/api/v1/auth/session` = healthy

---

## Praktisches Beispiel

Prüfe und optimiere deine Server-Konfiguration:

1. Öffne Server-Konfiguration in den Einstellungen
2. Prüfe die aktuellen Werte
3. Passe ggf. die Papierkorb-Aufbewahrung an (z.B. 7 Tage für weniger Speicherverbrauch)
4. Prüfe, ob Trusted Proxies korrekt konfiguriert sind

---

> [!tip] Minimale Konfiguration
> Für die meisten Installationen reichen die Standardwerte. Ändere nur, was du bewusst anpassen möchtest. Die wichtigsten Einstellungen für Produktion sind: Host, Trusted Proxies und die Secret-Variablen.

> [!todo] Übung
> 1. Öffne die Server-Konfiguration
> 2. Prüfe die aktuellen Einstellungen
> 3. Notiere dir die konfigurierten Werte für Papierkorb und Versionen
> 4. Überlege, ob die Defaults für deinen Anwendungsfall passen

---

## Verwandte Features

- [[Admin/Feature-Toggles]] — Features ein-/ausschalten
- [[Admin/Audit-Log]] — Sicherheitsereignisse prüfen
- [[Features/Papierkorb und Versionen]] — Papierkorb aus Nutzersicht
- [[Fortgeschritten/Integrationen/Git-Sync]] — Vault mit einem Git-Remote synchronisieren
- [[Fortgeschritten/Plugins/LiveSync]] — Sync über CouchDB via Obsidian-LiveSync-Plugin
