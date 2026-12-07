/**
 * EventDialog — the details of one event. Read-only; a link opens it at the provider.
 * Description text is shown as plain text, never as HTML.
 */

import { ExternalLink, X } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import { isHttpUrl } from '../../oauth/safeRedirect'
import { dayLong, eventTimeText } from './calendarFormat'
import type { NormalizedEvent } from './calendarMath'

export interface EventDialogProps {
  item: NormalizedEvent
  calendarName: string
  onClose: () => void
}

export function EventDialog({ item, calendarName, onClose }: EventDialogProps) {
  const { t, locale } = useTranslation()
  const ref = useFocusTrap<HTMLDivElement>({ isActive: true, onEscape: onClose, returnFocusOnDeactivate: true })
  const timeText = eventTimeText(item, locale)
  const { event } = item

  return (
    <div className="cal-dialog-overlay" role="presentation" onClick={onClose}>
      <div ref={ref} className="cal-dialog" role="dialog" aria-modal="true" aria-labelledby="cal-dialog-title" onClick={(e) => e.stopPropagation()}>
        <div className="cal-dialog__head">
          <h2 id="cal-dialog-title" className="cal-dialog__title">{event.title || t('calendar.noTitle')}</h2>
          <button type="button" className="cal-dialog__close" aria-label={t('calendar.close')} onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <dl className="cal-dialog__list">
          <dt>{t('calendar.eventTime')}</dt>
          <dd>{dayLong(item.start, locale)}{item.allDay ? ` · ${t('calendar.allDay')}` : ''}{timeText ? ` · ${timeText}` : ''}</dd>
          {event.location && (<><dt>{t('calendar.eventLocation')}</dt><dd>{event.location}</dd></>)}
          {calendarName && (<><dt>{t('calendar.eventCalendar')}</dt><dd>{calendarName}</dd></>)}
          {event.description && (<><dt>{t('calendar.eventDescription')}</dt><dd className="cal-dialog__text">{event.description}</dd></>)}
        </dl>
        {isHttpUrl(event.htmlLink) && (
          <a className="cal-dialog__link" href={event.htmlLink} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} aria-hidden="true" /> {t('calendar.openInProvider')}
          </a>
        )}
      </div>
    </div>
  )
}
