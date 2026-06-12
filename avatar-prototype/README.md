# Claude Avatar Chat — Prototype

> Sprint 6.6 Layer 6 — talking-face interface for voice-chat-claude.
> **Status (2026-04-19):** LIVE @ http://localhost:3100 · 3D + 2D modes · terminal bridge · clipboard auto-paste.

A browser page with an animated face that talks back using Claude + Gemini TTS.
Ships with **two avatar modes** and a **terminal bridge** so hooks running in any
Claude Code session can stream text straight into the avatar.

| Mode            | URL                 | When it activates                                      | Needs                                   |
|-----------------|---------------------|--------------------------------------------------------|-----------------------------------------|
| 3D TalkingHead  | `/` (default)       | Default — uses TalkingHead.js via CDN + `.glb` avatars | `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`   |
| 2D SVG          | `/2d`               | Manual — zero external deps beyond Claude + Gemini     | `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`   |
| Tavus CVI       | auto-swap           | When `TAVUS_API_KEY` + `TAVUS_REPLICA_ID` set          | Tavus free tier (25 min CVI/mo)         |

---

## Run

```bash
cd avatar-prototype
node server.mjs            # http://localhost:3100
```

The server loads `.env` from the parent `voice-chat-claude/` folder, so it
reuses the same `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` as the main app.

Open http://localhost:3100, pick a voice + mic device, then either:
- type a message and hit **Send**, or
- click **🎤 Record**, speak, release.

---

## Endpoints

| Route                       | Purpose                                                          |
|-----------------------------|------------------------------------------------------------------|
| `GET /`                     | 3D avatar page (TalkingHead + 6 `.glb` variants).                |
| `GET /2d`                   | 2D SVG fallback page (audio-reactive mouth).                     |
| `GET /api/health`           | Status: Anthropic + Gemini reachable, Tavus configured, voice.   |
| `POST /api/chat`            | `{text, voice?, session_id?}` → `{reply_text, audio_url, avatar, history_len}`. `session_id` enables conversation memory. |
| `POST /api/chat/reset`      | `{session_id}` → clears that session's conversation memory.       |
| `GET  /api/audio/:id`       | Serves cached TTS WAV (5-min in-memory cache).                   |
| `POST /api/tavus/conversation` | Creates a Daily.co room (only when Tavus keys set).           |
| `POST /api/terminal/hook`   | Hook ingress — Stop / UserPromptSubmit events fan out via SSE.   |
| `GET  /api/terminal/stream` | SSE stream for the browser — live terminal bridge.               |
| `POST /api/paste`           | Copies text to clipboard + auto-pastes via PowerShell SendKeys.  |

---

## Terminal bridge (hook → avatar)

`~/.claude/hooks/avatar-bridge.mjs` fires on:
- `Stop` — when a Claude Code turn completes.
- `UserPromptSubmit` — when the user submits a prompt.

Each event POSTs to `http://localhost:3100/api/terminal/hook`. The server
pushes the event out over SSE (`/api/terminal/stream`). The avatar page
listens, renders the incoming text, and narrates it with the selected
Gemini voice.

```
Claude Code (any session)
    │
    ├─ Stop hook
    └─ UserPromptSubmit hook
         │
         ▼
  POST /api/terminal/hook
         │
         ▼
    SSE broadcast
         │
         ▼
   Avatar page (3D or 2D)
         │
         ▼
  Gemini TTS + lip-sync
```

---

## Paste-to-foreground (Windows)

The **Copy + Paste** button:
1. Copies the avatar's reply to the clipboard.
2. Calls `POST /api/paste`, which shells out to PowerShell and calls
   `[System.Windows.Forms.SendKeys]::SendWait("^v")` against the **foreground
   window** — so if a terminal or chat app is focused, the text pastes directly
   into it without alt-tab dance.

This is Windows-only; on macOS/Linux the endpoint no-ops (copy only).

---

## Voice options (30+)

- **Gemini (primary, FREE):** 30 voices from `gemini-2.5-flash-preview-tts` —
  Charon (Hebrew male, Kami-matched), Achernar (Hebrew female), Kore, Puck,
  Zephyr, Aoede, Leda, and 23 others.
- **ElevenLabs (fallback):** auto-activates when Gemini returns
  `finishReason=OTHER` (known issue on some Hebrew prompts).
- **Web Speech API:** disabled in this build — it fought the recording mic
  stream. Re-enable at your own risk.

---

## Avatar options (3D)

6 `.glb` variants selectable from the header dropdown:

- Female / Male — default casual
- Female / Male — business
- Female / Male — youth

All hosted via CDN; no download step required.

---

## Mic picker (Voicemeeter-friendly)

The avatar enumerates `navigator.mediaDevices.enumerateDevices({kind:"audioinput"})`
and lets you pick a specific device. Important for Voicemeeter users whose
default mic is virtual-cable — manual selection avoids the wrong device.

---

## Tavus (optional, manual setup)

1. Sign up at https://platform.tavus.io (free tier: 25 min CVI/mo).
2. Create a replica (stock or uploaded training video).
3. Add to `../.env`:

```
TAVUS_API_KEY=your-key-here
TAVUS_REPLICA_ID=r...
# optional:
TAVUS_PERSONA_ID=p...
```

4. Restart the server. The page auto-detects Tavus and swaps in a Daily.co
   iframe. **Note:** Tavus uses its own TTS — switching to Tavus trades
   Charon for Tavus's voices.

---

## Files

- `server.mjs`   — Express :3100, all routes above, SSE broker, hook ingress.
- `index.html`   — 3D TalkingHead page (default).
- `index-3d.html` — 3D page source (served at `/`).
- `package.json` — `express` + `dotenv` only (no build step).

---

## Known limits

- Conversation memory is **in-memory per browser session** (rolling last 12 turns,
  keyed by a `session_id` the browser stores in `localStorage`). It is pruned after
  2h idle and lost on server restart. The "נקה" button resets it via `POST /api/chat/reset`.
- Audio cache is in-memory (5-min TTL). Restart flushes it.
- 2D SVG mouth is amplitude-reactive, not phoneme-accurate.
- Paste-to-foreground is Windows-only (PowerShell SendKeys).
- Web Speech API disabled — use the Record button instead.

---

## Related

- Skill: `~/.claude/skills/claude-avatar-chat/SKILL.md`
- Hook: `~/.claude/hooks/avatar-bridge.mjs`
- Upgrade path: `../UPGRADE-PLAN-2026-04-19.md` (Hedra, LiveAvatar for photoreal + custom audio).
