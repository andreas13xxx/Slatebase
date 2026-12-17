/**
 * `obsidian-daily-notes-interface` — the helper library plugins such as Calendar, Periodic Notes and
 * Day Planner `require()` to find, read the settings of and create daily, weekly, monthly, quarterly
 * and yearly notes. Slatebase answers that `require()` with this module (see `plugin-loader.ts`).
 *
 * It follows the library's own rules (liamcain/obsidian-daily-notes-interface), so a plugin sees what it
 * would see in Obsidian:
 *
 * - Settings per period come from the Periodic Notes plugin when it is installed and has that period
 *   enabled; weekly notes may instead come from the Calendar plugin; daily notes fall back to the core
 *   "Daily notes" settings. With none of them there are defaults (`YYYY-MM-DD`, `gggg-[W]ww`, `YYYY-MM`,
 *   `YYYY-[Q]Q`, `YYYY`, no folder, no template). No plugin is required for the formats to work.
 * - `getAll*Notes()` for weekly/monthly/quarterly/yearly notes return nothing unless a plugin that owns
 *   that period is present (the library's `appHas*PluginLoaded()`); daily notes are always scanned.
 * - A configured folder that does not exist makes `getAll*Notes()` throw `*NotesFolderMissingError`.
 *
 * @module daily-notes-interface
 */

export type Granularity = 'day' | 'week' | 'month' | 'quarter' | 'year'

/** Settings of one period, as `get*NoteSettings()` returns them. */
export interface PeriodicNoteSettings {
  format: string
  folder: string
  template: string
}

/** The part of a moment object this module uses. */
interface MomentLike {
  format(fmt?: string): string
  clone(): MomentLike
  startOf(unit: string): MomentLike
  set(values: Record<string, number>): MomentLike
  get(unit: string): number
  add(amount: number, unit: string): MomentLike
  subtract(amount: number, unit: string): MomentLike
  weekday(day: number): MomentLike
  isValid(): boolean
}

type MomentFactory = ((input?: string, format?: string, strict?: boolean) => MomentLike) & {
  localeData(): { firstDayOfWeek(): number }
}

/** A file as the vault hands it out. */
interface NoteFile { path: string; basename: string }

interface AppLike {
  vault: {
    getMarkdownFiles(): NoteFile[]
    getAbstractFileByPath(path: string): unknown
    create(path: string, data: string): Promise<NoteFile>
    createFolder(path: string): Promise<unknown>
    cachedRead?(file: unknown): Promise<string>
    read(file: unknown): Promise<string>
  }
  metadataCache: { getFirstLinkpathDest(link: string, from: string): unknown }
  internalPlugins?: { getPluginById?(id: string): { enabled?: boolean; instance?: { options?: Record<string, unknown> } } | undefined; plugins?: Record<string, { enabled?: boolean } | undefined> }
  plugins?: { getPlugin?(id: string): { settings?: Record<string, Record<string, unknown> | undefined>; options?: Record<string, unknown> } | null | undefined }
}

export const DEFAULT_DAILY_NOTE_FORMAT = 'YYYY-MM-DD'
export const DEFAULT_WEEKLY_NOTE_FORMAT = 'gggg-[W]ww'
export const DEFAULT_MONTHLY_NOTE_FORMAT = 'YYYY-MM'
export const DEFAULT_QUARTERLY_NOTE_FORMAT = 'YYYY-[Q]Q'
export const DEFAULT_YEARLY_NOTE_FORMAT = 'YYYY'

const DEFAULT_FORMATS: Record<Granularity, string> = {
  day: DEFAULT_DAILY_NOTE_FORMAT,
  week: DEFAULT_WEEKLY_NOTE_FORMAT,
  month: DEFAULT_MONTHLY_NOTE_FORMAT,
  quarter: DEFAULT_QUARTERLY_NOTE_FORMAT,
  year: DEFAULT_YEARLY_NOTE_FORMAT,
}

/** The key Periodic Notes stores each period under. */
const PERIODIC_KEYS: Record<Granularity, string> = { day: 'daily', week: 'weekly', month: 'monthly', quarter: 'quarterly', year: 'yearly' }

