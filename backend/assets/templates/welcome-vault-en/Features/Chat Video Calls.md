---
tags: [features]
---

# Chat Video Calls

In [[Features/Chat|Chat]] you can call another user by video. Picture and sound go **directly from browser to browser** (WebRTC). The server only relays the set-up signals and stores nothing.

> [!warning] Same network only
> There is no STUN or TURN server. A call therefore works only when both people are on the same network (for example office Wi-Fi or a VPN). Two separate home networks cannot connect.

> [!tip] Feature toggle
> Video calls depend on the `chat-video` feature toggle. It is **off** by default. An administrator turns it on under [[Admin/Feature Toggles]]. `chat` must be on as well.

---

## Requirements

- A conversation with exactly **two** people (no group calls)
- HTTPS or `localhost`, otherwise the browser blocks the camera
- Camera and microphone permission in the browser
- Both people are signed in to Slatebase

---

## Calling and answering

1. Open a two-person conversation in the chat.
2. Click the camera icon.
3. The other person sees a call window on any Slatebase page.
4. They click **Accept** or **Decline**.

During the call you can mute the microphone, turn the camera off and hang up.

---

## Known limits

- If the other person has two tabs open, both ring.
- The ringtone only plays once the page has had a click or key press (browser rule).
- There are no group calls.
- Signals older than 30 seconds are dropped.

---

> [!todo] Exercise
> Ask a colleague on the same network to accept the call. Try muting and turning the camera off.

---

## Related features

- [[Features/Chat]] — Conversations and messages
- [[Admin/Feature Toggles]] — Turn on `chat-video`
