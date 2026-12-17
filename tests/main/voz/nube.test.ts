import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingsStore } from '../../../src/main/contratos'
import { audioGemini, createCloudVoice, esSinSaldo, envolverWav, estiloGemini, extensionPara, VOZ_ELEVENLABS_PREDETERMINADA } from '../../../src/main/voz/nube'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { Settings, VoiceSettings } from '@shared/types'

function crearAjustes(voz: Partial<VoiceSettings> = {}, claves: Record<string, string> = {}, secretos: Record<string, string> = {}): SettingsStore {
  let s: Settings = { ...DEFAULT_SETTINGS, voice: { ...DEFAULT_SETTINGS.voice, ...voz } }
  return {
    get: () => s,
    update: (p) => (s = { ...s, ...p }),
    getProvider: (id) => s.providers.find((p) => p.id === id),
    getApiKey: (id) => claves[id] ?? null,
    setApiKey: () => undefined,
    clearApiKey: () => undefined,
    getSecret: (n) => secretos[n] ?? null,
    setSecret: () => undefined,
    onChange: () => () => undefined,
    dataDir: '/tmp'
  }
}

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } })

const audio = () => new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]).buffer

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('transcribe', () => {
  it('usa OpenAI gpt-4o-mini-transcribe con FormData', async () => {
    fetchMock.mockResolvedValueOnce(json({ text: '  Abre Spotify ' }))
    const voz = createCloudVoice(crearAjustes({ sttEngine: 'openai-whisper', language: 'es' }, { openai: 'sk-test' }))
    await expect(voz.transcribe(audio(), 'audio/wav')).resolves.toBe('Abre Spotify')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer sk-test')
    const form = init.body as FormData
    expect(form.get('model')).toBe('gpt-4o-mini-transcribe')
    expect(form.get('language')).toBe('es')
    const archivo = form.get('file') as File
    expect(archivo.name).toBe('voz.wav')
    expect(archivo.type).toBe('audio/wav')
    expect(archivo.size).toBe(8)
  })

  it('reintenta con whisper-1 si el modelo nuevo no está disponible', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ error: { message: 'model not found' } }, 404))
      .mockResolvedValueOnce(json({ text: 'hola' }))
    const voz = createCloudVoice(crearAjustes({ sttEngine: 'openai-whisper' }, { openai: 'sk' }))
    await expect(voz.transcribe(audio(), 'audio/wav')).resolves.toBe('hola')
    expect((fetchMock.mock.calls[1]![1].body as FormData).get('model')).toBe('whisper-1')
  })

  it('usa Groq whisper-large-v3-turbo con su clave', async () => {
    fetchMock.mockResolvedValueOnce(json({ text: 'qué hora es' }))
    const voz = createCloudVoice(crearAjustes({ sttEngine: 'groq-whisper' }, { groq: 'gsk' }))
    await expect(voz.transcribe(audio(), 'audio/webm;codecs=opus')).resolves.toBe('qué hora es')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions')
    expect(init.headers.Authorization).toBe('Bearer gsk')
    expect((init.body as FormData).get('model')).toBe('whisper-large-v3-turbo')
    expect(((init.body as FormData).get('file') as File).name).toBe('voz.webm')
  })

  it('acepta el audio como vista (Buffer) copiando solo sus bytes', async () => {
    fetchMock.mockResolvedValueOnce(json({ text: 'ok' }))
    const voz = createCloudVoice(crearAjustes({ sttEngine: 'groq-whisper' }, { groq: 'gsk' }))
    const grande = new Uint8Array(100)
    const vista = new Uint8Array(grande.buffer, 10, 20)
    await voz.transcribe(vista as unknown as ArrayBuffer, 'audio/wav')
    expect(((fetchMock.mock.calls[0]![1].body as FormData).get('file') as File).size).toBe(20)
  })

  it('errores claros: falta de clave, audio vacío, 401 y red', async () => {
    await expect(createCloudVoice(crearAjustes({ sttEngine: 'openai-whisper' })).transcribe(audio(), 'audio/wav')).rejects.toThrow(
      /Falta la clave API de OpenAI/
    )
    await expect(createCloudVoice(crearAjustes({ sttEngine: 'groq-whisper' })).transcribe(audio(), 'audio/wav')).rejects.toThrow(
      /Falta la clave API de Groq/
    )
    const voz = createCloudVoice(crearAjustes({ sttEngine: 'groq-whisper' }, { groq: 'gsk' }))
    await expect(voz.transcribe(new ArrayBuffer(0), 'audio/wav')).rejects.toThrow(/vacío/)
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'Invalid API Key' } }, 401))
    await expect(voz.transcribe(audio(), 'audio/wav')).rejects.toThrow(/Groq respondió 401: Invalid API Key.*clave API/)
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(voz.transcribe(audio(), 'audio/wav')).rejects.toThrow(/No se pudo conectar con Groq/)
  })

  it('con motor local elige el proveedor con clave disponible', async () => {
    fetchMock.mockResolvedValue(json({ text: 'x' }))
    await createCloudVoice(crearAjustes({ sttEngine: 'whisper-local' }, { groq: 'gsk' })).transcribe(audio(), 'audio/wav')
    expect(fetchMock.mock.calls[0]![0]).toContain('groq.com')
  })
})

