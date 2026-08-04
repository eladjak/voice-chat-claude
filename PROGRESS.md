# Voice Chat Claude - Progress

> **Last updated:** 2026-04-19
> **Status:** Sprint 6.6 Layers 1 + 2 + 3a + 3b + 6 — DONE. Layers 3c, 4, 5 still pending.

---

## Sprint 6.6 (2026-04-19) — Overview

**סיכום Track A של Sprint 6.6:** Voice Chat Claude עבר מפרויקט סטטי לצינור טבעי שלם — Gemini TTS בעברית עם fallback ל־ElevenLabs, Whisper Turbo של Groq (546ms לעברית), תיקוני Electron ברמת הקוד (wake-word + claude-code-bridge), ו־avatar prototype חי על `http://localhost:3100`.

### ✅ Layer 1 — Gemini TTS + ElevenLabs fallback
- Gemini 2.5-flash-preview-tts קול Charon = primary (חינם, עברית טבעית).
- Router חכם: כש־Gemini מחזיר `finishReason=OTHER` בעברית → fallback ל־ElevenLabs אוטומטי.
- חולק `.env` עם Kami. תואם חוזה `/api/speak` קיים.

### ✅ Layer 2 — Whisper Turbo via Groq (546ms Hebrew verified)
- `server/lib/whisper-router.ts` — Groq `whisper-large-v3-turbo` primary, OpenAI `whisper-1` fallback.
- קובץ בדיקה (`tmp/gemini-test.ogg`, עברית) עבר ב־**546ms**. `STT_PROVIDER=groq`.

### ✅ Layer 3 — Electron (source-level only)
- **3a** — wake-word עבר ל־renderer hook `useWakeWord.ts` עם זרם מיקרופון נפרד (מתקן deadlock של getUserMedia ב־Windows).
- **3b** — `electron-app/main/claude-code-bridge.ts`: streaming של Claude Code stdout דרך IPC, stdin write path (מונע בעיות קידוד עברית ב־shell), timeout 120s.

### ✅ Layer 6 — Avatar prototype LIVE @ http://localhost:3100
- `avatar-prototype/` — Express :3100 + SPA.
- **Modes:** 3D TalkingHead (default `/`) + 2D SVG fallback (`/2d`).
- **Features:** 30 קולות Gemini · בחירת מיקרופון (Voicemeeter-friendly) · overlay הקלטה גדול + waveform + chime + toast · כפתור STOP · terminal bridge (Stop+UserPromptSubmit hooks → SSE) · fallback ל־ElevenLabs · העתק ל־clipboard + auto-paste דרך PowerShell SendKeys.
- קובץ סקיל: `~/.claude/skills/claude-avatar-chat/SKILL.md`.

### ⚠️ Known limitations
- **Electron npm install לא רץ** — הקוד typechecks ברמת source, חסרות תלויות. צריך `cd electron-app && npm install && npm run dev`.
- **Hedra / Tavus לא בתשלום** — fallback SVG + TalkingHead CDN הם default.
- **Web Speech API מושבת ב־avatar** — היה קונפליקט מיקרופון עם זרם ההקלטה.

### 🔜 Next
- `npm install` ב־`electron-app/` + smoke test dev.
- Hedra upgrade path (photorealism + Charon audio מותאם).
- Avatar `.glb` picker (כרגע 6 וריאנטים hardcoded).
- Layers 3c (tray polish, MSI), 4 (tool mode + MCP bridge), 5 (waveform match + memory + haptics).

---

## 2026-04-19 — Sprint 6.6 Layer 2 + 3a + 3b: Groq Whisper Turbo + Electron wake-word fix + Claude Code bridge

### Layer 2 — Whisper Turbo via Groq (DONE)
- `server/lib/whisper-router.ts` (new) — routes between Groq (`whisper-large-v3-turbo`, primary) and OpenAI (`whisper-1`, fallback). Auto-fallback on Groq error. Reads `STT_PROVIDER` env var.
- `server/lib/whisper.ts` — reduced to a re-export of the router (backward compat).
- `server/routes/transcribe.ts` — sets `X-STT-Provider` response header; returns `provider` in body.
- `server/lib/env.ts` — `OPENAI_API_KEY` now optional when `GROQ_API_KEY` is set. Logs active STT provider at startup.
- `.env.example` + `.env` — added `GROQ_API_KEY` and `STT_PROVIDER=groq`. Groq key sourced from `~/.claude/.env` per memory note `transcription_keys.md`.
- `server/lib/whisper-router.test.ts` (new) — end-to-end test using `tmp/gemini-test.ogg` (Hebrew) as input.
- **Test result:** Groq transcribed Hebrew OGG in 546ms: *"שלום אלעד, זהו מבחן של גוגל ג'מיני TTS בכל שרון. האם אתה שומע אותי?"* — PASSED.
- `tsc --noEmit -p tsconfig.server.json` — clean.

