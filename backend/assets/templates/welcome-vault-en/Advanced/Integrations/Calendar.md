---
tags: [features]
---

# Calendar

The calendar view shows your Google calendars inside Slatebase as day, week, month or year. It is **read-only**: you cannot create or change events there.

> [!note] Private
> Calendars belong to the vault. Only the vault owner connects accounts and sees the events; collaborators, even with write access, see nothing of it.

---

## Requirements

- Feature toggle `calendar` enabled (see [[Admin/Feature Toggles]]; on by default)
- An OAuth app of your own at Google, with its client ID and client secret entered under Settings → Integrations → Calendar → *Google OAuth app* (step by step: [[Features/Google OAuth App]])
- A vault is selected

---

## Connecting an account

1. Settings (`Ctrl+,`) → **Integrations → Calendar**
2. Click **Connect Google account**
3. Sign in at Google and allow **read-only** access to your calendars
4. You return to Slatebase and the account is connected

When the sign-in expires, the account shows **Sign in again**. **Remove** disconnects the account; your events at Google stay unchanged.

---

## The view

Open it from the command palette (`Ctrl+P` → *Open calendar*) or with the button in the settings.

| View | What you see |
|------|--------------|
| **Day** | One day with an hour grid, all-day events on top |
| **Week** | Seven days side by side, the week starts on Monday |
| **Month** | Six weeks, the first events per day, the rest under "+N more" |
| **Year** | Twelve small months, the busier the day, the darker |

Click a day to open the day view, a month name in the year view to open the month, an event to see its details.

### Navigating

- The arrow keys **← →** or the buttons step one unit back or forward
- **T** jumps to today
- **D**, **W**, **M**, **Y** switch to day, week, month, year

### Quick navigator

On the left, the quick navigator shows a small month: click a day to jump there, dots mark days with events. In the field below you can type a date, e.g. `24.12.`, `24.12.2026`, `2026-12-24`, `today` or `tomorrow`.

Below it you switch single calendars on or off. This only changes the view.

> [!tip] When something does not load
> If an account or calendar fails, the reason is shown at the top of the view. The events of the other calendars stay visible.