describe('synthesize', () => {
  it('OpenAI TTS: gpt-4o-mini-tts, mp3 y la voz configurada', async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    const voz = createCloudVoice(crearAjustes({ ttsEngine: 'openai', ttsVoice: 'Nova' }, { openai: 'sk' }))
    const buf = await voz.synthesize('Hola, soy Zenpas')
    expect(new Uint8Array(buf)).toEqual(new Uint8Array([1, 2, 3]))
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.openai.com/v1/audio/speech')
    const cuerpo = JSON.parse(init.body as string)
    expect(cuerpo).toMatchObject({ model: 'gpt-4o-mini-tts', voice: 'nova', input: 'Hola, soy Zenpas', response_format: 'mp3' })
  })

  it('OpenAI TTS: voz desconocida (p. ej. una del sistema) → alloy', async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }))
    await createCloudVoice(crearAjustes({ ttsEngine: 'openai', ttsVoice: 'Microsoft Dalia' }, { openai: 'sk' })).synthesize('hola')
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).voice).toBe('alloy')
  })

  it('ElevenLabs: secreto, id de voz y modelo multilingüe', async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([9, 9]), { status: 200 }))
    const voz = createCloudVoice(crearAjustes({ ttsEngine: 'elevenlabs', ttsVoice: 'EXAVITQu4vr4xnSDxMaL' }, {}, { elevenlabs: 'xi-key' }))
    await voz.synthesize('Hola')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL?output_format=mp3_44100_128')
    expect(init.headers['xi-api-key']).toBe('xi-key')
    expect(JSON.parse(init.body)).toMatchObject({ text: 'Hola', model_id: 'eleven_multilingual_v2' })
  })

  it('ElevenLabs sin id de voz válido usa la predeterminada', async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([9]), { status: 200 }))
    await createCloudVoice(crearAjustes({ ttsEngine: 'elevenlabs', ttsVoice: '' }, {}, { elevenlabs: 'k' })).synthesize('Hola')
    expect(fetchMock.mock.calls[0]![0]).toContain(VOZ_ELEVENLABS_PREDETERMINADA)
  })

  it('ElevenLabs sin créditos pasa a la voz neural local y lo guarda', async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: { status: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } }, 401))
    const ajustes = crearAjustes({ ttsEngine: 'elevenlabs' }, {}, { elevenlabs: 'k' })
    await expect(createCloudVoice(ajustes).synthesize('Hola')).rejects.toThrow(/sin créditos.*voz neural local/)
    expect(ajustes.get().voice.ttsEngine).toBe('neural-local')
  })

  it('una clave mal escrita (401 sin cuota) no cambia de voz', async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }, 401))
    const ajustes = crearAjustes({ ttsEngine: 'elevenlabs' }, {}, { elevenlabs: 'k' })
    await expect(createCloudVoice(ajustes).synthesize('Hola')).rejects.toThrow(/401/)
    expect(ajustes.get().voice.ttsEngine).toBe('elevenlabs')
  })

  it('esSinSaldo distingue saldo agotado de otros errores', () => {
    expect(esSinSaldo(402, '')).toBe(true)
    expect(esSinSaldo(429, 'insufficient_quota')).toBe(true)
    expect(esSinSaldo(429, 'Too many requests')).toBe(false)
    expect(esSinSaldo(500, 'quota')).toBe(false)
  })

  it('errores claros', async () => {
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'openai' })).synthesize('hola')).rejects.toThrow(/Falta la clave API de OpenAI/)
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'elevenlabs' })).synthesize('hola')).rejects.toThrow(/Falta la clave de ElevenLabs/)
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'sistema' })).synthesize('hola')).rejects.toThrow(/sistema/)
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'openai' }, { openai: 'sk' })).synthesize('  ')).rejects.toThrow(/No hay texto/)
    fetchMock.mockResolvedValueOnce(json({ detail: { message: 'voice_not_found' } }, 404))
    await expect(
      createCloudVoice(crearAjustes({ ttsEngine: 'elevenlabs', ttsVoice: 'abcdefghijklmnopqrst' }, {}, { elevenlabs: 'k' })).synthesize('hola')
    ).rejects.toThrow(/no encontró la voz/)
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'Rate limit' } }, 429))
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'openai' }, { openai: 'sk' })).synthesize('hola')).rejects.toThrow(/429.*límite/)
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([]), { status: 200 }))
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'openai' }, { openai: 'sk' })).synthesize('hola')).rejects.toThrow(/audio vacío/)
  })
})

