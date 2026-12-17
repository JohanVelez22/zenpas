import { describe, expect, it } from 'vitest'
import {
  buscarPalabraClave,
  claveFonetica,
  decidirFrase,
  esRuidoSuelto,
  esTranscripcionVacia,
  levenshtein,
  limpiarTranscripcion,
  normalizarTexto
} from '@renderer/voz/palabraClave'
import { DEFAULT_SETTINGS } from '@shared/defaults'

const PALABRAS = DEFAULT_SETTINGS.voice.wakeWords // ['zenpas', 'oye zenpas', 'hey zenpas']

describe('normalización y clave fonética', () => {
  it('normaliza acentos, mayúsculas y puntuación', () => {
    expect(normalizarTexto('¡Óye, ZÉNPAS!  ¿Qué tal?')).toBe('oye zenpas que tal')
  })
  it('agrupa grafías equivalentes de "Zenpas"', () => {
    const k = claveFonetica('zenpas')
    for (const v of ['Zen pass', 'Sem pas', 'Senpas', 'Zempas', 'Sen pass', 'Zenpass', 'zen paz', 'Cenpas'])
      expect(claveFonetica(v), v).toBe(k)
  })
  it('levenshtein', () => {
    expect(levenshtein('senpas', 'senpas')).toBe(0)
    expect(levenshtein('senpas', 'sinpas')).toBe(1)
    expect(levenshtein('', 'abc')).toBe(3)
    expect(levenshtein('kitten', 'sitting')).toBe(3)
  })
})

describe('buscarPalabraClave: positivos', () => {
  const casos = [
    'Zenpas',
    'Zenpas.',
    'Zen pass',
    'Sem pas.',
    'Senpas',
    'Zempas',
    'Sen pass',
    'Zenpass!',
    'Oye Zenpas',
    'Hey, Zen Pass.',
    'Zen paz',
    'Xenpas',
    'Simpas',
    'Zenpa.'
  ]
  for (const c of casos)
    it(`detecta "${c}" sin comando`, () => {
      const r = buscarPalabraClave(c, PALABRAS)
      expect(r.detectada).toBe(true)
      if (r.detectada) expect(r.comando).toBe('')
    })

  it('extrae el comando que sigue a la palabra', () => {
    const r = buscarPalabraClave('Zenpas, abre Spotify.', PALABRAS)
    expect(r).toMatchObject({ detectada: true, comando: 'Abre Spotify.' })
  })
  it('extrae el comando con variantes partidas en varios tokens', () => {
    expect(buscarPalabraClave('Zen pass abre el bloc de notas', PALABRAS)).toMatchObject({ comando: 'Abre el bloc de notas' })
    expect(buscarPalabraClave('Oye, sem pas, ¿qué hora es?', PALABRAS)).toMatchObject({ comando: '¿Qué hora es?' })
  })
  it('restituye los signos de apertura y conserva mayúsculas/acentos del comando', () => {
    expect(buscarPalabraClave('Zenpas ¿cómo está el clima en Bogotá?', PALABRAS)).toMatchObject({
      comando: '¿Cómo está el clima en Bogotá?'
    })
  })
  it('acepta la palabra al final de la frase', () => {
    expect(buscarPalabraClave('Abre Spotify, Zenpas.', PALABRAS)).toMatchObject({ detectada: true, comando: 'Abre Spotify' })
    expect(buscarPalabraClave('¿Qué hora es, Zenpas?', PALABRAS)).toMatchObject({ comando: '¿Qué hora es?' })
  })
  it('funciona con palabras de activación personalizadas', () => {
    expect(buscarPalabraClave('Jarvis, apaga las luces', ['jarvis'])).toMatchObject({ comando: 'Apaga las luces' })
    expect(buscarPalabraClave('Yarvis apaga las luces', ['jarvis']).detectada).toBe(true)
  })
  it('da confianza 1 en coincidencia exacta y menor con errores', () => {
    const a = buscarPalabraClave('Zenpas', PALABRAS)
    const b = buscarPalabraClave('Zenpus', PALABRAS)
    expect(a.detectada && a.confianza).toBe(1)
    expect(b.detectada && b.confianza).toBeLessThan(1)
  })
})

