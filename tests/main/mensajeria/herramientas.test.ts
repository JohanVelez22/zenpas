import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Ejecutor } from '../../../src/main/herramientas/powershell'
import type { Herramienta } from '../../../src/main/herramientas/tipos'
import { createContactStore } from '../../../src/main/mensajeria/contactos'
import { crearHerramientasMensajeria } from '../../../src/main/mensajeria/herramientas'
import { ajustesFalsos, carpetaTemporal, entornoFalso } from '../herramientas/ayudas'

vi.mock('electron', () => ({}))

const ctx = () => ({ signal: new AbortController().signal, conversationId: 'c1' })

function preparar(opciones: { plataforma?: NodeJS.Platform; salida?: string } = {}) {
  const dir = carpetaTemporal('zenpas-msj-')
  const contactos = createContactStore(dir)
  contactos.save({ name: 'Mamá', aliases: ['madre'], phone: '3001234567', preferredApp: 'whatsapp' }, '57')
  contactos.save({ name: 'Carlos Ruiz', aliases: ['mi jefe'], phone: '+573105550000', telegramUser: 'carlosruiz', preferredApp: 'telegram' }, '57')
  contactos.save({ name: 'Juan Pérez', aliases: [], phone: '3157778888' }, '57')
  contactos.save({ name: 'Juan Gómez', aliases: [], phone: '3159990000' }, '57')
  contactos.save({ name: 'Tía Rosa', aliases: [] }, '57')
  const scripts: string[] = []
  const ejecutor: Ejecutor = async (_archivo, args) => {
    const i = args.indexOf('-EncodedCommand')
    scripts.push(i >= 0 ? Buffer.from(args[i + 1]!, 'base64').toString('utf16le') : args.join(' '))
    return { stdout: opciones.salida ?? 'ZENPAS:{"estado":"ok"}', stderr: '', code: 0 }
  }
  const entorno = entornoFalso(dir, { plataforma: opciones.plataforma ?? 'win32', ejecutor })
  const settings = ajustesFalsos(dir, { defaultCountryCode: '57' })
  const hs = crearHerramientasMensajeria({ entorno, settings, contactos })
  const h = (n: string): Herramienta => hs.find((x) => x.name === n)!
  return { dir, entorno, contactos, scripts, h, hs }
}