describe('extensionPara', () => {
  it('mapea tipos MIME', () => {
    expect(extensionPara('audio/wav')).toBe('wav')
    expect(extensionPara('audio/webm;codecs=opus')).toBe('webm')
    expect(extensionPara('audio/mpeg')).toBe('mp3')
    expect(extensionPara('')).toBe('wav')
  })
})

describe('synthesize con Azure AI Speech', () => {
  it('pide mp3 a la región con la clave y SSML con la voz y la velocidad', async () => {
    fetchMock.mockResolvedValueOnce(new Response(audio(), { status: 200 }))
    const voz = createCloudVoice(crearAjustes({ ttsEngine: 'azure', azureRegion: 'eastus', azureVoice: 'es-CO-GonzaloNeural', ttsRate: 1.2 }, {}, { 'azure-speech': 'az-key' }))
    await voz.synthesize('Hola <Johan> & cía')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://eastus.tts.speech.microsoft.com/cognitiveservices/v1')
    expect(init.headers['Ocp-Apim-Subscription-Key']).toBe('az-key')
    expect(init.headers['X-Microsoft-OutputFormat']).toBe('audio-24khz-48kbitrate-mono-mp3')
    expect(init.body).toBe("<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='es-CO'><voice name='es-CO-GonzaloNeural'><prosody rate='+20%'>Hola &lt;Johan&gt; &amp; cía</prosody></voice></speak>")
  })

  it('sin clave o con región inválida da un error claro; 401 explica la clave', async () => {
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'azure' })).synthesize('hola')).rejects.toThrow(/Falta la clave de Azure/)
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'azure', azureRegion: 'east us/../x' }, {}, { 'azure-speech': 'k' })).synthesize('hola')).rejects.toThrow(/no es válida/)
    fetchMock.mockResolvedValueOnce(new Response('', { status: 401 }))
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'azure' }, {}, { 'azure-speech': 'k' })).synthesize('hola')).rejects.toThrow(/rechazó la clave/)
  })

  it('una voz con formato raro se cambia por Salomé (Colombia)', async () => {
    fetchMock.mockResolvedValueOnce(new Response(audio(), { status: 200 }))
    await createCloudVoice(crearAjustes({ ttsEngine: 'azure', azureVoice: "x'/><script>" }, {}, { 'azure-speech': 'k' })).synthesize('hola')
    expect(fetchMock.mock.calls[0]![1].body).toContain("name='es-CO-SalomeNeural'")
  })
})

