// Error report module — barrel export

export type {
  ReportSource,
  ReportKind,
  StoredReport,
  SummaryEntry,
  DaySummary,
  BatchContext,
  IncomingReport,
  SummaryQuery,
  IErrorReportService,
} from './types.js'
export { ErrorReportStore } from './error-report-store.js'
export type { ErrorReportStoreOptions } from './error-report-store.js'
export { scrubText, scrubUrl, cleanText } from './scrub.js'
export { createBackendTap, isExpectedIssue } from './backend-tap.js'
