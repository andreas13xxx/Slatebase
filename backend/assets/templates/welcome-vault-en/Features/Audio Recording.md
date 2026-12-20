---
tags: [features]
---

# Audio Recording

Audio recording saves what the microphone hears as an audio file in your vault and inserts a playable [[Features/Embeds|embed]] into the open note. It works like Obsidian's **Audio recorder** core plugin, and the command IDs are the same (`audio-recorder:start`, `audio-recorder:stop`). Nothing is transcribed, no server feature is needed.

---

## Prerequisites

- A vault with write access is selected
- Microphone access in the browser and a secure connection (HTTPS). Without HTTPS the browser won't grant the microphone
- A note in edit mode if you want the embed inserted. Without an open note the file is still saved

---

## Recording

1. Open the [[Features/Command Palette]] (`Ctrl+P`) and choose **Audio recorder: Start recording**
2. Allow microphone access when the browser asks
3. A panel shows the running time
4. Choose **Audio recorder: Stop recording**, or click **Stop recording** in the panel
5. The file is saved and `![[Recording 20261220201500.webm]]` is inserted at the cursor

---

## File name and folder

The file is named like in Obsidian: `Recording YYYYMMDDHHmmss.webm`, using your local time. Safari and iOS record `.m4a` instead. The file goes into the vault's attachments folder (see [[Features/Templates and Daily Notes]]).

---

## A recording that ends early is still saved

Slatebase keeps the audio instead of throwing it away when:

- the microphone is taken away (headset unplugged, a phone call on a mobile device)
- you close or reload the page

The notice then says the recording was interrupted and saved. Closing the page is best effort: the browser may cut the upload short. If the upload fails, the recording is downloaded to your device instead.

> [!warning] Mobile browsers
> iOS and Android may pause a recording when the screen turns off or you switch apps. Keep the page open and the screen on while recording.

---

> [!todo] Exercise
> Record ten seconds in a new note, stop, and play the embed. Then start another recording and reload the page. Check that the second file exists in the attachments folder.

---

## Related Features

- [[Features/Dictation]] — Turn speech into text instead of a file
- [[Features/Embeds]] — How the recording plays back as an embed
- [[Features/Command Palette]] — Both recorder commands are triggered from here
