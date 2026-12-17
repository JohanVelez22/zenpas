import { describe, expect, it } from 'vitest'
import type { VoiceSettings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { Locutor, puntoDeCorte, type DependenciasNeural, type DisponibilidadNeural } from '@renderer/voz/locutor'
import { generarRespuestaImpulso } from '@renderer/voz/procesadoJarvis'

/* ───────── AudioContext falso: suficiente para la cadena neural ───────── */

class Nodo {
  conexiones: Nodo[] = []
  connect(n: Nodo): Nodo {
    this.conexiones.push(n)
    return n
  }
  disconnect(): void {
    this.conexiones = []
  }
}
const param = (value = 0) => ({ value })

class FuenteFalsa extends Nodo {
  buffer: { duration: number } | null = null
  playbackRate = param(1)
  onended: (() => void) | null = null
  private t: ReturnType<typeof setTimeout> | undefined
  constructor(private readonly ctx: CtxFalso) {
    super()
  }
  start(): void {
    this.ctx.reproducidos.push({ duracion: this.buffer!.duration, velocidad: this.playbackRate.value })
    this.t = setTimeout(() => this.onended?.(), 5)
  }
  stop(): void {
    clearTimeout(this.t)
    this.onended?.()
  }
}

class CtxFalso {
  state = 'running'
  sampleRate = 48000
  destination = new Nodo()
  reproducidos: { duracion: number; velocidad: number }[] = []
  resume = async (): Promise<void> => {}
  createAnalyser = () => Object.assign(new Nodo(), { fftSize: 0, smoothingTimeConstant: 0, getFloatTimeDomainData() {} })
  createGain = () => Object.assign(new Nodo(), { gain: param(1) })
  createBiquadFilter = () => Object.assign(new Nodo(), { type: '', frequency: param(), gain: param(), Q: param() })
  createDynamicsCompressor = () =>
    Object.assign(new Nodo(), { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() })
  createDelay = () => Object.assign(new Nodo(), { delayTime: param() })
  createConvolver = () => Object.assign(new Nodo(), { normalize: true, buffer: null })
  createBuffer = (_c: number, n: number, f: number) => ({ duration: n / f, copyToChannel() {} })
  createBufferSource = () => new FuenteFalsa(this)
  decodeAudioData = async (datos: ArrayBuffer) => ({ duration: datos.byteLength / 1000 })
}

function preparar(disp: DisponibilidadNeural = 'lista', fallarEn = -1) {
  const ctx = new CtxFalso()
  const errores: string[] = []
  const hablando: boolean[] = []
  const pedidos: { texto: string; escala: number; voz: string }[] = []
  const preparadas: string[] = []
  let cancelaciones = 0
  const neural: DependenciasNeural = {
    disponibilidad: async () => disp,
    preparar: (id) => void preparadas.push(id),
    sintetizar: async (voz, texto, escala) => {
      const i = pedidos.length
      pedidos.push({ texto, escala, voz })
      await new Promise((r) => setTimeout(r, 1))
      if (i === fallarEn) throw new Error('modelo dañado')
      const pcm = Float32Array.from({ length: 2205 }, (_, k) => 0.5 * Math.sin(k / 4))
      return { pcm, frecuencia: 22050 }
    },
    cancelar: () => void cancelaciones++
  }
  const loc = new Locutor({
    sintetizarNube: async () => new ArrayBuffer(0),
    contexto: () => ctx as unknown as AudioContext,
    neural,
    onHablando: (h) => hablando.push(h),
    onVoces: () => {},
    onError: (m) => errores.push(m)
  })
  const ajustes: VoiceSettings = {
    ...DEFAULT_SETTINGS.voice,
    ttsEngine: 'neural-local',
    neuralVoice: 'es_ES-davefx-medium',
    ttsRate: 1.25
  }
  loc.configurar(ajustes)
  return { ctx, loc, errores, hablando, pedidos, preparadas, ajustes, get cancelaciones() {
    return cancelaciones
  } }
}

const TEXTO =
  'Buenos días, señor. Hoy tiene tres reuniones en el calendario. La primera empieza a las diez. ¿Quiere que le prepare un resumen?'

describe('Locutor con motor neural-local', () => {
  it('trocea, sintetiza en cadena y reproduce todo con la velocidad configurada', async () => {
    const e = preparar()
    await e.loc.hablar(TEXTO)
    expect(e.pedidos.length).toBeGreaterThan(1)
    expect(e.pedidos.map((p) => p.texto).join(' ')).toBe(TEXTO)
    expect(e.pedidos.every((p) => p.voz === 'es_ES-davefx-medium')).toBe(true)
    // length_scale = 1 / rate
    expect(e.pedidos[0]!.escala).toBeCloseTo(0.8)
    expect(e.ctx.reproducidos).toHaveLength(e.pedidos.length)
    expect(e.ctx.reproducidos[0]!.velocidad).toBe(1)
    expect(e.hablando).toEqual([true, false])
    expect(e.loc.hablando).toBe(false)
    expect(e.errores).toEqual([])
  })

  it('callar corta la reproducción y cancela lo pendiente', async () => {
    const e = preparar()
    const p = e.loc.hablar(TEXTO)
    await new Promise((r) => setTimeout(r, 3))
    e.loc.callar()
    await p
    expect(e.loc.hablando).toBe(false)
    expect(e.cancelaciones).toBeGreaterThan(0)
    expect(e.ctx.reproducidos.length).toBeLessThan(e.pedidos.length + 1)
    const antes = e.ctx.reproducidos.length
    await new Promise((r) => setTimeout(r, 30))
    expect(e.ctx.reproducidos.length).toBe(antes)
  })

  it('si la síntesis falla, avisa con un error claro (y pasa a la voz del sistema)', async () => {
    const e = preparar('lista', 1)
    await e.loc.hablar(TEXTO)
    expect(e.errores).toHaveLength(1)
    expect(e.errores[0]).toMatch(/No se pudo usar la voz neural: modelo dañado\. Se usa la voz del sistema\./)
    expect(e.ctx.reproducidos).toHaveLength(1)
    expect(e.loc.hablando).toBe(false)
  })

  it('ElevenLabs sin clave: usa la voz neural en lugar de la del sistema', async () => {
    const e = preparar()
    const loc = new Locutor({
      sintetizarNube: async () => {
        throw new Error('Falta la clave de ElevenLabs.')
      },
      contexto: () => e.ctx as unknown as AudioContext,
      neural: (e.loc as unknown as { deps: { neural: DependenciasNeural } }).deps.neural,
      onHablando: () => {},
      onVoces: () => {},
      onError: (m) => e.errores.push(m)
    })
    loc.configurar({ ...e.ajustes, ttsEngine: 'elevenlabs' })
    await loc.hablar(TEXTO)
    expect(e.errores).toEqual(['Falta la clave de ElevenLabs. Se usa la voz neural.'])
    expect(e.pedidos.length).toBeGreaterThan(1)
    expect(e.ctx.reproducidos).toHaveLength(e.pedidos.length)
  })

  it('si la voz no está descargada, la prepara y no hace esperar', async () => {
    const e = preparar('no-descargada')
    await e.loc.hablar(TEXTO)
    expect(e.preparadas).toEqual(['es_ES-davefx-medium'])
    expect(e.pedidos).toHaveLength(0)
    expect(e.loc.hablando).toBe(false)
  })

  it('el tono se aplica como playbackRate compensado', async () => {
    const e = preparar()
    e.loc.configurar({ ...e.ajustes, ttsRate: 1, ttsPitch: 0.9 })
    await e.loc.hablar('Hola, ¿en qué puedo ayudarle hoy?')
    expect(e.ctx.reproducidos[0]!.velocidad).toBe(0.9)
    expect(e.pedidos[0]!.escala).toBeCloseTo(0.9)
  })
})

describe('procesado tipo JARVIS', () => {
  it('respuesta al impulso estéreo, determinista y que decae', () => {
    const [l, r] = generarRespuestaImpulso(48000, 0.45)
    expect(l.length).toBe(21600)
    expect(r.length).toBe(21600)
    const [l2] = generarRespuestaImpulso(48000, 0.45)
    expect(l2).toEqual(l)
    const energia = (x: Float32Array, a: number, b: number): number => {
      let s = 0
      for (let i = a; i < b; i++) s += x[i]! * x[i]!
      return s
    }
    expect(energia(l, 0, 2000)).toBeGreaterThan(energia(l, 10000, 12000) * 10)
    expect(Math.abs(l[l.length - 1]!)).toBeLessThan(1e-3)
  })
})

describe('hablar mientras se escribe (flujo)', () => {
  it('puntoDeCorte: corta tras oraciones completas, no dentro de código ni en números', () => {
    expect(puntoDeCorte('Hola')).toBe(0)
    expect(puntoDeCorte('Claro. ')).toBe(0) // demasiado corto: espera un poco
    expect(puntoDeCorte('Abrí YouTube en el navegador. Ahora bus')).toBe('Abrí YouTube en el navegador. '.length)
    expect(puntoDeCorte('El valor es 3.5 y sigue')).toBe(0)
    const conCodigo = 'Aquí tienes el ejemplo de código:\n```js\nconst a = 1. \n'
    expect(puntoDeCorte(conCodigo)).toBe('Aquí tienes el ejemplo de código:\n'.length)
  })

  it('empieza a sintetizar la primera oración antes de que llegue el resto', async () => {
    const e = preparar()
    const flujo = e.loc.hablarEnFlujo()
    flujo.agregar('Buenos días, señor. Hoy tiene ')
    await new Promise((r) => setTimeout(r, 2))
    expect(e.pedidos.map((p) => p.texto)).toEqual(['Buenos días, señor.'])
    expect(e.loc.hablando).toBe(true)
    flujo.agregar('tres reuniones. La primera a las diez')
    await flujo.terminar()
    expect(e.pedidos.map((p) => p.texto).join(' ')).toBe('Buenos días, señor. Hoy tiene tres reuniones. La primera a las diez.')
    expect(e.ctx.reproducidos).toHaveLength(e.pedidos.length)
    expect(e.hablando).toEqual([true, false])
    expect(e.loc.hablando).toBe(false)
  })

  it('callar corta el flujo aunque siga llegando texto', async () => {
    const e = preparar()
    const flujo = e.loc.hablarEnFlujo()
    flujo.agregar('Primera oración bastante larga. ')
    await new Promise((r) => setTimeout(r, 2))
    e.loc.callar()
    flujo.agregar('Esto ya no se dice. ')
    await flujo.terminar()
    expect(e.pedidos.map((p) => p.texto)).toEqual(['Primera oración bastante larga.'])
    expect(e.loc.hablando).toBe(false)
  })

  it('un flujo sin texto termina sin hablar', async () => {
    const e = preparar()
    await e.loc.hablarEnFlujo().terminar()
    expect(e.pedidos).toHaveLength(0)
    expect(e.hablando).toEqual([])
  })
})

describe('voz en la nube con respaldo (QA 0.3.6)', () => {
  const LARGO =
    'Buenos días, señor. Hoy tiene tres reuniones en el calendario y una llamada pendiente con el equipo de diseño. ' +
    'La primera reunión empieza a las diez en la sala grande. La segunda es a las doce con el cliente nuevo. ' +
    'Por la tarde tiene la revisión del presupuesto. ¿Quiere que le prepare un resumen de cada una?'

  function conNube(fallarDesde: number) {
    const e = preparar()
    const nube: string[] = []
    const loc = new Locutor({
      sintetizarNube: async (t) => {
        nube.push(t)
        if (nube.length > fallarDesde) throw new Error('ElevenLabs respondió 429: sin saldo.')
        return new ArrayBuffer(500)
      },
      contexto: () => e.ctx as unknown as AudioContext,
      neural: (e.loc as unknown as { deps: { neural: DependenciasNeural } }).deps.neural,
      onHablando: () => {},
      onVoces: () => {},
      onError: (m) => e.errores.push(m)
    })
    loc.configurar({ ...e.ajustes, ttsEngine: 'elevenlabs' })
    return { ...e, loc, nube }
  }

  it('si la nube falla a mitad, el respaldo sigue donde iba sin repetir lo ya dicho', async () => {
    const e = conNube(1)
    await e.loc.hablar(LARGO)
    expect(e.nube.length).toBeGreaterThanOrEqual(2)
    const dichoEnNube = e.nube[0]!
    const dichoNeural = e.pedidos.map((p) => p.texto).join(' ')
    expect(dichoNeural.includes(dichoEnNube)).toBe(false)
    expect(`${dichoEnNube} ${dichoNeural}`).toBe(LARGO)
    expect(e.errores).toEqual(['ElevenLabs respondió 429: sin saldo. Se usa la voz neural.'])
  })

  it('si la nube falla desde el principio, el respaldo lo dice todo', async () => {
    const e = conNube(0)
    await e.loc.hablar(LARGO)
    expect(e.pedidos.map((p) => p.texto).join(' ')).toBe(LARGO)
  })

  it('en flujo: tras un fallo de la nube las oraciones siguientes van directas al respaldo', async () => {
    const e = conNube(0)
    const flujo = e.loc.hablarEnFlujo()
    flujo.agregar('Buenos días, señor, ya lo tengo. ')
    await new Promise((r) => setTimeout(r, 20))
    flujo.agregar('Hoy tiene tres reuniones en el calendario. ')
    await flujo.terminar()
    expect(e.nube).toHaveLength(1)
    expect(e.pedidos.map((p) => p.texto)).toEqual(['Buenos días, señor, ya lo tengo.', 'Hoy tiene tres reuniones en el calendario.'])
    expect(e.errores).toHaveLength(1)
  })
})