describe('buscarPalabraClave: negativos', () => {
  const casos = [
    '',
    'Hola, ¿cómo estás?',
    'Déjame en paz.',
    'Pásame la sal',
    'Mañana vamos al cine',
    'Sin pasar por la tienda',
    'Las zapatillas nuevas',
    'Gracias por ver el video',
    // la palabra en medio de una conversación no activa
    'Ayer le pregunté a Zenpas por el clima y luego nos fuimos al cine'
  ]
  for (const c of casos)
    it(`no detecta "${c}"`, () => {
      expect(buscarPalabraClave(c, PALABRAS).detectada).toBe(false)
    })

  it('el modo estricto rechaza aproximaciones pero acepta variantes conocidas', () => {
    expect(buscarPalabraClave('Zenpus', PALABRAS, { estricto: true }).detectada).toBe(false)
    expect(buscarPalabraClave('Zen pass', PALABRAS, { estricto: true }).detectada).toBe(true)
    expect(buscarPalabraClave('Zenpas, para', PALABRAS, { estricto: true })).toMatchObject({ comando: 'Para' })
  })
})

describe('filtros de transcripción', () => {
  it('detecta alucinaciones típicas de Whisper', () => {
    expect(esTranscripcionVacia('')).toBe(true)
    expect(esTranscripcionVacia('[MÚSICA]')).toBe(true)
    expect(esTranscripcionVacia(' (risas) ')).toBe(true)
    expect(esTranscripcionVacia('Subtítulos realizados por la comunidad de Amara.org')).toBe(true)
    expect(esTranscripcionVacia('¡Gracias por ver el video!')).toBe(true)
    expect(esTranscripcionVacia('la la la la la')).toBe(true)
    expect(esTranscripcionVacia('Abre Spotify')).toBe(false)
    expect(esTranscripcionVacia('Gracias')).toBe(false)
  })
  it('limpia anotaciones', () => {
    expect(limpiarTranscripcion(' [BLANK_AUDIO] Abre   Spotify (música) ')).toBe('Abre Spotify')
  })
})

describe('decidirFrase', () => {
  const base = { palabras: PALABRAS, palabraActivacion: true }
  it('reposo: solo la palabra → activar', () => {
    expect(decidirFrase(' Zen pass.', { ...base, contexto: 'reposo' })).toEqual({ accion: 'activar' })
  })
  it('reposo: palabra + comando → comando sin la palabra', () => {
    expect(decidirFrase('Zenpas, abre Spotify', { ...base, contexto: 'reposo' })).toEqual({ accion: 'comando', texto: 'Abre Spotify' })
  })
  it('reposo: conversación ajena o alucinación → ignorar', () => {
    expect(decidirFrase('¿Qué vamos a cenar?', { ...base, contexto: 'reposo' })).toEqual({ accion: 'ignorar' })
    expect(decidirFrase('[Música]', { ...base, contexto: 'reposo' })).toEqual({ accion: 'ignorar' })
  })
  it('reposo con palabra de activación desactivada → ignorar siempre', () => {
    expect(decidirFrase('Zenpas, abre Spotify', { ...base, palabraActivacion: false, contexto: 'reposo' })).toEqual({ accion: 'ignorar' })
  })
  it('escuchando: cualquier frase es comando; se quita la palabra si la repite', () => {
    expect(decidirFrase('pon música relajante', { ...base, contexto: 'escuchando' })).toEqual({ accion: 'comando', texto: 'Pon música relajante' })
    expect(decidirFrase('Zenpas, pon música', { ...base, contexto: 'escuchando' })).toEqual({ accion: 'comando', texto: 'Pon música' })
    expect(decidirFrase('Zenpas', { ...base, contexto: 'escuchando' })).toEqual({ accion: 'activar' })
    expect(decidirFrase('Gracias por ver el video', { ...base, contexto: 'escuchando' })).toEqual({ accion: 'ignorar' })
  })
  it('hablando: solo la palabra exacta interrumpe', () => {
    expect(decidirFrase('Zenpas', { ...base, contexto: 'hablando' })).toEqual({ accion: 'interrumpir' })
    expect(decidirFrase('Zenpas, para', { ...base, contexto: 'hablando' })).toEqual({ accion: 'interrumpir', texto: 'Para' })
    expect(decidirFrase('y entonces el sistema', { ...base, contexto: 'hablando' })).toEqual({ accion: 'ignorar' })
  })
})