export class DailyNotesFolderMissingError extends Error {}
export class WeeklyNotesFolderMissingError extends Error {}
export class MonthlyNotesFolderMissingError extends Error {}
export class QuarterlyNotesFolderMissingError extends Error {}
export class YearlyNotesFolderMissingError extends Error {}

const MISSING_FOLDER_ERRORS: Record<Granularity, new (message: string) => Error> = {
  day: DailyNotesFolderMissingError,
  week: WeeklyNotesFolderMissingError,
  month: MonthlyNotesFolderMissingError,
  quarter: QuarterlyNotesFolderMissingError,
  year: YearlyNotesFolderMissingError,
}

function getApp(): AppLike {
  return (window as unknown as { app: AppLike }).app
}

function getMoment(): MomentFactory {
  return (window as unknown as { moment: MomentFactory }).moment
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function periodicNotes(): { settings?: Record<string, Record<string, unknown> | undefined> } | null | undefined {
  return getApp().plugins?.getPlugin?.('periodic-notes')
}

function periodicSettings(granularity: Granularity): Record<string, unknown> | undefined {
  return periodicNotes()?.settings?.[PERIODIC_KEYS[granularity]]
}

/** Whether Periodic Notes is installed and has this period switched on (the library's `shouldUsePeriodicNotesSettings`). */
function readPeriodicNotesSettings(granularity: Granularity): boolean {
  return periodicSettings(granularity)?.['enabled'] === true
}

/** The settings of one period, with the library's precedence and defaults. Never throws. */
export function getPeriodicNoteSettings(granularity: Granularity): PeriodicNoteSettings {
  const fallback: PeriodicNoteSettings = { format: DEFAULT_FORMATS[granularity], folder: '', template: '' }
  try {
    const from = (source: Record<string, unknown> | undefined, keys: { format: string; folder: string; template: string }): PeriodicNoteSettings => ({
      format: asString(source?.[keys.format]) || DEFAULT_FORMATS[granularity],
      folder: asString(source?.[keys.folder]).trim(),
      template: asString(source?.[keys.template]).trim(),
    })
    const plain = { format: 'format', folder: 'folder', template: 'template' }
    if (readPeriodicNotesSettings(granularity)) return from(periodicSettings(granularity), plain)
    if (granularity === 'day') {
      return from(getApp().internalPlugins?.getPluginById?.('daily-notes')?.instance?.options, plain)
    }
    if (granularity === 'week') {
      // The Calendar plugin keeps weekly note settings of its own.
      return from(getApp().plugins?.getPlugin?.('calendar')?.options, { format: 'weeklyNoteFormat', folder: 'weeklyNoteFolder', template: 'weeklyNoteTemplate' })
    }
    return fallback
  } catch (err) {
    console.info(`[obsidian-daily-notes-interface] No custom ${granularity} note settings found; using the defaults.`, err)
    return fallback
  }
}

/** Whether a plugin that owns this period's notes is present (the library's `appHas*NotesPluginLoaded`). */
function appHasPluginFor(granularity: Granularity): boolean {
  const app = getApp()
  if (granularity === 'day') {
    return app.internalPlugins?.plugins?.['daily-notes']?.enabled === true || readPeriodicNotesSettings('day')
  }
  if (granularity === 'week' && app.plugins?.getPlugin?.('calendar')) return true
  return readPeriodicNotesSettings(granularity)
}

/** `${granularity}-${start of the period}`, the key `getAll*Notes()` results are filed under. */
export function getDateUID(date: MomentLike, granularity: Granularity = 'day'): string {
  return `${granularity}-${date.clone().startOf(granularity).format()}`
}

const withoutEscapes = (format: string): string => format.replace(/\[[^\]]*\]/g, '')

/**
 * Moment reads `gggg-[W]ww MMM` by the month and ignores the week; for week UIDs the week must win,
 * so month and day tokens are removed from such a format (the library's own workaround).
 */
function isAmbiguousWeekFormat(format: string): boolean {
  const clean = withoutEscapes(format)
  return /w{1,2}/i.test(clean) && (/M{1,4}/.test(clean) || /D{1,4}/.test(clean))
}

