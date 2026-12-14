---
tags: [features]
---

# OwnTracks

With OwnTracks your phone sends its locations to your Slatebase server. This produces **one Markdown file per day** with your places and trips. If you like, the same overview is also written as a block into that day's **daily note**.

OwnTracks is a module of its own. It is independent of the [[Advanced/Integrations/Timeline Import|Timeline Import]] (Google Maps).

> [!warning] Privacy
> Locations show where you have been. Everything stays on your server. The server must be reachable over **HTTPS**, otherwise the token travels in the clear.

---

## Requirements

- Feature toggle `owntracks` enabled (see [[Admin/Feature Toggles]]; **on** by default)
- You are the **owner** of the vault
- The [OwnTracks](https://owntracks.org) app on your phone

---

## Setting up

1. Open the settings (`Ctrl+,`) and go to **Integrations → OwnTracks**
2. Click **Create token**. The token is shown **only once**. A new token makes the old one invalid
3. Set the OwnTracks app to **HTTP** mode
4. URL: the address shown in the section (`https://<server>/api/v1/owntracks/<vaultId>`)
5. User: a device name. Password: the token

The app always gets an empty answer. It sends failed uploads again later.

---

## Settings

| Field | Meaning |
|---|---|
| Target folder | Where the day files go: `<folder>/YYYY/MM/YYYY-MM-DD.md` |
| Places in the daily note | Writes a block into the daily note (default: on) |
| Shortest stay | From when a stop counts as a place (5 to 120 minutes) |
| Worst accuracy | Less accurate points are rejected (10 to 1000 m) |
| Time zone | Decides which day a point belongs to, e.g. `Europe/Berlin` |

---

## What is written

- **Day file:** a table of places and trips, a `leaflet` map (see [[Advanced/Plugins/Leaflet]]) and totals in the frontmatter. Only the area between the markers is rewritten. **Text you write around it stays.** A file that did not come from OwnTracks is left alone
- **Daily note:** only the block between `<!--owntracks:start-->` and `<!--owntracks:end-->`. The daily note is **never created**. If it is missing, it stays missing. The path follows your daily notes setting
- **Raw points** live in the hidden folder `.slatebase/owntracks/`. They are the source, the Markdown is derived from them. Git Sync does not transfer them

Writing is batched: about 60 seconds after the first new point. Several devices on one day: the device with the most points counts.

---

## Status and errors

The **Status** section shows the last point, today's points, rejected points and the last error with its reason. A file that cannot be read is never overwritten. The reason then shows in the status.

---

## Security

- Only a hash of the token is stored, encrypted and outside the vault
- Wrong tokens block the IP for a while. Each vault accepts at most 120 requests per minute
- Unknown vaults and wrong tokens get the same answer
