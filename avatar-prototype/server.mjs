// avatar-prototype/server.mjs
// Elad's Claude Avatar — rose/dark brand, Hebrew-first, Whisper Turbo mic, Claude Code terminal bridge.
//
// Endpoints:
//   GET  /                          -> serves index.html
//   GET  /api/health                -> { anthropic, gemini, groq, tavus_configured, voice, stt }
//   POST /api/chat                  -> { text } -> { reply_text, audio_url, avatar }
//   GET  /api/audio/:id             -> serves cached WAV
//   POST /api/transcribe            -> multipart "audio" + "language" -> { text } (Groq Whisper Turbo)
//   POST /api/tts                   -> { text } -> audio/wav blob (Gemini Charon)
//   POST /api/tavus/conversation    -> Tavus CVI session
//   POST /api/terminal/hook         -> Claude Code hook ingest { event, text, session_id, cwd }
//   GET  /api/terminal/events       -> SSE stream of terminal events

import express from 'express'
import multer from 'multer'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import 'dotenv/config'
import { config as dotenvConfig } from 'dotenv'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
dotenvConfig({ path: join(__dirname, '..', '.env') })

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY
const GEMINI_API_KEY = process.env.GEMINI_API_KEY
const GROQ_API_KEY = process.env.GROQ_API_KEY
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY
const ELEVENLABS_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL'
const ELEVENLABS_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2'
const GEMINI_TTS_VOICE = process.env.GEMINI_TTS_VOICE || 'Charon'
const TAVUS_API_KEY = process.env.TAVUS_API_KEY || ''
const TAVUS_REPLICA_ID = process.env.TAVUS_REPLICA_ID || ''
const TAVUS_PERSONA_ID = process.env.TAVUS_PERSONA_ID || ''
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-4-5-20250929'
const PORT = Number(process.env.AVATAR_PORT || 3100)

if (!ANTHROPIC_API_KEY) console.warn('[warn] ANTHROPIC_API_KEY missing — /api/chat will fail')
if (!GEMINI_API_KEY) console.warn('[warn] GEMINI_API_KEY missing — TTS will fail')
if (!GROQ_API_KEY) console.warn('[warn] GROQ_API_KEY missing — mic transcription will fail')

const audioCache = new Map()
const app = express()
app.use(express.json({ limit: '8mb' }))
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } })

// --- Routes. 3D is primary (TalkingHead + jsdelivr CDN for .glb assets) ---
app.get('/', (_req, res) => { res.sendFile(join(__dirname, 'index-3d.html')) })
app.get('/3d', (_req, res) => { res.sendFile(join(__dirname, 'index-3d.html')) })
app.get('/2d', (_req, res) => { res.sendFile(join(__dirname, 'index.html')) })

// Serve other static assets (but NOT index.html automatically)
app.use(express.static(__dirname, { index: false }))

// --- Conversation memory (per browser session) ----------------------------
// Keeps a short rolling history so Claude has context across turns. Capped to
// avoid unbounded growth. Keyed by an opaque session id sent from the browser.
const SYSTEM_PROMPT = 'אתה עוזר קולי של אלעד. ענה בעברית טבעית, במשפט עד שלושה משפטים קצרים. ישיר וללא הייפ. זכור את ההקשר של השיחה — אתה מקבל את ההיסטוריה.'
const MAX_HISTORY_TURNS = 12       // 12 user+assistant pairs kept in context
const conversations = new Map()    // sessionId -> [{role, content}, ...]
const convoLastSeen = new Map()    // sessionId -> ts (for pruning)

function getHistory(sessionId) {
  if (!sessionId) return []
  return conversations.get(sessionId) || []
}
function appendTurn(sessionId, role, content) {
  if (!sessionId) return
  const arr = conversations.get(sessionId) || []
  arr.push({ role, content })
  // Trim to the last MAX_HISTORY_TURNS*2 messages
  while (arr.length > MAX_HISTORY_TURNS * 2) arr.shift()
  conversations.set(sessionId, arr)
  convoLastSeen.set(sessionId, Date.now())
}
// Prune sessions idle > 2h every 30 min to bound memory.
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000
  for (const [id, ts] of convoLastSeen) {
    if (ts < cutoff) { conversations.delete(id); convoLastSeen.delete(id) }
  }
}, 30 * 60 * 1000).unref?.()

