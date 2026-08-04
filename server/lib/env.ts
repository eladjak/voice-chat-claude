/** Validate required environment variables at startup */
export function validateEnv(): void {
  const required: Array<{ key: string; description: string }> = [
    { key: 'ANTHROPIC_API_KEY', description: 'Anthropic API key for Claude' },
  ]

  const missing = required.filter(({ key }) => !process.env[key])

  if (missing.length > 0) {
    console.error('\n--- Missing Environment Variables ---')
    for (const { key, description } of missing) {
      console.error(`  ${key}: ${description}`)
    }
    console.error('\nPlease set them in your .env file. See .env.example for reference.\n')
    process.exit(1)
  }

  // STT providers: at least one must be set
  const hasGroq = !!process.env.GROQ_API_KEY
  const hasOpenAI = !!process.env.OPENAI_API_KEY
  if (!hasGroq && !hasOpenAI) {
    console.error('\n--- Missing STT Provider ---')
    console.error('  You must set at least one of:')
    console.error('    GROQ_API_KEY (primary, Whisper Turbo, ~8x faster, free tier)')
    console.error('    OPENAI_API_KEY (fallback, whisper-1 large-v3)')
    console.error('\nSee .env.example for reference.\n')
    process.exit(1)
  }
  const sttPref = (process.env.STT_PROVIDER || (hasGroq ? 'groq' : 'openai')).toLowerCase()
  console.log(`[env] STT provider: ${sttPref} (groq=${hasGroq}, openai=${hasOpenAI})`)

  // TTS providers: at least one must be set
  const hasGemini = !!process.env.GEMINI_API_KEY
  const hasEleven = !!process.env.ELEVENLABS_API_KEY
  if (!hasGemini && !hasEleven) {
    console.error('\n--- Missing TTS Provider ---')
    console.error('  You must set at least one of:')
    console.error('    GEMINI_API_KEY (primary, free tier, native Hebrew)')
    console.error('    ELEVENLABS_API_KEY (fallback, English premium)')
    console.error('\nSee .env.example for reference.\n')
    process.exit(1)
  }

  // Informational
  const provider = (process.env.TTS_PROVIDER || (hasGemini ? 'gemini' : 'elevenlabs')).toLowerCase()
  console.log(`[env] TTS provider: ${provider} (gemini=${hasGemini}, elevenlabs=${hasEleven})`)

  // Optional variables with warnings
  const optional: Array<{ key: string; description: string; fallback: string }> = [
    {
      key: 'ELEVENLABS_VOICE_ID',
      description: 'ElevenLabs voice ID',
      fallback: 'Using default "Sarah" voice',
    },
    {
      key: 'GEMINI_TTS_VOICE',
      description: 'Gemini TTS voice name',
      fallback: 'Using default "Charon" (male, warm)',
    },
  ]

  for (const { key, description, fallback } of optional) {
    if (!process.env[key]) {
      console.warn(`  Warning: ${key} not set (${description}). ${fallback}.`)
    }
  }
}
