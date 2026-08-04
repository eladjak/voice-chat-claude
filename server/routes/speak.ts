import { Hono } from 'hono'
import { synthesize, synthesizeStream, type TTSProvider } from '../lib/tts-router'

export const speakRoute = new Hono()

speakRoute.post('/', async (c) => {
  try {
    const body = await c.req.json<{ text: string; provider?: TTSProvider; voice?: string; format?: 'mp3' | 'ogg' }>()

    if (!body.text) {
      return c.json({ error: 'No text provided' }, 400)
    }

    const result = await synthesize(body.text, {
      provider: body.provider,
      voice: body.voice,
      format: body.format,
    })

    return new Response(new Uint8Array(result.audio), {
      headers: {
        'Content-Type': result.contentType,
        'Content-Length': result.audio.byteLength.toString(),
        'X-TTS-Provider': result.provider,
        'X-TTS-Voice': result.voice,
      },
    })
  } catch (error) {
    console.error('TTS error:', error)
    return c.json(
      { error: error instanceof Error ? error.message : 'TTS failed' },
      500,
    )
  }
})

speakRoute.post('/stream', async (c) => {
  try {
    const body = await c.req.json<{ text: string; provider?: TTSProvider; voice?: string; format?: 'mp3' | 'ogg' }>()

    if (!body.text) {
      return c.json({ error: 'No text provided' }, 400)
    }

    const { stream, contentType, provider } = await synthesizeStream(body.text, {
      provider: body.provider,
      voice: body.voice,
      format: body.format,
    })

    return new Response(stream, {
      headers: {
        'Content-Type': contentType,
        'Transfer-Encoding': 'chunked',
        'Cache-Control': 'no-cache',
        'X-TTS-Provider': provider,
      },
    })
  } catch (error) {
    console.error('TTS streaming error:', error)
    return c.json(
      { error: error instanceof Error ? error.message : 'TTS streaming failed' },
      500,
    )
  }
})