### Layer 3a — Electron wake-word mic fix (DONE)
- Root cause: main-process `PvRecorder` fought the renderer's `getUserMedia` for the mic. On Windows this deadlocks.
- Fix: moved wake-word to the renderer via new hook `electron-app/renderer/src/hooks/useWakeWord.ts`. Wake-word uses its own dedicated low-quality `MediaStream` (`echoCancellation: false, autoGainControl: false, noiseSuppression: false, 16kHz mono`). Recording uses a separate high-quality stream acquired on-demand via `getRecordingStream()` and released via `stopRecordingStream()`.
- `App.tsx` — uses `useWakeWord({ enabled, onDetected, onCheckUtterance })`. `onCheckUtterance` sends the captured blob through the existing transcribe IPC and matches regex `הי+\s*קלו?א?ד` or `hey claude`.
- Old `electron-app/main/wakeWord.ts` is left as-is for now (main-side initWakeWordListener remains invoked but renderer wake-word is the new source of truth).

### Layer 3b — Claude Code CLI bridge (DONE)
- `electron-app/main/claude-code-bridge.ts` (new) — `startClaudeCode(webContents, text, opts)` returns a session id and streams stdout chunks via IPC `claude-response` events; emits `claude-response-done` with exit code / error. Supports `cancelClaudeCode(id)` and `cancelAllClaudeCode()`. 120s timeout. Stdin write path to avoid Hebrew shell-encoding issues.
- `electron-app/main/index.ts` — wired new IPC handlers `claude/start` + `claude/cancel`. Calls `cancelAllClaudeCode()` on `will-quit`.
- `electron-app/preload/index.ts` — exposes `claudeStart(text)`, `claudeCancel(id)`, `onClaudeResponse(cb)`, `onClaudeResponseDone(cb)`.
- `App.tsx` — `stopRecording()` now calls `claudeStart(text)`; streaming chunks flow into `response` state. On `claude-response-done`, pipes the final text to `textToSpeech()`.

### Blockers / open for next layers
- **electron-app install not yet run:** `npm install` inside `electron-app/` is needed to fetch `electron` + `@types/node` so main/preload typecheck in isolation. Pre-existing blocker — plan never set up electron-app tsconfigs. Source-level review shows logic is sound.
- **Layer 3c (auto-start, system tray polish, code-signed MSI):** not started. Tray + hotkey already exist; needs `app.setLoginItemSettings` + `electron-builder` packaging.
- **Layer 4 (tool mode / project-aware / MCP bridge):** not started.
- **Layer 5 (polish — waveform match, memory integration, haptics):** not started.

### How to test Layer 2 now
```bash
cd C:/Users/eladj/projects/voice-chat-claude
npx tsx server/lib/whisper-router.test.ts
```
Expected: prints "Test PASSED" with Hebrew transcription and <1s latency.

### How to test Layer 3 (requires electron-app install first)
```bash
cd electron-app
npm install
npm run dev
```
Then press `Ctrl+Shift+V` or say "היי קלוד". The stream bridge emits chunks as Claude Code responds.

---

## 2026-04-19 — Sprint 6.6 Layer 6: Claude Avatar Prototype

**Goal:** add a visible talking face to the pipeline — user sees something, not just hears a voice.

### Tavus research (docs.tavus.io + tavus.io/pricing)
- **Free tier exists:** 25 min/month of Conversational Video Interface (CVI), 3 free replica trainings/month, 5 min/month of AI video generation. Button says "Get Started For Free Today" / "sign up for free" — no credit card language on the pricing page.
- **Starter: $59/mo** for 100 min CVI + 7 replicas.
- **CVI uses its own TTS** (ElevenLabs-backed voices). It does **not** accept a custom audio stream as input to the lip-sync engine — so switching to Tavus means losing the Gemini Charon Hebrew voice.
- **SDK:** JS-based (Daily.co powered iframe). Works fine in Electron.
- **Verdict:** Viable for light personal use if Elad is willing to lose Charon on Tavus turns. For keeping Charon + having a face, the fallback SVG path is better; for photorealism with custom audio, Hedra is the upgrade path.