function basenameOf(path: string): string {
  const base = path.substring(path.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot !== -1 ? base.substring(0, dot) : base
}

function dateFromFilename(filename: string, granularity: Granularity): MomentLike | null {
  const moment = getMoment()
  const format = getPeriodicNoteSettings(granularity).format.split('/').pop() ?? DEFAULT_FORMATS[granularity]
  const noteDate = moment(filename, format, true)
  if (!noteDate.isValid()) return null
  if (granularity === 'week' && isAmbiguousWeekFormat(format)) {
    return moment(filename, format.replace(/M{1,4}/g, '').replace(/D{1,4}/g, ''), false)
  }
  return noteDate
}

/** The date a file's name stands for in the given period's format, or null. */
export function getDateFromFile(file: { basename: string } | null | undefined, granularity: Granularity = 'day'): MomentLike | null {
  return file ? dateFromFilename(file.basename, granularity) : null
}

/** The date a path's file name stands for in the given period's format, or null. */
export function getDateFromPath(path: string, granularity: Granularity = 'day'): MomentLike | null {
  return dateFromFilename(basenameOf(path), granularity)
}

function normalize(path: string): string {
  return path.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.').join('/')
}

/** Every note of a period, keyed by {@link getDateUID}. Throws `*NotesFolderMissingError` if the configured folder is missing. */
function getAllNotes(granularity: Granularity): Record<string, NoteFile> {
  const notes: Record<string, NoteFile> = {}
  if (granularity !== 'day' && !appHasPluginFor(granularity)) return notes

  const app = getApp()
  const folder = normalize(getPeriodicNoteSettings(granularity).folder)
  if (folder !== '' && !app.vault.getAbstractFileByPath(folder)) {
    throw new MISSING_FOLDER_ERRORS[granularity](`Failed to find ${PERIODIC_KEYS[granularity]} notes folder`)
  }
  const prefix = folder === '' ? '' : `${folder}/`
  for (const file of app.vault.getMarkdownFiles()) {
    if (!file.path.startsWith(prefix)) continue
    const date = getDateFromFile(file, granularity)
    if (date) notes[getDateUID(date, granularity)] = file
  }
  return notes
}

function getNote(date: MomentLike, notes: Record<string, NoteFile>, granularity: Granularity): NoteFile | null {
  return notes[getDateUID(date, granularity)] ?? null
}

async function ensureFolderExists(path: string): Promise<void> {
  const dirs = path.split('/')
  dirs.pop()
  const dir = dirs.join('/')
  if (dir !== '' && !getApp().vault.getAbstractFileByPath(dir)) await getApp().vault.createFolder(dir)
}

async function getNotePath(directory: string, filename: string): Promise<string> {
  const name = filename.endsWith('.md') ? filename : `${filename}.md`
  const path = normalize(`${directory}/${name}`)
  await ensureFolderExists(path)
  return path
}

/** The template file's text, or '' when none is configured or it cannot be read (reported to the console). */
async function readTemplate(template: string): Promise<string> {
  const templatePath = normalize(template)
  if (templatePath === '') return ''
  const app = getApp()
  try {
    const file = app.metadataCache.getFirstLinkpathDest(templatePath, '')
    if (!file) throw new Error(`template file "${templatePath}" not found`)
    return await (app.vault.cachedRead ?? app.vault.read).call(app.vault, file)
  } catch (err) {
    console.error(`[obsidian-daily-notes-interface] Failed to read the note template '${templatePath}'`, err)
    return ''
  }
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** Weekday names in the order the locale's week starts with. */
function weekdaysInLocaleOrder(): string[] {
  const days = [...WEEKDAYS]
  for (let first = getMoment().localeData().firstDayOfWeek(); first > 0; first--) days.push(days.shift() as string)
  return days
}

/** Fills the `{{date}}`, `{{time}}`, `{{title}}` family of placeholders, with the extras each period has. */
function fillTemplate(contents: string, date: MomentLike, format: string, filename: string, granularity: Granularity): string {
  const moment = getMoment() as unknown as () => MomentLike
  const calc = (_all: string, _kind: string, calcPart: string | undefined, delta: string, unit: string, momentFormat: string | undefined): string => {
    const now = moment()
    const at = date.clone().set({ hour: now.get('hour'), minute: now.get('minute'), second: now.get('second') })
    if (calcPart) at.add(parseInt(delta, 10), unit)
    return momentFormat ? at.format(momentFormat.substring(1).trim()) : at.format(format)
  }
  const calcPattern = /{{\s*(date|time)\s*(([+-]\d+)([yqmwdhs]))?\s*(:.+?)?}}/gi
  const time = (): string => moment().format('HH:mm')
  let out = contents
  if (granularity === 'day') {
    out = out
      .replace(/{{\s*date\s*}}/gi, filename)
      .replace(/{{\s*time\s*}}/gi, time())
      .replace(/{{\s*title\s*}}/gi, filename)
      .replace(calcPattern, calc)
      .replace(/{{\s*yesterday\s*}}/gi, date.clone().subtract(1, 'day').format(format))
      .replace(/{{\s*tomorrow\s*}}/gi, date.clone().add(1, 'day').format(format))
    return out
  }
  out = out.replace(calcPattern, calc).replace(/{{\s*date\s*}}/gi, filename).replace(/{{\s*time\s*}}/gi, time()).replace(/{{\s*title\s*}}/gi, filename)
  if (granularity === 'week') {
    out = out.replace(/{{\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*:(.*?)}}/gi, (_all, name: string, momentFormat: string) =>
      date.weekday(weekdaysInLocaleOrder().indexOf(name.toLowerCase())).format(momentFormat.trim()))
  }
  return out
}

/** Creates the note of `date` for a period (folder, name and template from its settings) and returns it, or undefined on failure. */
async function createNote(date: MomentLike, granularity: Granularity): Promise<NoteFile | undefined> {
  const { format, folder, template } = getPeriodicNoteSettings(granularity)
  const contents = await readTemplate(template)
  const filename = date.format(format)
  const path = await getNotePath(folder, filename)
  try {
    return await getApp().vault.create(path, fillTemplate(contents, date, format, filename, granularity))
  } catch (err) {
    console.error(`[obsidian-daily-notes-interface] Failed to create file: '${path}'`, err)
    return undefined
  }
}

/** Builds the object `require('obsidian-daily-notes-interface')` returns. */
export function createDailyNotesInterface(): Record<string, unknown> {
  const api: Record<string, unknown> = {
    getDateUID,
    getDateFromFile,
    getDateFromPath,
    getPeriodicNoteSettings,
    createPeriodicNote: (granularity: Granularity, date: MomentLike) => createNote(date, granularity),
    appHasDailyNotesPluginLoaded: () => appHasPluginFor('day'),
    appHasWeeklyNotesPluginLoaded: () => appHasPluginFor('week'),
    appHasMonthlyNotesPluginLoaded: () => appHasPluginFor('month'),
    appHasQuarterlyNotesPluginLoaded: () => appHasPluginFor('quarter'),
    appHasYearlyNotesPluginLoaded: () => appHasPluginFor('year'),
    DEFAULT_DAILY_NOTE_FORMAT, DEFAULT_WEEKLY_NOTE_FORMAT, DEFAULT_MONTHLY_NOTE_FORMAT,
    DEFAULT_QUARTERLY_NOTE_FORMAT, DEFAULT_YEARLY_NOTE_FORMAT,
    DailyNotesFolderMissingError, WeeklyNotesFolderMissingError, MonthlyNotesFolderMissingError,
    QuarterlyNotesFolderMissingError, YearlyNotesFolderMissingError,
  }
  const names: Array<[Granularity, string]> = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']]
  for (const [granularity, name] of names) {
    api[`get${name}NoteSettings`] = () => getPeriodicNoteSettings(granularity)
    api[`getAll${name}Notes`] = () => getAllNotes(granularity)
    api[`get${name}Note`] = (date: MomentLike, notes: Record<string, NoteFile>) => getNote(date, notes, granularity)
    api[`create${name}Note`] = (date: MomentLike) => createNote(date, granularity)
  }
  return api
}