// --- Claude chat -----------------------------------------------------------
async function chatWithClaude(userText, sessionId) {
  const history = getHistory(sessionId)
  const messages = [...history, { role: 'user', content: userText }]
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 512,
      system: SYSTEM_PROMPT,
      messages,
    }),
  })
  if (!res.ok) { const e = await res.text(); throw new Error(`Claude ${res.status}: ${e.slice(0,300)}`) }
  const data = await res.json()
  const reply = (data.content || []).find((b) => b.type === 'text')?.text || ''
  if (reply && sessionId) {
    appendTurn(sessionId, 'user', userText)
    appendTurn(sessionId, 'assistant', reply)
  }
  return reply
}

// Allow-list for Gemini TTS voices to prevent arbitrary strings hitting the API
// All 30 Gemini voices + ElevenLabs fallback option. Smart router falls back to ElevenLabs
// when Gemini returns finishReason=OTHER (common on Hebrew for some voices).
// Elad's verified preferred Hebrew voices: Orus, Rasalgethi, Charon, Achernar.
const ALLOWED_VOICES = new Set([
  // ⭐ Preferred (Hebrew-verified)
  'Orus', 'Rasalgethi', 'Charon', 'Achernar',
  // Male (Gemini multilingual; Hebrew not all tested)
  'Puck', 'Fenrir', 'Algenib', 'Iapetus', 'Enceladus', 'Umbriel', 'Alnilam',
  'Schedar', 'Achird', 'Zubenelgenubi', 'Sadachbia', 'Sadaltager', 'Algieba',
  // Female
  'Zephyr', 'Kore', 'Sulafat', 'Leda', 'Aoede', 'Callirrhoe', 'Autonoe',
  'Despina', 'Erinome', 'Laomedeia', 'Gacrux', 'Pulcherrima', 'Vindemiatrix',
  // Explicit ElevenLabs
  'elevenlabs-sarah',
])
function pickVoice(requested) {
  if (requested && ALLOWED_VOICES.has(String(requested))) return String(requested)
  return GEMINI_TTS_VOICE
}

// --- Gemini TTS ------------------------------------------------------------
function pcmToWav(pcm, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8
  const blockAlign = (channels * bitsPerSample) / 8
  const dataSize = pcm.length
  const buffer = Buffer.alloc(44 + dataSize); let o = 0
  buffer.write('RIFF', o); o += 4
  buffer.writeUInt32LE(36 + dataSize, o); o += 4
  buffer.write('WAVE', o); o += 4
  buffer.write('fmt ', o); o += 4
  buffer.writeUInt32LE(16, o); o += 4
  buffer.writeUInt16LE(1, o); o += 2
  buffer.writeUInt16LE(channels, o); o += 2
  buffer.writeUInt32LE(sampleRate, o); o += 4
  buffer.writeUInt32LE(byteRate, o); o += 4
  buffer.writeUInt16LE(blockAlign, o); o += 2
  buffer.writeUInt16LE(bitsPerSample, o); o += 2
  buffer.write('data', o); o += 4
  buffer.writeUInt32LE(dataSize, o); o += 4
  pcm.copy(buffer, 44)
  return buffer
}