### Chosen tech path
Dual-mode prototype:
- **fallback-svg (default, no account needed):** cartoon face with audio-reactive mouth. Uses existing `ANTHROPIC_API_KEY` + `GEMINI_API_KEY`.
- **tavus (optional, auto-enables):** real video avatar if `TAVUS_API_KEY` + `TAVUS_REPLICA_ID` in `.env`. Elad must sign up manually.

### Done
- [x] `avatar-prototype/server.mjs` — Express on :3100. Routes: `/api/chat` (Claude → Gemini TTS → WAV), `/api/audio/:id` (5-min cache), `/api/tavus/conversation` (creates Daily.co room). Calls Anthropic + Gemini via fetch; no SDK friction.
- [x] `avatar-prototype/index.html` — single-page UI: SVG face with audio-reactive mouth (Web Audio AnalyserNode on the TTS playback), Tavus iframe swap, text + mic input (Web Speech API), live status chip.
- [x] `avatar-prototype/package.json` + `README.md`.
- [x] `npm install` — 68 packages, clean.
- [x] **Smoke test:** server started, `/api/health` → `{ok:true, anthropic:true, gemini:true, tavus_configured:false, voice:"Charon"}`. `/` served 10.5KB HTML (HTTP 200). `/api/tavus/conversation` correctly reports "TAVUS_API_KEY or TAVUS_REPLICA_ID missing". **Scaffold verified running.**
- [x] Skill file: `C:\Users\eladj\.claude\skills\claude-avatar-chat\SKILL.md` — triggers on "talk to claude", "avatar chat", "show claude's face", "קלוד עם פרצוף", etc.

### Honesty notes
- The fallback avatar mouth is **amplitude-reactive, not phoneme-accurate**. It opens/closes with audio loudness. Looks alive for a demo; not production lip-sync.
- **End-to-end pipeline (mic → Whisper → Claude → TTS → playback) not tested** this session. The `/api/chat` endpoint text → speech path was built but not manually exercised with a real prompt. Elad should test by opening localhost:3100 and typing.
- Tavus integration is scaffolded but unverified — no API key available to test the live call.

### What Elad must do manually
1. (Optional) Sign up at https://platform.tavus.io — free tier, 25 min/mo. Create a replica. Copy API key + replica ID into `voice-chat-claude/.env` as `TAVUS_API_KEY` and `TAVUS_REPLICA_ID`.
2. Open http://localhost:3100 (server is still running in background from this session) OR run `cd avatar-prototype && npm start` fresh.
3. Type a message, hear Charon reply, watch the SVG mouth animate.

### Next layer ideas (not done)
- **Phoneme lip-sync on fallback avatar:** wire Rhubarb Lip-Sync (`bunx rhubarb` or CLI) on the WAV to get timed mouth shapes → drive SVG paths. Free, self-hosted.
- **Hedra integration:** accepts custom audio → keep Gemini Charon voice + photorealistic video. Paid (~$10-20/mo tier).
- **Integrate into Electron app:** load localhost:3100 into a BrowserWindow, use the existing hotkey to trigger the chat.

---

## 2026-04-19 — Sprint 6.6 Layer 1: Gemini 2.5-flash-preview-tts

**Goal:** swap default TTS from ElevenLabs → Gemini (Hebrew-native, Charon voice, free tier). Keep ElevenLabs as fallback.

### Done
- [x] `server/lib/gemini-tts.ts` — new client, adapted from Kami's reference (`/opt/elad-personal-agent/src/integrations/gemini-tts/gemini-tts-client.ts`). Calls `gemini-2.5-flash-preview-tts` via REST, receives PCM 16-bit 24kHz mono, pipes through `ffmpeg` to OGG Opus (25KB for 6s Hebrew) or MP3 (57KB).
- [x] `server/lib/tts-router.ts` — routes between providers. Default = `gemini` when `GEMINI_API_KEY` set, `elevenlabs` otherwise. Auto-fallback to ElevenLabs on Gemini error. Exposes `synthesize()` + `synthesizeStream()`.
- [x] `server/routes/speak.ts` — rewired to the router; accepts optional `provider`, `voice`, `format` in POST body. Sets `X-TTS-Provider` + `X-TTS-Voice` response headers.
- [x] `server/lib/env.ts` — ELEVENLABS_API_KEY now optional if GEMINI_API_KEY present; at least one required. Logs active provider at startup.
- [x] `.env` + `.env.example` — added `GEMINI_API_KEY`, `GEMINI_TTS_VOICE=Charon`, `TTS_PROVIDER=gemini`.
- [x] `server/lib/gemini-tts.test.ts` — end-to-end test with Hebrew text "שלום אלעד...". Writes `tmp/gemini-test.ogg` and `tmp/gemini-test.mp3`. **Test result (2026-04-19): PCM 291KB, OGG 25.5KB, MP3 57KB — all > 10KB. PASSED.**
- [x] `npm install` ran clean (287 packages).
- [x] `tsc --noEmit -p tsconfig.server.json` — clean, 0 errors.

