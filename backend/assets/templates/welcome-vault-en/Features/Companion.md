---
tags: [features]
---

# Companion

Companion is a small animated creature (default name **Slay**) that lives in the Slatebase browser window. It sleeps when you are idle, cheers when you save a note and reminds you to take breaks. It is built in, not a plugin.

> [!tip] Feature toggle
> Companion depends on the `companion` feature toggle (**on** by default, see [[Admin/Feature Toggles]]). It is off below 768 px window width (phones). You can also switch it on or off per user and vault.

---

## What it does

- **Sleep:** After 5 minutes without input it curls up in a basket. Your next input wakes it.
- **Cheer:** When you save a note it shows a short happy animation.
- **Inspect:** When a new note appears it walks over and looks at it (in the file explorer or the graph).
- **Play:** It follows the mouse pointer, plays with it and pushes a ball of yarn.
- **Hide:** It hides behind the toolbar, side panels or status bar and peeks out again.

- **Thought bubbles:** Small bubbles without buttons show hunger, purring, dreams, meals or a running focus session. They are rare and never cover a speech bubble.

---

## Care menu and petting

- **Right-click the creature** to open the care menu: feed (with a hint when it is hungry again), pet, start a focus session, switch off.
- **Pet with the mouse:** move the pointer over the resting creature.
- Petting and the menu are also commands in the [[Features/Command Palette|command palette]].

---

It lives in a layer above the app that lets clicks pass through. It never stands on the area where you are typing. While you type it shrinks or hides (configurable). You can drag it with the mouse while it rests. With "reduce motion" set in your operating system it stays still and only changes pictures.

---

## Reminders

The creature shows reminders in a speech bubble:

| Reminder | Behavior |
|----------|----------|
| Break | After a set working time (default 50 min). Only active time counts. |
| Stretch / relax | Exercises, each can be switched on or off |
| Daily note missing | At a set time. A click opens or creates the note. |
| Daily word goal | Optional. Only growth of the open note counts. |
| Own reminders | Up to 20 custom texts |

**Quiet hours**, **snooze** and **not again today** control when it stays silent.

---

## Settings

Open **Settings → Integrations → Companion**. Every change applies at once.

- **Creature:** cat, ghost, dog, owl or axolotl
- **Name, size and speed**
- **While typing:** hide, shrink or do nothing
- **Side creatures:** up to two more
- **Own creature:** an SVG file at `.obsidian/companion/<id>/creature.svg`. It is checked and shown as an image only.
- **Focus sessions:** a Pomodoro timer
- **Feeding and petting:** its mood never drops below a floor
- **Streaks and badges**
- **Sounds:** short synthesized tones, off by default

---

## Privacy

Companion stores only numbers and dates, **no note text**. It uses no network.

---

## For plugin authors

Plugins can make the creature speak:

```js
window.slatebaseCompanion.say("Backup finished!");
```

---

> [!todo] Exercise
> 1. Open **Settings → Integrations → Companion** and pick another creature.
> 2. Give it a new name.
> 3. Save a note and watch the reaction.
> 4. Set the break reminder to 1 minute and wait.

---

## Related features

- [[Features/Settings]] — Where the Companion settings live
- [[Features/Templates and Daily Notes]] — The daily note reminder opens this note
- [[Admin/Feature Toggles]] — Switch the feature on or off server-wide
