---
tags: [features]
---

# Timeline Import

The timeline import turns the location history of Google Maps (`Timeline.json`) into readable notes: **one markdown file per day** with all stays and trips, plus an overview of the whole period.

> [!warning] Privacy
> A location history shows where you have been. The files live in your vault on your server. Only if you choose a service for **place names** below do the coordinates of the places go to that service.

---

## Requirements

- Feature toggle `timeline` enabled (see [[Admin/Feature Toggles]]; **on** by default)
- A vault is selected and you may write to it
- The `Timeline.json` file from your Google export (the format with `visit` and `activity`, or the newer on-device format with `semanticSegments`; importing both for the same period does not duplicate stays)

---

## Import

1. Open the settings (`Ctrl+,`) and go to **Integrations → Timeline**
2. Check the **target folder** (default: `Timeline`). Only the owner of the vault can change it
3. Choose the `Timeline.json` and click **Import**

This creates files like `Timeline/2026/09/2026-09-01.md` and `Timeline/Übersicht.md`. The result says how many days are new, extended or unchanged. Rows that could not be read are listed with the reason.

### Importing more than once

You can load a newer export at any time. Existing days only get the **new** entries. A second import of the same file changes nothing.

- Rows you changed by hand (marked with `✎`) stay as they are.
- Entries you deleted do not come back.
- Text you wrote into a day stays.
- A day file the program cannot read is **not touched**. The result names the day and the reason.

---

## Place names

The import only knows coordinates. Under **Place names** you choose where names come from:

| Service | What happens |
|---|---|
| None | Nothing leaves the server. Places show as coordinates with a map link |
| OpenStreetMap | The coordinates of the places go to `nominatim.openstreetmap.org` (at most one request per second) |
| Google Places | The coordinates go to Google. You need your own key |

Names are added in the background **after** the import. A place is only looked up once. **Home and work are never looked up.** A name is the nearest entry on the map and can be off.

### Google key

The key is checked with a test request and stored **encrypted on the server**, apart from the vault keychain (which plugins can read). It is never shown again.

---

## Map with the Leaflet plugin

Each day file contains a `leaflet` block with one marker per stay. With the Leaflet plugin you see a map there (see [[Advanced/Plugins/Leaflet]]). Without the plugin the block shows as text.

If you turn on **Route files as GeoJSON**, a `.geojson` file is written next to each day. The map then draws trips as lines.

---

## Editing a day

Open the command palette (`Ctrl+P`) and choose **Timeline: edit day**. If a day note is open, that day opens, otherwise today.

- **Change place**: name and coordinates of a stay, also with a search nearby (needs a place-name service)
- Change the **means of transport** of a trip
- **Delete** and **Add entry**

Every change writes straight into the markdown file. If the day changed elsewhere in the meantime, the view reloads it and does not let the change run over newer data.