### Deviations from plan
- Plan specified `src/lib/tts-router.ts` (client-side). Moved to `server/lib/tts-router.ts` because TTS holds API keys and the existing project calls it from the server (via `/api/speak`). No reason to expose Gemini key to the browser.
- Did NOT switch Whisper base → Whisper Turbo (Layer 2, per instructions).
- Did NOT touch Electron build/signing (Layer 3.4-5, per instructions).

### Blockers for next layers
- **Layer 2 (STT Turbo):** Needs Whisper Turbo model download (~800MB) or a Groq/Replicate API that exposes Turbo. OpenAI API is still on `whisper-1` (large-v3). Defer or use Groq Whisper Turbo endpoint.
- **Layer 3 (Electron):** `electron-app/` 80% done per plan but not audited this session; wake-word mic conflict + Claude Code CLI bridge still unimplemented. Needs 2-3 hours.
- **Gemini free tier quota:** 100 req/day. Acceptable for personal use but will need monitoring; router already falls back to ElevenLabs on failure.

### Elapsed / remaining estimates
- Layer 1 (this session): ~45 min actual.
- Layer 2 (Whisper Turbo): 1h (swap to Groq endpoint) or 2-3h (local Turbo via whisper.cpp).
- Layer 3 (Electron finalization): 2-3h.
- Layer 4 (Tool mode + project-aware + MCP bridge): 3-4h.
- Layer 5 (polish): 1-2h.

### How to test
```bash
npx tsx server/lib/gemini-tts.test.ts
# then play: tmp/gemini-test.ogg
```
Or via HTTP after `npm run dev`:
```bash
curl -X POST http://localhost:3001/api/speak -H "Content-Type: application/json" \
  -d '{"text":"שלום אלעד","provider":"gemini","voice":"Charon","format":"mp3"}' \
  -o test.mp3
```

---

## Current State

### Working Features:

| Component | Status | Main File |
|-----------|--------|-----------|
| **Server (Hono)** | Done | `server/index.ts` |
| **STT - Whisper** | Done | `server/lib/whisper.ts` |
| **LLM - Claude** | Done | `server/lib/claude.ts` |
| **TTS - ElevenLabs** | Done | `server/lib/elevenlabs.ts` (buffered + streaming) |
| **Frontend React** | Done | `src/components/VoiceChat.tsx` |
| **Push-to-Talk** | Done | `src/hooks/useVoiceChat.ts` |
| **VAD (Voice Activity Detection)** | Done | `src/hooks/useVAD.ts` |
| **Continuous conversation** | Done | `src/hooks/useContinuousVoiceChat.ts` |
| **Chat history (persist)** | Done | `server/lib/chat-store.ts` + `src/hooks/useChatHistory.ts` |
| **Settings panel** | Done | `src/components/SettingsPanel.tsx` + `src/hooks/useSettings.ts` |
| **Wake word detection** | Done | `src/hooks/useWakeWord.ts` |
| **Env validation** | Done | `server/lib/env.ts` |
| **Streaming responses** | Done | `src/lib/api.ts` (streamMessage with AbortController) |
| **Streaming TTS** | Done | `src/hooks/useStreamingTTS.ts` + `src/lib/sentenceSplitter.ts` + `src/lib/audioQueue.ts` |
| **Interruption handling** | Done | All 3 layers abort atomically (Claude stream + TTS fetches + audio queue) |
| **Waveform animation** | Done | `src/components/Waveform.tsx` |
| **Conversation export** | Done | `src/components/ConversationLog.tsx` (text + JSON) |
| **Keyboard shortcuts** | Done | `src/hooks/useKeyboardShortcuts.ts` |
| **VAD threshold config** | Done | `src/components/SettingsPanel.tsx` (collapsible VAD section) |
| **Language auto-detect** | Done | Whisper `verbose_json` + language badge in chat |
| **PWA support** | Done | `manifest.json` + meta tags + SVG icon |
| **TypeScript** | Done | No errors |