describe('transcripciones reales de Whisper', () => {
  it('«Same pas, mescuchas» activa con el comando «mescuchas»', () => {
    const r = buscarPalabraClave('Same pas, mescuchas', ['zenpas', 'oye zenpas', 'hey zenpas'])
    expect(r.detectada).toBe(true)
    if (r.detectada) expect(r.comando).toMatch(/mescuchas/i)
  })
  it('«same pas» suelto activa', () => {
    expect(buscarPalabraClave('same pas', ['zenpas']).detectada).toBe(true)
  })
  it('«es lo mismo» no activa', () => {
    expect(buscarPalabraClave('es lo mismo, pasa', ['zenpas']).detectada).toBe(false)
  })
})

/* QA 0.3.6: transcripciones reales de whisper-base con el micrófono del usuario y frases corrientes */
describe('variantes reales de «Zenpas» y frases corrientes (QA 0.3.6)', () => {
  const reposo = (t: string) => decidirFrase(t, { contexto: 'reposo', palabras: PALABRAS, palabraActivacion: true })

  it('«¿En paz me escuchas?» (Whisper por «Zenpas, ¿me escuchas?») entrega la orden', () => {
    expect(reposo('¿En paz me escuchas?')).toEqual({ accion: 'comando', texto: '¿Me escuchas?' })
    expect(reposo('En paz, abre Spotify.')).toEqual({ accion: 'comando', texto: 'Abre Spotify.' })
    expect(reposo('Oye, en paz, ¿qué hora es?')).toEqual({ accion: 'comando', texto: '¿Qué hora es?' })
  })
  it('«en paz» solo al principio activa (un pitido) y nunca en modo estricto', () => {
    for (const t of ['En paz.', 'En pas', 'Empas', 'Enpas']) expect(reposo(t), t).toEqual({ accion: 'activar' })
    expect(decidirFrase('En paz', { contexto: 'hablando', palabras: PALABRAS, palabraActivacion: true })).toEqual({ accion: 'ignorar' })
  })
  it('expresiones con «en paz» no activan', () => {
    for (const t of [
      'Déjame en paz.',
      'Vete en paz',
      'Descansa en paz.',
      'Que en paz descanse',
      'En paz descanse.',
      'En paz y armonía',
      'En paz con todos',
      'Bueno, en paz.',
      'Y en paz descansa',
      'Estamos en paz'
    ])
      expect(reposo(t), t).toEqual({ accion: 'ignorar' })
  })
  it('frases corrientes que suenan parecido no activan', () => {
    for (const t of ['Sin más.', 'Sin más, vámonos', 'Ten paz', 'Sí, en paz', 'Sin pan', 'Sin pasar', 'Siempre pasa lo mismo', 'Es lo mismo, pasa', 'Semana'])
      expect(reposo(t), t).toEqual({ accion: 'ignorar' })
  })
  it('las variantes habituales de whisper-base siguen activando', () => {
    for (const t of ['Same pas', 'Same pass.', 'Sen pas', 'Sen paz', 'Sempas.', 'Zen Paz', 'Sin paz', 'Simpás', 'Sampas', 'Xenpas', 'Zenpas?', 'Shen pas', 'Hola Zenpas'])
      expect(reposo(t), t).toEqual({ accion: 'activar' })
    expect(reposo('Same pass, me escuchas?')).toEqual({ accion: 'comando', texto: '¿Me escuchas?' })
    expect(reposo('Sen paz, abre Spotify')).toEqual({ accion: 'comando', texto: 'Abre Spotify' })
  })
  it('las palabras sueltas del ruido en reposo no activan', () => {
    for (const t of ['y', '¿Qué?', '¡Vamos!', '¡Mira!', 'Sí', 'Pues', 'Oye', 'Zen', 'Gracias', 'Hola']) expect(reposo(t), t).toEqual({ accion: 'ignorar' })
  })
})