describe('herramientas de mensajería', () => {
  it('expone las herramientas con su nivel de riesgo', () => {
    const { hs } = preparar()
    expect(Object.fromEntries(hs.map((x) => [x.name, x.risk]))).toEqual({
      enviar_whatsapp: 'peligroso',
      enviar_telegram: 'peligroso',
      abrir_chat: 'moderado',
      guardar_contacto: 'seguro',
      buscar_contacto: 'seguro',
      listar_contactos: 'seguro'
    })
  })

  it('resumen exacto para WhatsApp', () => {
    const { h } = preparar()
    expect(h('enviar_whatsapp').resumen!({ destinatario: 'mamá', mensaje: 'Llego a las 8 😘' })).toBe('Enviar por WhatsApp a Mamá (+57 300 123 4567): "Llego a las 8 😘"')
    expect(h('enviar_whatsapp').resumen!({ destinatario: '+34 612 345 678', mensaje: 'hola' })).toBe('Enviar por WhatsApp a +34 612 345 678: "hola"')
  })

  it('resumen con archivo, pie y mensaje previo', () => {
    const { h, dir } = preparar()
    const ruta = join(dir, 'foto.jpg')
    expect(h('enviar_whatsapp').resumen!({ destinatario: 'mamá', archivo: ruta, pie: 'mira' })).toBe(`Enviar por WhatsApp a Mamá (+57 300 123 4567) el archivo ${ruta}\ncon el texto: "mira"`)
    expect(h('enviar_whatsapp').resumen!({ destinatario: 'mamá', archivo: ruta, mensaje: 'hola', pie: 'mira' })).toBe(
      `Enviar por WhatsApp a Mamá (+57 300 123 4567): "hola"\ny después el archivo ${ruta}\ncon el texto: "mira"`
    )
    // rutas relativas se resuelven desde la carpeta del usuario
    expect(h('enviar_whatsapp').resumen!({ destinatario: 'mamá', archivo: 'foto.jpg', mensaje: 'pie' })).toBe(`Enviar por WhatsApp a Mamá (+57 300 123 4567) el archivo ${ruta}\ncon el texto: "pie"`)
  })

  it('resumen de Telegram, de contacto sin teléfono y de destinatario ambiguo', () => {
    const { h } = preparar()
    expect(h('enviar_telegram').resumen!({ destinatario: 'mi jefe', mensaje: 'ok' })).toBe('Enviar por Telegram a Carlos Ruiz (@carlosruiz): "ok"')
    expect(h('enviar_whatsapp').resumen!({ destinatario: 'tia rosa', mensaje: 'hola' })).toBe(
      'Enviar por WhatsApp a Tía Rosa (sin teléfono guardado: se abrirá el primer chat que coincida con ese nombre): "hola"'
    )
    expect(h('enviar_whatsapp').resumen!({ destinatario: 'juan', mensaje: 'x' })).toBe('Enviar por WhatsApp a «juan» (no se enviará: hay varios contactos posibles)')
  })

  it('si el destinatario es ambiguo pide aclarar y no ejecuta nada', async () => {
    const { h, scripts } = preparar()
    const r = await h('enviar_whatsapp').run({ destinatario: 'juan', mensaje: 'hola' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/Juan Pérez/)
    expect(r.content).toMatch(/Juan Gómez/)
    expect(r.content).toMatch(/Pregunta al usuario/)
    expect(scripts).toHaveLength(0)
  })

  it('si el destinatario es desconocido pide el número', async () => {
    const { h } = preparar()
    const r = await h('enviar_whatsapp').run({ destinatario: 'Roberto', mensaje: 'hola' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/número de teléfono/)
  })

  it('envía por WhatsApp con el enlace profundo y Enter', async () => {
    const { h, scripts } = preparar()
    const r = await h('enviar_whatsapp').run({ destinatario: 'madre', mensaje: 'Hola ma' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.content).toBe('Envié el mensaje por WhatsApp a Mamá.')
    expect(scripts[0]).toContain("'whatsapp://send?phone=573001234567&text=Hola%20ma'")
  })

  it('valida que el archivo exista antes de automatizar', async () => {
    const { h, scripts, dir } = preparar()
    const r = await h('enviar_whatsapp').run({ destinatario: 'mamá', archivo: join(dir, 'no-existe.png') }, ctx())
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/No encuentro el archivo/)
    expect(scripts).toHaveLength(0)
    writeFileSync(join(dir, 'foto.png'), 'png')
    const r2 = await h('enviar_whatsapp').run({ destinatario: 'mamá', archivo: join(dir, 'foto.png'), pie: 'mira' }, ctx())
    expect(r2.ok).toBe(true)
    expect(scripts[0]).toContain('Zp-PegarImagen')
  })

  it('sin WhatsApp Desktop abre WhatsApp Web y avisa de que falta pulsar Enviar', async () => {
    const { h, entorno } = preparar({ salida: 'ZENPAS:{"estado":"no_instalada"}' })
    const r = await h('enviar_whatsapp').run({ destinatario: 'mamá', mensaje: 'hola\nqué tal' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.content).toMatch(/AÚN NO se ha enviado/)
    expect(entorno.externos).toEqual(['https://web.whatsapp.com/send?phone=573001234567&text=hola%0Aqu%C3%A9%20tal'])
    expect((r.data as { enviado: boolean }).enviado).toBe(false)
  })

  it('sin Telegram Desktop abre t.me y copia el mensaje', async () => {
    const { h, entorno } = preparar({ salida: 'ZENPAS:{"estado":"no_instalada"}' })
    const r = await h('enviar_telegram').run({ destinatario: 'mi jefe', mensaje: 'informe listo' }, ctx())
    expect(r.ok).toBe(true)
    expect(entorno.externos).toEqual(['https://t.me/carlosruiz'])
    expect(await entorno.electron.leerPortapapeles()).toBe('informe listo')
  })

  it('en otros sistemas responde que es solo para Windows', async () => {
    const { h } = preparar({ plataforma: 'linux' })
    const r = await h('enviar_whatsapp').run({ destinatario: 'mamá', mensaje: 'hola' }, ctx())
    expect(r).toEqual({ ok: false, content: 'Esta acción solo está disponible en Windows.' })
  })

  it('un fallo de la automatización devuelve ok:false con el motivo', async () => {
    const dir = carpetaTemporal('zenpas-msj-')
    const contactos = createContactStore(dir)
    const ejecutor: Ejecutor = async () => ({ stdout: '', stderr: 'La ventana de WhatsApp no está en primer plano; me detuve para no escribir en otra aplicación.', code: 1 })
    const hs = crearHerramientasMensajeria({ entorno: entornoFalso(dir, { plataforma: 'win32', ejecutor }), settings: ajustesFalsos(dir), contactos })
    const r = await hs[0]!.run({ destinatario: '+573001234567', mensaje: 'hola' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/primer plano/)
  })

  it('abrir_chat usa la app preferida del contacto', async () => {
    const { h, scripts } = preparar()
    expect(h('abrir_chat').resumen!({ destinatario: 'mi jefe' })).toBe('Abrir el chat de Telegram con Carlos Ruiz')
    const r = await h('abrir_chat').run({ destinatario: 'mi jefe' }, ctx())
    expect(r.ok).toBe(true)
    expect(scripts[0]).toContain("'tg://resolve?domain=carlosruiz'")
    expect(scripts[0]).not.toMatch(/^\s*Zp-PegarTexto '/m)
  })

  it('guardar, buscar y listar contactos', async () => {
    const { h, contactos } = preparar()
    const g = await h('guardar_contacto').run({ nombre: 'Pedro', telefono: '320 000 1111', alias: ['mi hermano'] }, ctx())
    expect(g.ok).toBe(true)
    expect(g.content).toBe('Guardé el contacto Pedro (+57 320 000 1111), alias: mi hermano.')
    // actualizar sin perder datos
    const u = await h('guardar_contacto').run({ nombre: 'pedro', telegram: '@pedro_tg' }, ctx())
    expect(u.content).toMatch(/^Actualicé/)
    const p = contactos.buscar('mi hermano').mejor!
    expect(p).toMatchObject({ name: 'Pedro', phone: '+573200001111', telegramUser: 'pedro_tg', aliases: ['mi hermano'] })
    const malo = await h('guardar_contacto').run({ nombre: 'X', telefono: '12' }, ctx())
    expect(malo.ok).toBe(false)

    const b = await h('buscar_contacto').run({ nombre: 'juan' }, ctx())
    expect(b.content).toMatch(/^Varios contactos/)
    const l = await h('listar_contactos').run({}, ctx())
    expect(l.content).toMatch(/^6 contacto/)
  })
})