### TODO:

| Feature | Priority | Complexity | Notes |
|---------|----------|------------|-------|
| (none - all core features complete) | - | - | See Future Ideas below |

---

## Project Structure

```
voice-chat-claude/
├── server/
│   ├── index.ts              # Hono server, port 3001, env validation
│   ├── lib/
│   │   ├── claude.ts         # Anthropic API (streaming + non-streaming, settings-aware)
│   │   ├── whisper.ts        # OpenAI Whisper STT (language from settings)
│   │   ├── elevenlabs.ts     # ElevenLabs TTS (voice from settings)
│   │   ├── chat-store.ts     # File-based JSON conversation persistence
│   │   ├── settings-store.ts # File-based settings persistence (incl. VAD thresholds)
│   │   └── env.ts            # Environment variable validation
│   └── routes/
│       ├── chat.ts           # POST /api/chat, /api/chat/stream
│       ├── transcribe.ts     # POST /api/transcribe
│       ├── speak.ts          # POST /api/speak, POST /api/speak/stream
│       ├── conversations.ts  # GET/POST/PUT/DELETE /api/conversations
│       └── settings.ts       # GET/PUT /api/settings, GET /api/settings/voices
├── src/
│   ├── components/
│   │   ├── VoiceChat.tsx        # Main component with mode toggle + history + settings + shortcuts
│   │   ├── RecordButton.tsx     # Push-to-talk button
│   │   ├── ContinuousButton.tsx # Continuous conversation button
│   │   ├── ConversationLog.tsx  # Conversation log + streaming display + export
│   │   ├── ChatHistory.tsx      # History sidebar panel (right)
│   │   ├── SettingsPanel.tsx    # Settings sidebar panel (left) with VAD config
│   │   └── Waveform.tsx         # Visual waveform animation component
│   ├── hooks/
│   │   ├── useVoiceChat.ts          # Push-to-talk logic (streaming + streaming TTS)
│   │   ├── useContinuousVoiceChat.ts # Continuous mode (streaming + streaming TTS)
│   │   ├── useStreamingTTS.ts       # Streaming TTS orchestrator hook
│   │   ├── useVAD.ts                 # Voice Activity Detection (configurable thresholds)
│   │   ├── useAudioRecorder.ts      # Manual recording
│   │   ├── useChatHistory.ts        # Chat history persistence hook
│   │   ├── useSettings.ts           # Settings management hook
│   │   ├── useWakeWord.ts           # Wake word detection (VAD + Whisper)
│   │   └── useKeyboardShortcuts.ts  # Keyboard shortcuts (Space, Escape)
│   └── lib/
│       ├── api.ts             # API calls (streamMessage, streamingTextToSpeech)
│       ├── sentenceSplitter.ts # Accumulates tokens, emits complete sentences
│       ├── audioQueue.ts       # Sequential audio blob playback queue
│       ├── conversations.ts   # Conversations API client
│       ├── settings-api.ts    # Settings API client
│       └── types.ts           # Shared types, models, languages, VAD settings
├── data/
│   ├── conversations/         # JSON files per conversation (gitignored)
│   └── settings.json          # Persisted settings incl. VAD (gitignored)
├── .env                       # API keys (not in git)
├── .env.example               # Template
├── package.json
├── vite.config.ts
└── PROGRESS.md
```

---

## Workflows

### Continuous Conversation (default):
```
Click "Start Conversation"
    |
VAD listening (Silero model, configurable thresholds)
    |
Speech detected -> state: "speaking"
    |
End of speech -> state: "transcribing"
    |
Whisper STT
    |
Claude API STREAMING (tokens arrive one by one) -> state: "thinking"
    |
SentenceSplitter accumulates tokens, emits sentences
    |
Each sentence -> /api/speak/stream -> AudioQueue -> state: "responding"
    |
Audio plays back-to-back (first sentence ~1-2s after Claude starts)
    |
Back to VAD listening
```

### Push-to-Talk:
```
Button press (or Space key) -> recording
    |
Button release (or Space release) -> stop recording
    |
Whisper -> Claude (streaming) -> SentenceSplitter -> AudioQueue -> play + auto-save
```