async function geminiTts(text, voice = GEMINI_TTS_VOICE) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${GEMINI_API_KEY}`
  const body = {
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
  }
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) { const e = await res.text(); throw new Error(`Gemini TTS ${res.status}: ${e.slice(0,300)}`) }
  const data = await res.json()
  const finishReason = data?.candidates?.[0]?.finishReason
  const b64 = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data
  if (!b64) throw new Error(`Gemini TTS empty (finishReason=${finishReason || 'unknown'}) — Hebrew may not be officially supported on this model`)
  return { buf: pcmToWav(Buffer.from(b64, 'base64')), mime: 'audio/wav', provider: 'gemini' }
}

// --- ElevenLabs TTS (fallback when Gemini fails on Hebrew) ---
async function elevenlabsTts(text, voiceId = ELEVENLABS_VOICE_ID) {
  if (!ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY missing')
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: {
      'xi-api-key': ELEVENLABS_API_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      text,
      model_id: ELEVENLABS_MODEL,
      voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0.0, use_speaker_boost: true },
    }),
  })
  if (!res.ok) { const e = await res.text(); throw new Error(`ElevenLabs ${res.status}: ${e.slice(0,300)}`) }
  const ab = await res.arrayBuffer()
  return { buf: Buffer.from(ab), mime: 'audio/mpeg', provider: 'elevenlabs' }
}

// Smart TTS: try Gemini first, fall back to ElevenLabs on Hebrew-unsupported / OTHER / any error.
// Exception: if voice explicitly requests 'elevenlabs-sarah', skip Gemini and go direct to ElevenLabs.
async function smartTts(text, voice) {
  if (voice === 'elevenlabs-sarah') {
    if (!ELEVENLABS_API_KEY) throw new Error('ElevenLabs requested but ELEVENLABS_API_KEY missing')
    return await elevenlabsTts(text)
  }
  try { return await geminiTts(text, voice) }
  catch (geminiErr) {
    console.warn('[tts] gemini failed:', geminiErr.message, '— falling back to ElevenLabs')
    if (!ELEVENLABS_API_KEY) throw geminiErr
    return await elevenlabsTts(text)
  }
}

// --- Groq Whisper Turbo ---------------------------------------------------
async function groqTranscribe(audioBuffer, mimeType, language = 'he') {
  if (!GROQ_API_KEY) throw new Error('GROQ_API_KEY missing')
  const form = new FormData()
  const blob = new Blob([audioBuffer], { type: mimeType || 'audio/webm' })
  form.append('file', blob, 'speech.webm')
  form.append('model', 'whisper-large-v3-turbo')
  if (language) form.append('language', language)
  form.append('response_format', 'json')
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${GROQ_API_KEY}` },
    body: form,
  })
  if (!res.ok) { const e = await res.text(); throw new Error(`Groq ${res.status}: ${e.slice(0,300)}`) }
  return await res.json()
}

// --- Tavus CVI (optional) --------------------------------------------------
async function createTavusConversation({ greeting } = {}) {
  if (!TAVUS_API_KEY || !TAVUS_REPLICA_ID) return { enabled: false, reason: 'TAVUS_API_KEY or TAVUS_REPLICA_ID missing' }
  const payload = {
    replica_id: TAVUS_REPLICA_ID,
    conversation_name: 'claude-avatar-prototype',
    custom_greeting: greeting || 'שלום אלעד, אני מקשיב.',
    properties: { max_call_duration: 600, participant_left_timeout: 60, enable_recording: false },
  }
  if (TAVUS_PERSONA_ID) payload.persona_id = TAVUS_PERSONA_ID
  const res = await fetch('https://tavusapi.com/v2/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': TAVUS_API_KEY },
    body: JSON.stringify(payload),
  })
  if (!res.ok) { const e = await res.text(); return { enabled: false, reason: `Tavus ${res.status}: ${e.slice(0,200)}` } }
  const data = await res.json()
  return { enabled: true, conversation_id: data.conversation_id, conversation_url: data.conversation_url }
}

// --- SSE clients for terminal events --------------------------------------
const sseClients = new Set()
function broadcastTerminal(event, payload) {
  const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
  for (const client of sseClients) {
    try { client.write(line) } catch (_) { sseClients.delete(client) }
  }
}

// --- Routes ---------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    anthropic: Boolean(ANTHROPIC_API_KEY),
    gemini: Boolean(GEMINI_API_KEY),
    elevenlabs: Boolean(ELEVENLABS_API_KEY),
    groq: Boolean(GROQ_API_KEY),
    tavus_configured: Boolean(TAVUS_API_KEY && TAVUS_REPLICA_ID),
    voice: GEMINI_TTS_VOICE,
    stt: GROQ_API_KEY ? 'groq-whisper-large-v3-turbo' : 'none',
    tts: 'gemini → elevenlabs fallback',
  })
})

app.post('/api/chat', async (req, res) => {
  try {
    const text = String(req.body?.text || '').trim()
    if (!text) return res.status(400).json({ error: 'text required' })
    const voice = pickVoice(req.body?.voice)
    const sessionId = String(req.body?.session_id || '').slice(0, 64) || null
    const reply = await chatWithClaude(text, sessionId)
    if (!reply) return res.status(502).json({ error: 'empty reply from Claude' })
    let audio_url = null
    let provider = null
    try {
      const audio = await smartTts(reply, voice)
      const id = randomUUID(); audioCache.set(id, { buf: audio.buf, mime: audio.mime })
      setTimeout(() => audioCache.delete(id), 5 * 60 * 1000)
      audio_url = `/api/audio/${id}`
      provider = audio.provider
    } catch (e) { console.error('[tts]', e.message) }
    res.json({
      reply_text: reply,
      audio_url,
      voice,
      tts_provider: provider,
      avatar: { mode: TAVUS_API_KEY && TAVUS_REPLICA_ID ? 'tavus' : 'fallback-svg' },
      history_len: sessionId ? getHistory(sessionId).length : 0,
    })
  } catch (e) { console.error('[chat]', e); res.status(500).json({ error: e.message }) }
})

