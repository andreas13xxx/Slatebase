// ─── OwnTracks — numbered map pins for the Leaflet plugin ───────────────────
//
// The Leaflet plugin draws a `marker:` line with a marker type from its own settings (`markerIcons` in
// its data.json); it cannot put a number on a pin by itself. A type may be an image, so the module keeps
// one image type per number there: `owntracks-1` … `owntracks-50`. A map line then names the type of its
// number, and the pin shows the number its table row carries. An unknown type falls back to the plugin's
// default pin, so a map stays usable while the types are missing.

/** Plugin id of the Leaflet plugin (`javalent/obsidian-leaflet`). */
export const LEAFLET_PLUGIN_ID = 'obsidian-leaflet-plugin'

/** Highest pin number; a map shows at most this many markers. */
export const MAX_NUMBERED_PIN = 50

/** Marker type of a number, or the plugin's default pin outside the numbered range. */
export function pinType(number: number): string {
  return Number.isInteger(number) && number >= 1 && number <= MAX_NUMBERED_PIN ? `owntracks-${number}` : 'default'
}

const PIN_COLOR = '#2563eb'

/** Text every pin image of ours contains; a file without it at a pin path is not ours. */
export const PIN_MARK = PIN_COLOR

/**
 * The pin of one number: a round head with the number and a short tip, as SVG. The plugin
 * draws every pin into a 25 px square with its tip at the bottom centre; the SVG keeps its own aspect
 * there, so the head is drawn large and the tail short to keep the number readable.
 */
function pinSvg(number: number, width = 30, height = 36): string {
  const size = number >= 10 ? 13 : 15
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 30 36">` +
    `<path d="M15 35 L6.5 24.5 A13.5 13.5 0 1 1 23.5 24.5 Z" fill="${PIN_COLOR}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>` +
    `<text x="15" y="19" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="${size}" font-weight="700" fill="#fff">${number}</text>` +
    '</svg>'
  )
}

/** The map pin of a number as an SVG data URL, the form the plugin stores. */
function pinImage(number: number): string {
  return `data:image/svg+xml;base64,${Buffer.from(pinSvg(number), 'utf-8').toString('base64')}`
}

/** Folder inside the module's folder that holds the pin images the tables embed. */
export const PIN_FOLDER_NAME = 'pins'

/** Vault path of the pin image of a number, or `null` outside the numbered range. */
export function pinFilePath(folder: string, number: number): string | null {
  return Number.isInteger(number) && number >= 1 && number <= MAX_NUMBERED_PIN ? `${folder}/${PIN_FOLDER_NAME}/pin-${number}.svg` : null
}

/** The same pin as on the map, as a small standalone image a table row can embed (15 x 18 px). */
export function pinFileText(number: number): string {
  return pinSvg(number, 15, 18)
}

/** One marker type as the plugin stores it. */
interface PinIcon {
  type: string
  isImage: true
  imageUrl: string
  layer: false
}

function pinIcon(number: number): PinIcon {
  return { type: pinType(number), isImage: true, imageUrl: pinImage(number), layer: false }
}

/**
 * Adds or refreshes the numbered pin types in the text of the plugin's data.json. Everything else in it
 * is kept as it is. Returns the new text, or `null` when nothing has to change. Throws when the file is
 * not a JSON object, so a file the plugin cannot read either is never overwritten.
 */
export function withNumberedPins(raw: string | null): string | null {
  let data: Record<string, unknown> = {}
  if (raw !== null && raw.trim() !== '') {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('data.json of the Leaflet plugin is not a JSON object')
    data = parsed as Record<string, unknown>
  }
  const existing = Array.isArray(data['markerIcons']) ? (data['markerIcons'] as unknown[]) : []
  const ours = new Map<string, PinIcon>()
  for (let n = 1; n <= MAX_NUMBERED_PIN; n++) {
    const icon = pinIcon(n)
    ours.set(icon.type, icon)
  }
  let changed = !Array.isArray(data['markerIcons'])
  const kept: unknown[] = []
  const seen = new Set<string>()
  for (const entry of existing) {
    const type = typeof entry === 'object' && entry !== null ? (entry as { type?: unknown }).type : undefined
    const icon = typeof type === 'string' ? ours.get(type) : undefined
    if (icon === undefined || typeof type !== 'string') {
      kept.push(entry)
      continue
    }
    if (seen.has(type)) {
      changed = true
      continue
    }
    seen.add(type)
    const current = entry as { imageUrl?: unknown; isImage?: unknown }
    if (current.imageUrl !== icon.imageUrl || current.isImage !== true) changed = true
    kept.push({ ...(entry as object), ...icon })
  }
  for (const icon of ours.values()) {
    if (seen.has(icon.type)) continue
    kept.push(icon)
    changed = true
  }
  if (!changed) return null
  return JSON.stringify({ ...data, markerIcons: kept }, null, 2)
}