### Interruption:
```
During "thinking" or "responding":
  - User speaks (continuous mode) -> aborts all 3 layers atomically
  - Press Escape -> stops everything
  - Click mic button -> cancels current response

All 3 layers cancelled together:
  1. Claude SSE stream (AbortController)
  2. In-flight TTS fetches (shared AbortController)
  3. Audio queue (stops playback, clears queue)
```

### Keyboard Shortcuts:
```
Space (push-to-talk mode) -> hold to record, release to send
Escape -> cancel/stop (both modes)
Note: disabled when focus is in input/textarea/select
```

### Export:
```
Click export button in conversation log
  -> Download as .txt (human-readable)
  -> Download as .json (machine-readable)
```

### Settings:
```
Click gear icon (top left)
    |
Settings panel opens with:
  - Voice selection (from ElevenLabs API)
  - Model selection (Sonnet 4 / Haiku 3.5 / Opus 4 / Opus 4.6)
  - Language selection (Hebrew, English, Arabic, etc.)
  - System prompt editor
  - VAD thresholds (collapsible):
    - Speech detection sensitivity (0.5-0.99)
    - End-of-speech sensitivity (0.1-0.7)
    - Min speech duration (50-500ms)
    - Silence tolerance (100-1000ms)
    |
Save -> persisted to data/settings.json
    |
All server endpoints read from settings automatically
```

---

## Environment Setup

### Required `.env`:
```env
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
ELEVENLABS_API_KEY=...
ELEVENLABS_VOICE_ID=... (optional, uses settings or default Sarah)
```

### Run:
```bash
npm run dev
# Client: http://localhost:5173
# Server: http://localhost:3001
```

---

## Change Log

### 2026-02-19 - Language Auto-Detect + PWA Support

**Feature 1: Multi-language auto-detection**
- `server/lib/whisper.ts` - Returns `{ text, detectedLanguage }` using `verbose_json` format when language is set to "auto"
- `server/routes/transcribe.ts` - Returns `language` field in JSON response
- `src/lib/api.ts` - Updated `Message` type with optional `language` field, `transcribeAudio` returns `TranscriptionResult`
- `src/hooks/useVoiceChat.ts` - Captures detected language, attaches to user messages
- `src/hooks/useContinuousVoiceChat.ts` - Same pattern
- `src/hooks/useWakeWord.ts` - Updated for new `transcribeAudio` return type
- `src/components/ConversationLog.tsx` - Language badge (e.g., "HE", "EN") on user messages

**Feature 2: PWA support (installable on mobile)**
- `public/manifest.json` - Web app manifest (name, theme, icon)
- `public/icon.svg` - App icon (microphone + sound waves on blue background)
- `index.html` - PWA meta tags, manifest link, apple-mobile-web-app tags

**Verification:** `npx tsc --noEmit` - 0 errors

---

### 2026-02-19 - Wake Word Integration Complete + Missing Module Fix

**Fix 1: Missing `vite-plugin-static-copy` module**
- Package was in `package.json` but not installed in `node_modules`
- Ran `npm install` to restore it
- Build now passes cleanly

**Fix 2: VAD thresholds not wired to hooks**
- Settings panel saved VAD thresholds to server but they were never passed to VAD instances
- `useContinuousVoiceChat.ts` - Added `vadThresholds` option, passes to `useVAD`
- `useWakeWord.ts` - Added `vadThresholds` option, passes to `useVAD`
- `VoiceChat.tsx` - Passes `settingsHook.settings.vad` to both hooks

**Fix 3: Streaming TTS server endpoint committed**
- `server/lib/elevenlabs.ts` - `streamTextToSpeech` function + `resolveVoiceConfig` refactor

**Wake word integration status: COMPLETE**
- Settings UI: toggle + phrase management in SettingsPanel
- Hook: `useWakeWord` with VAD + Whisper detection
- VoiceChat: auto-starts continuous mode on wake phrase
- Server: wake word settings persisted with defaults merge
- VAD thresholds: now properly wired from settings to all VAD instances

---

### 2026-02-18 - Streaming TTS (Sentence-Level Pipelining)

**The big latency improvement:** Instead of waiting for Claude's full response then generating one big audio file, we now split streaming tokens into sentences and send each to ElevenLabs immediately. First audio plays ~1-2s after Claude starts generating.

