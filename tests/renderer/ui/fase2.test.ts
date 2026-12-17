import { describe, expect, it } from 'vitest'
import { argTexto, describirHerramienta, dominio, vistaPreviaMensaje } from '@renderer/estado/herramientas'
import { formatoTelefono, iniciales, normalizarTelefono, opcionesPaises, separarTelefono } from '@renderer/estado/telefonos'
import { camposNeurales, vozInstalada, VOCES_NEURALES_SUGERIDAS } from '@renderer/estado/vozNeural'
import { pareceDeVision, SUGERENCIAS_VISION } from '@renderer/estado/vision'
import { VISTAS } from '@renderer/estado/tipos'
import type { VozApi } from '@renderer/voz/tipos'

describe('describirHerramienta', () => {
  it('describe el envío de WhatsApp según el estado', () => {
    const a = { contacto: 'mamá', mensaje: 'Llego a las 8' }
    expect(describirHerramienta('enviar_whatsapp', a, 'ejecutando')).toMatchObject({ icono: 'whatsapp', texto: 'Enviando WhatsApp a Mamá', extracto: '«Llego a las 8»' })
    expect(describirHerramienta('enviar_whatsapp', a, 'ok').texto).toBe('WhatsApp enviado a Mamá')
    expect(describirHerramienta('enviar_whatsapp', a, 'error').texto).toBe('Enviar WhatsApp a Mamá')
  })
  it('tiene textos amigables para visión, música, documentos y contactos', () => {
    expect(describirHerramienta('ver_pantalla', {}, 'ejecutando').texto).toBe('Mirando tu pantalla')
    expect(describirHerramienta('ver_camara', {}, 'ejecutando')).toMatchObject({ icono: 'camara', texto: 'Mirando por la cámara' })
    expect(describirHerramienta('reproducir_musica', { consulta: 'Bohemian Rhapsody', plataforma: 'spotify' }, 'ok')).toMatchObject({
      icono: 'musica',
      texto: 'Reproduciendo «Bohemian Rhapsody»',
      extracto: 'En Spotify'
    })
    expect(describirHerramienta('leer_documento', { ruta: 'C:\\Docs\\informe.pdf' }, 'ejecutando').texto).toBe('Leyendo informe.pdf')
    expect(describirHerramienta('guardar_contacto', { nombre: 'laura' }, 'ok').texto).toBe('Laura guardado en tus contactos')
    expect(describirHerramienta('enviar_telegram', { contacto: 'Carlos' }, 'ejecutando').icono).toBe('telegram')
  })
  it('agrupa todas las herramientas navegador_*', () => {
    expect(describirHerramienta('navegador_abrir', { url: 'https://www.google.com/travel' }, 'ejecutando')).toMatchObject({ icono: 'navegador', texto: 'Abriendo google.com' })
    expect(describirHerramienta('navegador_buscar', { consulta: 'vuelos' }, 'ok').texto).toBe('Búsqueda de «vuelos» lista')
    expect(describirHerramienta('navegador_algo_nuevo', {}, 'ejecutando').texto).toBe('Usando el navegador')
  })
  it('usa el nombre legible para herramientas desconocidas', () => {
    expect(describirHerramienta('mi_plugin_raro', {}, 'ok')).toEqual({ icono: 'herramienta', texto: 'Mi plugin raro' })
  })
  it('utilidades de argumentos', () => {
    expect(argTexto({ a: '', b: ' x ' }, 'a', 'b')).toBe('x')
    expect(argTexto({ n: 3 }, 'n')).toBe('3')
    expect(dominio('www.ejemplo.co/ruta')).toBe('ejemplo.co')
  })
})