describe('comandos falsos por ruido (QA 0.3.6)', () => {
  const base = { palabras: PALABRAS, palabraActivacion: true }
  it('esRuidoSuelto', () => {
    for (const t of ['y', '¿Qué?', '¡Vamos!', '¡Mira!', 'Eh...', 'Mmm', '¿Qué? ¿Qué?', '[Música] y']) expect(esRuidoSuelto(t), t).toBe(true)
    for (const t of ['', 'Sí', 'No', 'Gracias', 'Abre Spotify', '¿Qué hora es?', 'Vamos a la playa', 'Mira el clima']) expect(esRuidoSuelto(t), t).toBe(false)
  })
  it('escuchando: «¿Qué?» o «¡Mira!» solos no se envían al cerebro', () => {
    for (const t of ['¿Qué?', '¡Mira!', '¡Vamos!', 'y', 'Eh.'])
      expect(decidirFrase(t, { ...base, contexto: 'escuchando' }), t).toEqual({ accion: 'ignorar', ruido: true })
    // respuestas cortas legítimas sí se envían
    expect(decidirFrase('Sí.', { ...base, contexto: 'escuchando' })).toEqual({ accion: 'comando', texto: 'Sí.' })
    expect(decidirFrase('¿Qué hora es?', { ...base, contexto: 'escuchando' })).toEqual({ accion: 'comando', texto: '¿Qué hora es?' })
  })
  it('la palabra seguida solo de ruido cuenta como la palabra sola', () => {
    expect(decidirFrase('Zenpas, ¿qué?', { ...base, contexto: 'reposo' })).toEqual({ accion: 'activar' })
    expect(decidirFrase('Same pas, ¡mira!', { ...base, contexto: 'reposo' })).toEqual({ accion: 'activar' })
    expect(decidirFrase('Zenpas, ¿qué?', { ...base, contexto: 'escuchando' })).toEqual({ accion: 'activar' })
    expect(decidirFrase('Zenpas, ¿qué?', { ...base, contexto: 'hablando' })).toEqual({ accion: 'interrumpir' })
  })
})

describe('transcripciones reales de Whisper base en el PC de Johan', () => {
  const P = ['zenpas', 'oye zenpas', 'hey zenpas']
  it('«Ei, simple.» (= «Ey, Zenpas») despierta', () => {
    expect(buscarPalabraClave('Ei, simple.', P).detectada).toBe(true)
    expect(buscarPalabraClave('Hey, simple, ¿qué hora es?', P)).toMatchObject({ detectada: true, comando: '¿Qué hora es?' })
  })
  it('«si en paz» (= «Zenpas») despierta', () => {
    expect(buscarPalabraClave('si en paz', P).detectada).toBe(true)
    expect(buscarPalabraClave('Si en paz, pon música', P)).toMatchObject({ detectada: true, comando: 'Pon música' })
    expect(buscarPalabraClave('Sí, en paz.', P).detectada).toBe(false)
  })
  it('«simple» sin llamada delante no despierta (es una palabra corriente)', () => {
    expect(buscarPalabraClave('Simple.', P).detectada).toBe(false)
    expect(buscarPalabraClave('Es muy simple de hacer', P).detectada).toBe(false)
    expect(buscarPalabraClave('Hey, simple y sencillo', P).detectada).toBe(false)
  })
})