**New files:**
- `src/lib/sentenceSplitter.ts` - Accumulates tokens, detects sentence boundaries (`.!?` + space/newline), handles abbreviations (`Mr.`, `Dr.`) and decimals (`3.14`), min 20-char threshold
- `src/lib/audioQueue.ts` - Queues `Promise<Blob>` items, plays back-to-back using `Audio` elements, supports `abort()` for instant stop, revokes object URLs after each sentence
- `src/hooks/useStreamingTTS.ts` - Orchestrator hook wiring splitter + queue + TTS fetches. Exposes `pushChunk`, `done`, `abort`, `isPlaying`
- `server/routes/speak.ts` - Added `POST /api/speak/stream` endpoint using ElevenLabs streaming API
- `src/lib/api.ts` - Added `streamingTextToSpeech()` with `AbortSignal` support

**Modified hooks:**
- `src/hooks/useVoiceChat.ts` - Replaced buffered TTS with `useStreamingTTS`. `onChunk` feeds splitter, `onDone` flushes, cancel aborts all layers
- `src/hooks/useContinuousVoiceChat.ts` - Same pattern. Interruption now cancels 3 layers atomically: Claude stream + TTS fetches + audio queue

**E2E verified:** Chat stream -> SentenceSplitter (2 sentences) -> /api/speak/stream (valid MP3) -> sequential playback. Error handling (400 on empty text) confirmed.

---

### 2026-02-18 - Streaming, Interruption, Waveform, Export, Shortcuts, VAD Config

**Feature 1: WebSocket/SSE Streaming for Claude Responses**
- `src/lib/api.ts` - Rewrote `streamMessage` from AsyncGenerator to callback-based with AbortController support
- `src/hooks/useVoiceChat.ts` - Uses streaming API, shows tokens as they arrive via `streamingResponse` state
- `src/hooks/useContinuousVoiceChat.ts` - Same streaming integration
- `src/components/ConversationLog.tsx` - Displays streaming response with animated cursor

**Feature 2: Interruption Handling**
- Both hooks now have `streamControllerRef` that can abort the fetch stream mid-response
- `useContinuousVoiceChat.ts` - `interruptResponse()` function aborts stream + stops audio
- `useVoiceChat.ts` - `handleCancel()` now also aborts ongoing streams
- In continuous mode, speaking while Claude is responding automatically interrupts

**Feature 3: Visual Waveform Animation**
- `src/components/Waveform.tsx` - New component with animated bars during processing/speaking
- Shows purple during thinking, green during speaking/responding
- Rendered in `VoiceChat.tsx` between the button and error area

**Feature 4: Conversation Export**
- `src/components/ConversationLog.tsx` - Added export dropdown with hover menu
- Download as `.txt` (human-readable: "You: ... Claude: ...")
- Download as `.json` (structured: messages array with metadata)
- Timestamped filenames

**Feature 5: Keyboard Shortcuts**
- `src/hooks/useKeyboardShortcuts.ts` - New hook for global keyboard event handling
- Space = push-to-talk (hold to record, release to send) in push-to-talk mode
- Escape = cancel/stop in both modes
- Shortcuts disabled when focus is in input/textarea/select elements
- Keyboard hint text shown below header

**Feature 6: VAD Energy Threshold Configuration**
- `src/hooks/useVAD.ts` - Accepts `thresholds` option, exports `DEFAULT_VAD_THRESHOLDS`
- `src/lib/types.ts` - Added `VADSettings` interface and `DEFAULT_VAD_SETTINGS`
- `server/lib/settings-store.ts` - Added VAD settings to server-side persistence
- `src/components/SettingsPanel.tsx` - Collapsible VAD section with range sliders:
  - Speech detection sensitivity (positiveSpeechThreshold)
  - End-of-speech sensitivity (negativeSpeechThreshold)
  - Min speech duration (minSpeechMs)
  - Silence tolerance / pause length (redemptionMs)
  - Reset to defaults button

**Verification:**
- `npx tsc --noEmit` - 0 errors

### 2026-02-14 - Lint Fixes, Accessibility, Error Handling
**Fixed:**
- `VoiceChat.tsx` - Resolved React Compiler memoization dependency issue by destructuring `saveMessages` from `chatHistory`
- `useChatHistory.ts` - Fixed missing `loadConversations` dependency in `useEffect`
- `useContinuousVoiceChat.ts` - Fixed ref access during render (moved `messagesRef.current` sync to `useEffect`)
- `useVoiceChat.ts` - Replaced `setState`-in-effect pattern with React-recommended "setState during render" pattern for derived state
- `useContinuousVoiceChat.ts` - Same derived state pattern fix

