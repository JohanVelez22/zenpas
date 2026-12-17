import { describe, expect, it } from 'vitest'
import { literalPs, type Ejecutor } from '../../../src/main/herramientas/powershell'
import { APP_WHATSAPP, ejecutarPlan, parsearResultado, scriptAutomatizacion } from '../../../src/main/mensajeria/automatizacion'
import { planTelegram } from '../../../src/main/mensajeria/telegram'
import { MAX_URL_CON_TEXTO, planWhatsApp } from '../../../src/main/mensajeria/whatsapp'

const decodificar = (b64: string): string => Buffer.from(b64, 'base64').toString('utf16le')

const MALICIOSOS = [
  "Hola'; Remove-Item -Recurse C:\\ ; '",
  'Te quiero $(Start-Process calc.exe) $env:USERPROFILE',
  'Texto con `backticks` `n y "comillas dobles"',
  "Comillas tipográficas ’; calc; ‘ y ‛ ‚",
  "'@\nStart-Process calc\n@'",
  'Multi\nlínea 😀 ñ'
]

/** Comprueba que cada texto aparece SOLO como literal de comillas simples y no puede cerrarlo. */
function compruebaLiterales(script: string, textos: string[]): void {
  let resto = script
  for (const texto of textos) {
    const lit = literalPs(texto)
    expect(script).toContain(lit)
    // dentro del literal toda comilla simple (de cualquier variante) va duplicada
    const interior = lit.slice(1, -1).replace(/(['‘’‚‛])\1/g, '')
    expect(interior).not.toMatch(/['‘’‚‛]/)
    resto = resto.split(lit).join('')
  }
  // fuera de los literales no queda ningún fragmento del texto malicioso
  for (const trozo of ['Remove-Item', 'calc', '$env:USERPROFILE', '`backticks`', 'Start-Process calc']) {
    if (textos.some((t) => t.includes(trozo))) expect(resto).not.toContain(trozo)
  }
}

describe('scripts de automatización con texto malicioso', () => {
  for (const malo of MALICIOSOS) {
    it(`WhatsApp por nombre: ${JSON.stringify(malo).slice(0, 40)}`, () => {
      const script = scriptAutomatizacion(planWhatsApp({ nombre: malo }, { texto: malo }))
      compruebaLiterales(script, [malo])
    })
    it(`Telegram con archivo y pie: ${JSON.stringify(malo).slice(0, 40)}`, () => {
      const plan = planTelegram({ nombre: 'x', telegramUser: 'pepe_123' }, { archivo: `C:\\fotos\\${malo}.jpg`, pie: malo })
      const script = scriptAutomatizacion(plan)
      compruebaLiterales(script, [malo, `C:\\fotos\\${malo}.jpg`])
    })
  }

  it('el texto en el enlace va codificado y el enlace como literal', () => {
    const plan = planWhatsApp({ nombre: 'Mamá', telefono: '+573001234567' }, { texto: "hola'; calc" })
    expect(plan.uri).toBe('whatsapp://send?phone=573001234567&text=hola\'%3B%20calc')
    const script = scriptAutomatizacion(plan)
    expect(script).toContain(literalPs(plan.uri))
    expect(plan.pasos.filter((p) => p.tipo === 'pegarTexto')).toHaveLength(0)
    expect(plan.pasos.some((p) => p.tipo === 'teclas' && p.vks.join() === '13')).toBe(true)
  })

  it('con mensajes largos pega desde el portapapeles en vez de usar el enlace', () => {
    const largo = 'á'.repeat(MAX_URL_CON_TEXTO)
    const plan = planWhatsApp({ nombre: 'Mamá', telefono: '+573001234567' }, { texto: largo })
    expect(plan.uri).toBe('whatsapp://send?phone=573001234567')
    expect(plan.pasos[0]).toEqual({ tipo: 'pegarTexto', texto: largo })
  })

  it('WhatsApp con imagen: pega imagen, espera vista previa, pie y Enter', () => {
    const plan = planWhatsApp({ nombre: 'Mamá', telefono: '+573001234567' }, { archivo: 'C:\\a.png', pie: 'mira' })
    expect(plan.pasos.map((p) => p.tipo)).toEqual(['pegarImagen', 'esperar', 'pegarTexto', 'teclas', 'esperar'])
    const doc = planWhatsApp({ nombre: 'Mamá', telefono: '+573001234567' }, { archivo: 'C:\\a.pdf' })
    expect(doc.pasos[0]).toEqual({ tipo: 'pegarArchivo', ruta: 'C:\\a.pdf' })
  })

  it('WhatsApp sin teléfono busca el chat con Ctrl+F y pega el nombre', () => {
    const plan = planWhatsApp({ nombre: 'Tía Rosa' }, { texto: 'hola' })
    expect(plan.uri).toBe('whatsapp:')
    expect(plan.pasos[0]).toEqual({ tipo: 'teclas', vks: [0x11, 0x46] })
    expect(plan.pasos).toContainEqual({ tipo: 'pegarTexto', texto: 'Tía Rosa' })
  })

  it('modo abrir no escribe ni pulsa nada', () => {
    expect(planWhatsApp({ nombre: 'M', telefono: '+573001234567' }, {}, 'abrir').pasos).toEqual([])
    expect(planTelegram({ nombre: 'M', telegramUser: 'pepe_123' }, {}, 'abrir').pasos).toEqual([])
  })

  it('el script guarda y restaura el portapapeles y comprueba el foco', () => {
    const script = scriptAutomatizacion(planWhatsApp({ nombre: 'M' }, { texto: 'hola' }))
    expect(script).toContain('$zpCopia = Zp-GuardarPortapapeles')
    expect(script).toContain('Zp-RestaurarPortapapeles $zpCopia')
    expect(script).toContain('function Zp-AsegurarFoco')
    expect(script).toContain('SetForegroundWindow')
    const sinPegar = scriptAutomatizacion({ app: APP_WHATSAPP, pasos: [] })
    expect(sinPegar).not.toContain('$zpCopia = Zp-GuardarPortapapeles')
  })

  it('rechaza teclas y esperas no válidas', () => {
    expect(() => scriptAutomatizacion({ app: APP_WHATSAPP, pasos: [{ tipo: 'teclas', vks: [999] }] })).toThrow()
    expect(() => scriptAutomatizacion({ app: APP_WHATSAPP, pasos: [{ tipo: 'teclas', vks: [] }] })).toThrow()
    expect(() => scriptAutomatizacion({ app: APP_WHATSAPP, pasos: [{ tipo: 'esperar', ms: Number.NaN }] })).toThrow()
  })

  it('ejecuta con -EncodedCommand por powershell.exe y parsea el resultado', async () => {
    const llamadas: { archivo: string; args: string[] }[] = []
    const ejecutor: Ejecutor = async (archivo, args) => {
      llamadas.push({ archivo, args })
      return { stdout: 'ruido\nZENPAS:{"estado":"ok","tituloAntes":"WhatsApp","tituloDespues":"WhatsApp","arrancada":false}\n', stderr: '', code: 0 }
    }
    const r = await ejecutarPlan(ejecutor, planWhatsApp({ nombre: 'M', telefono: '+573001234567' }, { texto: "x'y" }))
    expect(r).toEqual({ estado: 'ok', tituloAntes: 'WhatsApp', tituloDespues: 'WhatsApp', arrancada: false })
    expect(llamadas[0]!.archivo).toBe('powershell.exe')
    const i = llamadas[0]!.args.indexOf('-EncodedCommand')
    if (i >= 0) expect(decodificar(llamadas[0]!.args[i + 1]!)).toContain('whatsapp://send?phone=573001234567')
    else expect(llamadas[0]!.args).toContain('-File')
  })

  it('parsearResultado detecta app no instalada y salidas inválidas', () => {
    expect(parsearResultado('ZENPAS:{"estado":"no_instalada"}').estado).toBe('no_instalada')
    expect(() => parsearResultado('nada')).toThrow()
    expect(() => parsearResultado('ZENPAS:{"estado":"raro"}')).toThrow()
  })
})
