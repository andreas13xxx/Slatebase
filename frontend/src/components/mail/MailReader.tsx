/** MailReader — the reading pane: headers, body (sandboxed HTML or plain text), attachments, import button. */

import { useState } from 'react'
import { ArrowLeft, Download, FileInput, FileText } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { MailDetailInfo } from '../../api'
import { Button } from '../settings/ui'
import { MailHtmlFrame } from './MailHtmlFrame'

export interface MailReaderProps {
  detail: MailDetailInfo
  markSeen: boolean
  importing: boolean
  /** Vault path of the note this mail was imported to in this session, if any. */
  importedNotePath: string | null
  onMarkSeenChange: (value: boolean) => void
  onImport: () => void
  onOpenNote: (path: string) => void
  onDownload: (index: number) => void
  onBack: () => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function MailReader({
  detail, markSeen, importing, importedNotePath, onMarkSeenChange, onImport, onOpenNote, onDownload, onBack,
}: MailReaderProps) {
  const { t } = useTranslation()
  const [loadImages, setLoadImages] = useState(false)
  const [blocked, setBlocked] = useState(0)

  return (
    <article className="mail-reader" aria-label={t('mailView.readerLabel')}>
      <header className="mail-reader__header">
        <button type="button" className="mail-reader__back" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" /> {t('mailView.back')}
        </button>
        <h2 className="mail-reader__subject">{detail.subject || t('mailView.noSubject')}</h2>
        <dl className="mail-reader__meta">
          <dt>{t('mailView.from')}</dt><dd>{detail.from || t('mailView.noSender')}</dd>
          {detail.to && (<><dt>{t('mailView.to')}</dt><dd>{detail.to}</dd></>)}
          {detail.cc && (<><dt>{t('mailView.cc')}</dt><dd>{detail.cc}</dd></>)}
          <dt>{t('mailView.date')}</dt><dd>{new Date(detail.date).toLocaleString()}</dd>
        </dl>
        <div className="mail-reader__actions">
          <Button size="sm" variant="primary" onClick={onImport} disabled={importing}>
            <FileInput size={14} aria-hidden="true" /> {t('mailView.importOne')}
          </Button>
          <label className="mail-reader__option">
            <input type="checkbox" checked={markSeen} onChange={(e) => onMarkSeenChange(e.target.checked)} />
            {t('mailView.markSeen')}
          </label>
          {importedNotePath && (
            <Button size="sm" variant="secondary" onClick={() => onOpenNote(importedNotePath)}>
              <FileText size={14} aria-hidden="true" /> {t('mailView.openNote')}
            </Button>
          )}
        </div>
      </header>

      {detail.attachments.length > 0 && (
        <section className="mail-reader__attachments" aria-label={t('mailView.attachments')}>
          {detail.attachments.map((a) => (
            <button key={a.index} type="button" className="mail-attachment" onClick={() => onDownload(a.index)} title={t('mailView.download')}>
              <Download size={13} aria-hidden="true" /> {a.filename} <span className="mail-attachment__size">{formatSize(a.size)}</span>
            </button>
          ))}
        </section>
      )}

      {detail.html && blocked > 0 && !loadImages && (
        <div className="mail-reader__notice" role="status">
          <span>{t('mailView.imagesBlocked', { count: blocked })}</span>
          <Button size="sm" variant="secondary" onClick={() => setLoadImages(true)}>{t('mailView.loadImages')}</Button>
        </div>
      )}

      <div className="mail-reader__body">
        {detail.html ? (
          <MailHtmlFrame html={detail.html} loadRemoteImages={loadImages} title={detail.subject || t('mailView.readerLabel')} onBlockedImages={setBlocked} />
        ) : detail.text ? (
          <pre className="mail-reader__text">{detail.text}</pre>
        ) : (
          <p className="mail-reader__empty">{t('mailView.noContent')}</p>
        )}
      </div>
    </article>
  )
}