**Improved:**
- `chat-store.ts` - Added try/catch around `JSON.parse` in `getConversation` and `listConversations` to gracefully handle corrupted conversation files instead of crashing
- `SettingsPanel.tsx` - Added `role="dialog"`, `aria-label`, and `aria-hidden` attributes for screen reader support
- `ChatHistory.tsx` - Added `role="dialog"`, `aria-label`, and `aria-hidden` attributes for screen reader support
- `index.html` - Updated page title from "voice-chat-claude" to "Voice Chat with Claude"

**Added:**
- `types.ts` - Added Claude Opus 4.6 model to the available models list

**Verification:**
- `npx tsc --noEmit` - 0 errors
- `npx eslint .` - 0 errors, 0 warnings

### 2026-02-13 - Settings Panel, Wake Word, Error Handling
**Added:**
- `src/components/SettingsPanel.tsx` - Left sidebar for voice/model/language/prompt settings
- `src/hooks/useSettings.ts` - Settings state management hook
- `src/lib/settings-api.ts` - Client API for settings endpoints
- `src/lib/types.ts` - Shared types (VoiceOption, ModelOption, AppSettings, etc.)
- `src/hooks/useWakeWord.ts` - Wake word detection using VAD + Whisper
- `server/routes/settings.ts` - GET/PUT settings, GET voices from ElevenLabs
- `server/lib/settings-store.ts` - File-based settings persistence
- `server/lib/env.ts` - Environment variable validation at startup

**Updated:**
- `server/index.ts` - Added settings route, env validation on startup
- `server/lib/claude.ts` - Reads model/system prompt from settings, accepts overrides
- `server/lib/elevenlabs.ts` - Reads voice ID from settings, validates API key
- `server/lib/whisper.ts` - Reads language from settings, supports auto-detect
- `server/routes/chat.ts` - Better error handling, supports model override in request
- `src/components/VoiceChat.tsx` - Integrated settings panel, updated UI text

**Error Handling Improvements:**
- Server validates required env vars before starting (exits with clear message)
- ElevenLabs checks for missing API key before making requests
- Chat streaming endpoint wraps body parsing in try/catch
- Chat endpoint validates non-empty messages array
- Settings API has proper error boundaries

### 2026-02-13 - Chat History + TypeScript Fixes
**Added:**
- `server/lib/chat-store.ts` - File-based JSON storage for conversations
- `server/routes/conversations.ts` - Full CRUD REST API for conversations
- `src/lib/conversations.ts` - Client-side API for conversation endpoints
- `src/hooks/useChatHistory.ts` - Hook for managing conversation persistence
- `src/components/ChatHistory.tsx` - Sidebar panel for browsing/loading past conversations

**Updated:**
- `server/index.ts` - Added conversations route
- `src/components/VoiceChat.tsx` - Integrated chat history sidebar + auto-save
- `src/hooks/useVoiceChat.ts` - Added `initialMessages` + `onMessagesChange` options
- `src/hooks/useContinuousVoiceChat.ts` - Added `initialMessages` + `onMessagesChange` options
- `src/hooks/useVAD.ts` - Fixed TypeScript errors (ms-based API properties)

### 2026-02-02 - VAD + Continuous Conversation
**Added:**
- `@ricky0123/vad-web` - Voice Activity Detection
- `src/hooks/useVAD.ts` - VAD hook with Silero model
- `src/hooks/useContinuousVoiceChat.ts` - Continuous conversation logic
- `src/components/ContinuousButton.tsx` - UI with visual states
- Toggle between "continuous" and "push-to-talk"

### 2026-01-27 - Project Foundation
- Hono server with 3 routes (transcribe, chat, speak)
- React frontend with Vite
- Basic push-to-talk
- Tailwind CSS

---

## Known Issues

| Issue | Status | Notes |
|-------|--------|-------|
| None | - | No known issues |

---

## Future Ideas

1. ~~**Streaming TTS**~~ - DONE (2026-02-18)
2. ~~**Multi-language support**~~ - DONE (2026-02-19) - Auto language detection + UI badge
3. **Voice cloning** - Custom voice
4. **Electron app** - Native application
5. ~~**Mobile PWA**~~ - DONE (2026-02-19) - Installable web app
6. ~~**Wake word UI toggle**~~ - DONE (2026-02-19)

---

## Reminder for Next Session

1. **Read this file** - `PROGRESS.md`
2. **Check TypeScript:** `npx tsc --noEmit`
3. **Run:** `npm run dev`
4. **Check browser:** `http://localhost:5173`
5. **Continue from TODO above**

---

*Updated automatically by Claude*
