/**
 * Time zone helpers for the timeline, built on `Intl` (no extra dependency).
 *
 * @module timeline/zone
 */

/** Fallback zone, only for a time that carries no offset of its own (see {@link localOf}). */
export const TIMELINE_ZONE = 'Europe/Berlin'

/** Local calendar parts of a moment. */
export interface ZonedParts {
  /** `YYYY-MM-DD`. */
  date: string
  /** `HH:mm`. */
  time: string
  /** ISO text with offset, e.g. `2026-09-01T18:35:21+02:00`. */
  iso: string
  /** 0 = Monday … 6 = Sunday. */
  weekday: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    formatters.set(zone, f)
  }
  return f
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Splits a moment into local calendar parts of `zone`. */
export function toZoned(ms: number, zone: string = TIMELINE_ZONE): ZonedParts {
  const parts: Record<string, string> = {}
  for (const p of formatterFor(zone).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') parts[p.type] = p.value
  }
  const y = Number(parts['year'])
  const mo = Number(parts['month'])
  const d = Number(parts['day'])
  const h = Number(parts['hour'])
  const mi = Number(parts['minute'])
  const s = Number(parts['second'])
  // Offset = local wall time read as UTC minus the real instant (seconds kept out of ms rounding).
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s)
  const offsetMin = Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000)
  const sign = offsetMin < 0 ? '-' : '+'
  const abs = Math.abs(offsetMin)
  const date = `${y}-${pad(mo)}-${pad(d)}`
  const time = `${pad(h)}:${pad(mi)}`
  return {
    date,
    time,
    iso: `${date}T${time}:${pad(s)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`,
    weekday: (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7,
  }
}

/** Offset in minutes at the end of an ISO text (`+02:00` → 120), or null for `Z` or no offset. */
export function offsetOf(iso: string): number | null {
  const m = /([+-])(\d{2}):(\d{2})$/.exec(iso)
  if (!m) return null
  const min = Number(m[2]) * 60 + Number(m[3])
  return m[1] === '-' ? -min : min
}

/** Splits a moment into local calendar parts at a fixed offset (minutes east of UTC). */
export function toOffset(ms: number, offsetMin: number): ZonedParts {
  const sec = Math.floor(ms / 1000)
  const local = new Date(sec * 1000 + offsetMin * 60000)
  const y = local.getUTCFullYear()
  const mo = local.getUTCMonth() + 1
  const d = local.getUTCDate()
  const sign = offsetMin < 0 ? '-' : '+'
  const abs = Math.abs(offsetMin)
  const date = `${y}-${pad(mo)}-${pad(d)}`
  const time = `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`
  return {
    date,
    time,
    iso: `${date}T${time}:${pad(local.getUTCSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`,
    weekday: (local.getUTCDay() + 6) % 7,
  }
}

/**
 * Local parts of a moment, read in the offset its own ISO text carries. The Google export writes the
 * local offset of every entry, so a stay in New York lands on its New York day. Only a text without
 * an offset (or `Z`) falls back to `zone`.
 */
export function localOf(iso: string, ms: number, zone: string = TIMELINE_ZONE): ZonedParts {
  const off = offsetOf(iso)
  return off === null ? toZoned(ms, zone) : toOffset(ms, off)
}

/** True for `YYYY-MM-DD` that names a day that exists (not `2026-02-31`, not `2026-99-99`). */
export function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const d = new Date(`${date}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date
}
