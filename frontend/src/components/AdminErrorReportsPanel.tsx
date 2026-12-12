import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from '../i18n'
import { extractErrorMessage } from '../utils/error'

/** One error fingerprint as `GET /api/v1/admin/error-reports/summary` returns it. */
interface ErrorReportSummary {
  fp: string
  kind: string
  message: string
  count: number
  firstSeen: string
  lastSeen: string
  versions: string[]
  sources: string[]
  pluginIds: string[]
  sample: { stack?: string; page?: string; browser?: string }
  resolved: string | null
}

/** Look-back choices in days. */
const DAY_CHOICES = [7, 30] as const

/** Highest version in the list that looks like a number (falls back to the last entry). */
function newestVersion(versions: readonly string[]): string {
  const numeric = versions.filter((v) => /^\d+(?:\.\d+)*$/.test(v))
  const sorted = [...numeric].sort((a, b) => {
    const pa = a.split('.').map(Number)
    const pb = b.split('.').map(Number)
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
      if (diff !== 0) return diff
    }
    return 0
  })
  return sorted[sorted.length - 1] ?? versions[versions.length - 1] ?? 'unknown'
}

/**
 * Admin list of the errors collected from browsers and from the server's own log
 * (`error-reporting` feature). Most frequent first, with the sample stack and a button to mark an
 * error as fixed in the newest version it was seen in (it returns when a newer one reports it).
 */
export function AdminErrorReportsPanel() {
  const { t, locale } = useTranslation()
  const [items, setItems] = useState<ErrorReportSummary[]>([])
  const [days, setDays] = useState<number>(7)
  const [includeResolved, setIncludeResolved] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ days: String(days), includeResolved: String(includeResolved) })
      const response = await fetch(`/api/v1/admin/error-reports/summary?${params.toString()}`)
      if (!response.ok) throw new Error(t('admin.errorReports.errorStatus', { status: String(response.status) }))
      const data = (await response.json()) as { items: ErrorReportSummary[] }
      setItems(data.items)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('admin.errorReports.loadError')))
    } finally {
      setIsLoading(false)
    }
  }, [days, includeResolved, t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  async function setResolved(entry: ErrorReportSummary, resolvedIn: string | null): Promise<void> {
    setError(null)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      const csrf = window.__slatebaseCsrfToken
      if (csrf) headers['X-CSRF-Token'] = csrf
      const response = await fetch(`/api/v1/admin/error-reports/${entry.fp}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ resolvedIn }),
      })
      if (!response.ok) throw new Error(t('admin.errorReports.errorStatus', { status: String(response.status) }))
      await load()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('admin.errorReports.updateError')))
    }
  }

  function formatTime(iso: string): string {
    try {
      return new Date(iso).toLocaleString(locale === 'de' ? 'de-DE' : 'en-US')
    } catch {
      return iso
    }
  }

  return (
    <section className="admin-error-reports" aria-labelledby="admin-error-reports-title">
      <h2 id="admin-error-reports-title">{t('admin.errorReports.title')}</h2>
      <p className="audit-summary">{t('admin.errorReports.intro')}</p>

      <div className="audit-filters">
        <div className="audit-filter-field">
          <label htmlFor="error-reports-days">{t('admin.errorReports.daysLabel')}</label>
          <select id="error-reports-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {DAY_CHOICES.map((d) => (
              <option key={d} value={d}>{t('admin.errorReports.daysOption', { days: String(d) })}</option>
            ))}
          </select>
        </div>
        <div className="audit-filter-field">
          <label htmlFor="error-reports-resolved">
            <input
              id="error-reports-resolved"
              type="checkbox"
              checked={includeResolved}
              onChange={(e) => setIncludeResolved(e.target.checked)}
            />{' '}
            {t('admin.errorReports.includeResolved')}
          </label>
        </div>
      </div>

      {error && <p className="audit-error" role="alert">{error}</p>}

      {isLoading ? (
        <p className="audit-loading" role="status">{t('admin.errorReports.loading')}</p>
      ) : (
        <div className="audit-table-container table-scroll">
          <table className="audit-table log-table data-table">
            <thead>
              <tr>
                <th>{t('admin.errorReports.tableCount')}</th>
                <th>{t('admin.errorReports.tableLastSeen')}</th>
                <th>{t('admin.errorReports.tableError')}</th>
                <th>{t('admin.errorReports.tableVersions')}</th>
                <th>{t('admin.errorReports.tableAction')}</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr><td colSpan={5} className="audit-empty">{t('admin.errorReports.empty')}</td></tr>
              ) : (
                items.map((entry) => (
                  <tr key={entry.fp} className={entry.kind === 'warn' ? 'log-row--warn' : 'log-row--error'}>
                    <td>{entry.count}</td>
                    <td className="log-timestamp">{formatTime(entry.lastSeen)}</td>
                    <td className="log-message">
                      <span className="log-level-badge">{entry.sources.join('/')} · {entry.kind}</span>{' '}
                      {entry.message}
                      {entry.pluginIds.length > 0 && <> ({entry.pluginIds.join(', ')})</>}
                      {entry.sample.stack && (
                        <details>
                          <summary>{t('admin.errorReports.details')}</summary>
                          <pre className="log-meta-pre">{entry.sample.stack}</pre>
                        </details>
                      )}
                    </td>
                    <td>
                      {entry.versions.join(', ')}
                      {entry.resolved !== null && <> — {t('admin.errorReports.resolvedIn', { version: entry.resolved })}</>}
                    </td>
                    <td>
                      {entry.resolved === null ? (
                        <button type="button" onClick={() => void setResolved(entry, newestVersion(entry.versions))}>
                          {t('admin.errorReports.markFixed')}
                        </button>
                      ) : (
                        <button type="button" onClick={() => void setResolved(entry, null)}>
                          {t('admin.errorReports.reopen')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
