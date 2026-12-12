---
tags: [admin]
---

# Error Reports

Slatebase can collect errors and warnings from browsers (and errors from the server) in a log file on the server. You, or a bot, can then evaluate them and draft fixes without anyone copying the browser console.

> [!warning] Off by default
> The feature sits behind the feature toggle `error-reporting` (see [[Admin/Feature Toggles]]). While it is off, nothing is collected and nothing is sent.

## What is collected

- `console.error` and `console.warn` of the browser, uncaught errors, rejected promises and errors caught by an error boundary of the interface
- Server errors (`error`; warnings only on an allow list that starts empty)
- per entry: time, kind, message, stack, page (path only), app version, browser (name and major version), plugin id and user id

**Not** collected: note contents, note names, tokens, e-mail addresses, query strings and response bodies. The browser scrubs every message, and the server scrubs it a second time.

## What the browser already drops

To keep the file small, the browser discards noise before sending it:

| Dropped | Example |
|---|---|
| Expected answers | not found (404), not signed in (401), no permission (403), limit reached (429) |
| Cancelled requests | tab switch, debounce (`AbortError`) |
| Network gone | offline, or the server is restarting |
| Foreign code | browser extensions, `Script error.` without a stack |
| Browser quirks | `ResizeObserver loop …` |

Errors with the code `INTERNAL_ERROR` or `VALIDATION_ERROR` and every 5xx answer are kept. When in doubt, it sends. In the browser console, `window.__slatebaseErrorReportStats()` shows how often each rule dropped something.

Equal errors are merged (with a counter), and the same error is reported by one browser at most every 10 minutes.

## Viewing

**Admin → Server logs** shows the list of error reports below the log: most frequent first, with versions, plugin and stack. **Mark fixed** remembers the newest version the error occurred in; it only reappears when a newer version reports it again.

## Files and retention

The files live in `data/error-reports/` (not in the vault, not in Git sync): `YYYY-MM-DD.jsonl` (one line per report), `YYYY-MM-DD.summary.json` (summary per error) and `resolved.json`. At most 5 MB of lines are stored per day; after that only the count grows. The cleanup job deletes old files after 14 days (`SLATEBASE_ERROR_REPORTS_RETENTION_DAYS`, 1–90).

## Connecting a bot

Through the MCP interface (only with an administrator's token) there are two read-only tools:

- `list_error_reports` — summaries of the last days (`days`, `sinceVersion`, `includeResolved`, `limit`)
- `get_error_report` — up to 5 lines with stack for one error (`fingerprint`)

A daily job can read the new errors this way and draft a **fix proposal** per error, for example: "Call `list_error_reports` with `sinceVersion` set to the last release, read `get_error_report` for the five most frequent ones and draft one fix per error as a draft pull request. Merge nothing." A human reviews the fixes.