describe('voz de Google Gemini', () => {
  const pcm = Buffer.alloc(480, 1)
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(200, 2)])

  it('usa la clave del proveedor Gemini, la voz elegida y un tono según la frase', async () => {
    fetchMock.mockResolvedValueOnce(json({ steps: [{ content: [{ type: 'audio', data: wav.toString('base64') }] }] }))
    const voz = createCloudVoice(crearAjustes({ ttsEngine: 'gemini', geminiVoice: 'Kore' }, { gemini: 'g-key' }))
    const r = await voz.synthesize('¡Hola, Johan!')
    expect(Buffer.from(r).subarray(0, 4).toString()).toBe('RIFF')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(init.headers['x-goog-api-key']).toBe('g-key')
    const body = JSON.parse(init.body as string)
    expect(body.generation_config.speech_config).toEqual([{ voice: 'Kore' }])
    expect(body.input[0].content[0].text).toBe('¡Hola, Johan!')
    expect(body.input[0].content[0].annotations[0].style).toMatch(/alegre/)
  })

  it('si la cuenta no tiene el modelo nuevo, usa el anterior y envuelve el PCM en WAV', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'model not found' } }, 404))
    fetchMock.mockResolvedValueOnce(json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }] }))
    const r = await createCloudVoice(crearAjustes({ ttsEngine: 'gemini', geminiVoice: 'nada' }, { gemini: 'k' })).synthesize('Lo siento, no pude.')
    expect(fetchMock.mock.calls[1]![0]).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent')
    const body = JSON.parse(fetchMock.mock.calls[1]![1].body as string)
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Charon')
    const b = Buffer.from(r)
    expect(b.subarray(0, 4).toString()).toBe('RIFF')
    expect(b.readUInt32LE(24)).toBe(24000)
    expect(b.byteLength).toBe(44 + pcm.byteLength)
  })

  it('sin clave de Gemini explica dónde ponerla', async () => {
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'gemini' })).synthesize('hola')).rejects.toThrow(/clave API de Gemini/)
  })

  it('el tono y el ritmo se eligen por frase', () => {
    expect(estiloGemini('Lo siento, no lo encontré.')).toMatch(/suave/)
    expect(estiloGemini('¿Quieres que siga?')).toMatch(/curiosa/)
    expect(estiloGemini('Son las cinco.', 1.3)).toMatch(/rápido/)
    expect(audioGemini({ nada: 1 })).toBeNull()
    expect(Buffer.from(envolverWav(new Uint8Array(4), 16000)).readUInt32LE(28)).toBe(32000)
  })
})

describe('voz de Google Chirp 3 HD', () => {
  it('usa la clave propia o, si no hay, la de Gemini', async () => {
    fetchMock.mockImplementation(async () => json({ audioContent: Buffer.from('ID3mp3').toString('base64') }))
    const r = await createCloudVoice(crearAjustes({ ttsEngine: 'google', googleVoice: 'es-ES-Chirp3-HD-Kore', ttsRate: 1.1 }, { gemini: 'g' })).synthesize('Hola')
    expect(Buffer.from(r).toString()).toBe('ID3mp3')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://texttospeech.googleapis.com/v1/text:synthesize')
    expect(init.headers['x-goog-api-key']).toBe('g')
    expect(JSON.parse(init.body as string)).toEqual({ input: { text: 'Hola' }, voice: { languageCode: 'es-ES', name: 'es-ES-Chirp3-HD-Kore' }, audioConfig: { audioEncoding: 'MP3', speakingRate: 1.1 } })
    await createCloudVoice(crearAjustes({ ttsEngine: 'google', googleVoice: '../x' }, { gemini: 'g' }, { 'google-tts': 'propia' })).synthesize('Hola')
    expect(fetchMock.mock.calls[1]![1].headers['x-goog-api-key']).toBe('propia')
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string).voice.name).toBe('es-US-Chirp3-HD-Charon')
  })

  it('un 403 explica que hay que activar la API', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'API not enabled' } }, 403))
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'google' }, {}, { 'google-tts': 'k' })).synthesize('hola')).rejects.toThrow(/Cloud Text-to-Speech API/)
  })
})

describe('motor de voz propio', () => {
  it('llama a {baseUrl}/audio/speech con modelo, voz y clave opcional', async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x44, 0, 0, 0, 0, 0, 0, 0, 0]), { status: 200 }))
    const voz = createCloudVoice(
      crearAjustes(
        { ttsEngine: 'propio', customTts: [{ id: 'k1', nombre: 'Kokoro', baseUrl: 'http://localhost:8880/v1/', modelo: 'kokoro', voz: 'ef_dora' }], customTtsId: 'k1' },
        {},
        { 'tts-propio:k1': 'secreto' }
      )
    )
    await voz.synthesize('Hola')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('http://localhost:8880/v1/audio/speech')
    expect(JSON.parse(init.body)).toMatchObject({ model: 'kokoro', voice: 'ef_dora', input: 'Hola' })
    expect(init.headers.Authorization).toBe('Bearer secreto')
  })
  it('sin motor configurado lo explica', async () => {
    await expect(createCloudVoice(crearAjustes({ ttsEngine: 'propio' })).synthesize('hola')).rejects.toThrow(/motor de voz propio/)
  })
})