describe('vistaPreviaMensaje', () => {
  it('extrae destinatario, texto y adjunto', () => {
    const v = vistaPreviaMensaje('enviar_whatsapp', { contacto: 'mamá', telefono: '+573104567890', mensaje: 'Hola', adjunto: 'C:\\x\\foto.jpg' })
    expect(v).toEqual({ app: 'whatsapp', destinatario: 'Mamá', detalle: '+573104567890', texto: 'Hola', adjunto: 'foto.jpg' })
  })
  it('añade la arroba al usuario de Telegram', () => {
    expect(vistaPreviaMensaje('enviar_telegram', { contacto: 'Carlos', usuario: 'carlos_dev', texto: 'Ya' })?.detalle).toBe('@carlos_dev')
  })
  it('devuelve null para otras herramientas', () => {
    expect(vistaPreviaMensaje('ejecutar_powershell', {})).toBeNull()
  })
})

describe('teléfonos', () => {
  it('normaliza con el prefijo por defecto', () => {
    expect(normalizarTelefono('300 123 4567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('+34 600 11 22 33', '57')).toBe('+34600112233')
    expect(normalizarTelefono('0034600112233', '57')).toBe('+34600112233')
    expect(normalizarTelefono('573001234567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('  ', '57')).toBe('')
  })
  it('separa prefijo y número', () => {
    expect(separarTelefono('+573001234567', '57')).toEqual({ prefijo: '57', numero: '3001234567' })
    expect(separarTelefono('+593991234567', '57')).toEqual({ prefijo: '593', numero: '991234567' })
    expect(separarTelefono(undefined, '52')).toEqual({ prefijo: '52', numero: '' })
  })
  it('formatea y saca iniciales', () => {
    expect(formatoTelefono('+573001234567')).toBe('+57 300 123 4567')
    expect(iniciales('Carlos Trabajo')).toBe('CT')
    expect(iniciales('mamá')).toBe('MA')
  })
  it('Colombia está en la lista y se conserva un prefijo desconocido', () => {
    expect(opcionesPaises().some((o) => o.valor === '57' && o.texto.includes('Colombia'))).toBe(true)
    expect(opcionesPaises('999')[0]).toEqual({ valor: '999', texto: 'Otro (+999)' })
  })
})

describe('voz neural', () => {
  const base = { estado: 'reposo', cargaModelo: 1, hablando: false, nivelRef: { current: 0 }, voces: [] } as unknown as VozApi
  it('sin campos nuevos usa el catálogo y no permite descargar', () => {
    const n = camposNeurales(base)
    expect(n.disponible).toBe(false)
    expect(n.voces).toBe(VOCES_NEURALES_SUGERIDAS)
    expect(n.descargar).toBeUndefined()
  })
  it('acepta progreso global (número) o por voz (mapa)', () => {
    const global = camposNeurales({ ...base, vocesNeurales: [], cargaVozNeural: 0.4 } as unknown as VozApi)
    expect(global.cargaEsGlobal).toBe(true)
    expect(global.progreso('x')).toBe(0.4)
    const mapa = camposNeurales({ ...base, vocesNeurales: [], cargaVozNeural: { a: 0.5 } } as unknown as VozApi)
    expect(mapa.progreso('a')).toBe(0.5)
    expect(mapa.progreso('b')).toBeUndefined()
  })
  it('reconoce voces descargadas', () => {
    expect(vozInstalada({ id: 'a', nombre: 'A', descargada: true })).toBe(true)
    expect(vozInstalada({ id: 'a', nombre: 'A' })).toBe(false)
  })
})

describe('visión y vistas', () => {
  it('marca modelos con visión', () => {
    expect(pareceDeVision({ id: 'qwen2.5vl:7b', name: '' })).toBe(true)
    expect(pareceDeVision({ id: 'gemma3:4b', name: '' })).toBe(true)
    expect(pareceDeVision({ id: 'llama3.2:3b', name: '' })).toBe(false)
    for (const lista of Object.values(SUGERENCIAS_VISION)) for (const s of lista ?? []) expect(pareceDeVision({ id: s.id, name: s.texto })).toBe(true)
  })
  it('incluye la vista de contactos', () => {
    expect(VISTAS).toContain('contactos')
  })
})
