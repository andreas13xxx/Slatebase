/**
 * Means of transport: names, icons, map colors and the mapping from Google's labels.
 *
 * @module timeline/modes
 */
import type { TimelineMode } from './types.js'

/** German label per mode. */
export const MODE_LABEL: Record<TimelineMode, string> = {
  car: 'Auto', walk: 'Zu Fuß', bike: 'Fahrrad', train: 'Zug', bus: 'Bus', plane: 'Flug',
  metro: 'U-Bahn', tram: 'Straßenbahn', ferry: 'Fähre', moto: 'Motorrad', other: 'Unterwegs',
}

/** Icon per mode. */
export const MODE_ICON: Record<TimelineMode, string> = {
  car: '🚗', walk: '🚶', bike: '🚲', train: '🚆', bus: '🚌', plane: '✈️',
  metro: '🚇', tram: '🚋', ferry: '⛴️', moto: '🏍️', other: '➡️',
}

/** Line color per mode on the map. */
export const MODE_COLOR: Record<TimelineMode, string> = {
  car: '#e63946', walk: '#2a9d8f', bike: '#8ac926', train: '#1d4ed8', bus: '#f59e0b',
  plane: '#7c3aed', metro: '#0ea5e9', tram: '#db2777', ferry: '#0891b2', moto: '#b45309', other: '#6b7280',
}

/** Every mode, in display order. */
export const ALL_MODES = Object.keys(MODE_LABEL) as TimelineMode[]

const GOOGLE_MODE: Record<string, TimelineMode> = {
  'in passenger vehicle': 'car',
  'driving': 'car',
  'walking': 'walk',
  'running': 'walk',
  'cycling': 'bike',
  'in train': 'train',
  'in bus': 'bus',
  'flying': 'plane',
  'in subway': 'metro',
  'in tram': 'tram',
  'in ferry': 'ferry',
  'motorcycling': 'moto',
}

/** Maps Google's activity type to a mode. Unknown labels become `other`. */
export function modeFromGoogle(type: string): TimelineMode {
  return GOOGLE_MODE[type.trim().toLowerCase().replace(/_/g, ' ')] ?? 'other'
}

/** Finds the mode a label or icon in a table cell stands for. */
export function modeFromCell(cell: string): TimelineMode | null {
  for (const m of ALL_MODES) {
    if (cell.includes(MODE_ICON[m]) && cell.includes(MODE_LABEL[m])) return m
  }
  for (const m of ALL_MODES) {
    if (cell.includes(MODE_LABEL[m])) return m
  }
  return null
}