// Reset conversation memory for a session (the "נקה" / new-chat button).
app.post('/api/chat/reset', (req, res) => {
  const sessionId = String(req.body?.session_id || '').slice(0, 64)
  if (sessionId) { conversations.delete(sessionId); convoLastSeen.delete(sessionId) }
  res.json({ ok: true, session_id: sessionId })
})

app.get('/api/audio/:id', (req, res) => {
  const entry = audioCache.get(req.params.id)
  if (!entry) return res.status(404).send('not found')
  res.setHeader('content-type', entry.mime); res.setHeader('cache-control', 'no-store')
  res.send(entry.buf)
})

app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'audio file required' })
    const language = req.body?.language || 'he'
    const result = await groqTranscribe(req.file.buffer, req.file.mimetype, language)
    res.json({ text: result.text || '', language })
  } catch (e) { console.error('[transcribe]', e); res.status(500).json({ error: e.message }) }
})

app.post('/api/tts', async (req, res) => {
  try {
    const text = String(req.body?.text || '').trim()
    if (!text) return res.status(400).json({ error: 'text required' })
    const voice = pickVoice(req.body?.voice)
    const audio = await smartTts(text, voice)
    res.setHeader('content-type', audio.mime)
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-voice', voice)
    res.setHeader('x-tts-provider', audio.provider)
    res.send(audio.buf)
  } catch (e) { console.error('[tts-direct]', e); res.status(500).json({ error: e.message }) }
})

app.post('/api/tavus/conversation', async (req, res) => {
  try { res.json(await createTavusConversation({ greeting: req.body?.greeting })) }
  catch (e) { res.status(500).json({ enabled: false, reason: e.message }) }
})

// --- Terminal bridge (Claude Code hooks) ----------------------------------
app.post('/api/terminal/hook', (req, res) => {
  const { event, text, session_id, cwd } = req.body || {}
  if (!event || !text) return res.status(400).json({ error: 'event and text required' })
  // Cap text for SSE
  const cappedText = String(text).slice(0, 4000)
  broadcastTerminal(event === 'user-prompt-submit' ? 'user-prompt' : 'assistant-response',
    { text: cappedText, session_id: session_id || '', cwd: cwd || '', ts: new Date().toISOString() })
  res.json({ ok: true })
})

// Paste the transcript into the currently-focused window (usually Claude Code terminal).
// Uses PowerShell SendKeys after a delay so Elad can Alt-Tab to the terminal.
// Text is already on clipboard from the browser — we just send Ctrl+V + Enter.
import { spawn as spawnProc } from 'node:child_process'
app.post('/api/paste-to-foreground', (req, res) => {
  try {
    const delayMs = Math.max(1000, Math.min(10000, Number(req.body?.delayMs || 3000)))
    const pressEnter = req.body?.pressEnter !== false
    res.json({ ok: true, delayMs, pressEnter })
    // Fire-and-forget after response returned
    setTimeout(() => {
      const keys = pressEnter ? '^v{ENTER}' : '^v'
      const ps = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`
      const proc = spawnProc('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, detached: true })
      proc.unref()
    }, delayMs)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/api/terminal/events', (req, res) => {
  res.setHeader('content-type', 'text/event-stream')
  res.setHeader('cache-control', 'no-cache, no-transform')
  res.setHeader('connection', 'keep-alive')
  res.flushHeaders()
  res.write(': connected\n\n')
  sseClients.add(res)
  req.on('close', () => sseClients.delete(res))
})

app.listen(PORT, () => {
  console.log(`\nClaude Avatar -> http://localhost:${PORT}`)
  console.log(`  anthropic: ${Boolean(ANTHROPIC_API_KEY)}`)
  console.log(`  gemini:    ${Boolean(GEMINI_API_KEY)} (voice=${GEMINI_TTS_VOICE})`)
  console.log(`  groq:      ${Boolean(GROQ_API_KEY)} (whisper-large-v3-turbo)`)
  console.log(`  tavus:     ${Boolean(TAVUS_API_KEY && TAVUS_REPLICA_ID)}`)
  console.log(`  terminal:  POST /api/terminal/hook  ·  SSE /api/terminal/events`)
})
