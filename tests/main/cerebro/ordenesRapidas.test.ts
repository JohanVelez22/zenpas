import { describe, expect, it } from 'vitest'
import { ordenRapida, respuestaClima, respuestaOrden, esAutodestruccion, fraseAutodestruccion, separarGuardado } from '../../../src/main/cerebro/ordenesRapidas'

const h = (t: string): string | null => {
  const o = ordenRapida(t)
  return o ? `${o.herramienta}:${JSON.stringify(o.argumentos)}` : null
}

describe('órdenes rápidas', () => {
  it('reconoce las frecuentes con cortesías', () => {
    expect(h('Sube el volumen')).toBe('control_volumen:{"accion":"subir"}')
    expect(h('Oye Zenpas, baja el volumen, por favor.')).toBe('control_volumen:{"accion":"bajar"}')
    expect(h('pon el volumen al 40%')).toBe('control_volumen:{"accion":"establecer","cantidad":40}')
    expect(h('silencio')).toBe('control_volumen:{"accion":"silenciar"}')
    expect(h('Pausa')).toBe('control_multimedia:{"accion":"pausar"}')
    for (const t of ['Pausa Iron Man.', 'Zenpas, pausa la música de Iron Man', 'para', 'detén Back in Black', 'apaga la canción', 'para la canción de Spotify, por favor'])
      expect(h(t)).toBe('control_multimedia:{"accion":"pausar"}')
    expect(h('reanuda Iron Man')).toBe('control_multimedia:{"accion":"reanudar"}')
    expect(h('Bousa Iron Man')).toBe('control_multimedia:{"accion":"pausar"}')
    for (const t of ['¿Qué ves en la pantalla?', 'qué hay en mi pantalla', 'mira mi pantalla', '¿qué ves?']) expect(h(t)).toBe('ver_pantalla:{}')
    expect(h('quita la pausa')).toBe('control_multimedia:{"accion":"reanudar"}')
    for (const t of ['apaga', 'apaga el computador', 'dale']) expect(h(t)).toBeNull()
    expect(h('Reanuda la música')).toBe('control_multimedia:{"accion":"reanudar"}')
    expect(h('dale play')).toBe('control_multimedia:{"accion":"reanudar"}')
    expect(h('siguiente canción')).toBe('control_multimedia:{"accion":"siguiente"}')
    expect(h('¿Qué hora es?')).toBe('hora_fecha:{}')
    expect(h('¿Qué día es hoy?')).toBe('hora_fecha:{}')
  })

  it('lo demás va al modelo', () => {
    for (const t of ['sube el volumen y abre spotify', 'pon música de salsa', 'hola', 'baja el brillo', 'pausa la reunión de mañana'])
      expect(h(t)).toBeNull()
  })

  it('la respuesta de la hora es solo la hora; la del día, el día', () => {
    const r = { ok: true, content: 'Son las 5:56 de la mañana del miércoles 9 de diciembre de 2026.' }
    expect(respuestaOrden(ordenRapida('qué hora es')!, 'qué hora es', r)).toBe('Son las 5:56 de la mañana.')
    expect(respuestaOrden(ordenRapida('qué día es hoy')!, 'qué día es hoy', r)).toBe('Hoy es miércoles 9 de diciembre de 2026.')
  })
})

describe('autodestrucción', () => {
  it('reconoce la orden en sus formas habituales', () => {
    for (const t of ['Autodestrúyete', 'Zenpas, autodestrúyete', 'activa la autodestrucción', 'inicia secuencia de autodestrucción', 'quiero que te autodestruyas', 'auto destrúyete por favor'])
      expect(esAutodestruccion(t), t).toBe(true)
  })
  it('ignora preguntas, negaciones y textos largos', () => {
    for (const t of ['¿qué es la autodestrucción?', 'no te autodestruyas', 'cómo funciona la autodestrucción en las películas', 'hola', 'x'.repeat(90) + ' autodestrúyete'])
      expect(esAutodestruccion(t), t).toBe(false)
  })
  it('las frases tienen cuenta regresiva completa y vuelven al final', () => {
    for (const a of [0, 0.4, 0.9]) {
      const f = fraseAutodestruccion(a)
      expect(f).toMatch(/Cinco\. Cuatro\. Tres\. Dos\. Uno\. ¡Bum!/)
    }
  })
})

describe('modo Iron Man (huevo de pascua)', () => {
  it.each(['modo Iron Man', 'Activa el modo Iron Man', 'Zenpas, protocolo Stark', 'pon la canción de Iron Man', 'soy Iron Man', 'hora de trabajar como Tony Stark', 'modo airon man'])(
    '«%s» pone la canción con el efecto',
    (frase) => {
      const o = ordenRapida(frase)
      expect(o).toMatchObject({ herramienta: 'reproducir_musica', argumentos: { consulta: 'Back in Black AC/DC' }, efecto: 'ironman' })
      expect(respuestaOrden(o!, frase, { ok: true, content: 'Reproduciendo en YouTube: AC/DC - Back In Black' })).toBe('Modo Iron Man activado. Que suene AC/DC.')
    }
  )
  it.each(['ponme Iron Man de Black Sabbath', 'quién es Iron Man', 'qué canción es Iron Man', 'me gusta Iron Man'])('«%s» no lo dispara', (frase) => {
    expect(ordenRapida(frase)?.efecto).toBeUndefined()
  })
})

describe('formato de la hora por voz', () => {
  it.each([
    ['pon la hora en 24 horas', '24h'],
    ['Cambia a formato de 12 horas', '12h'],
    ['usa el reloj de veinticuatro horas', '24h'],
    ['formato de doce horas', '12h'],
    ['Zenpas, pon la hora en formato 24 horas por favor', '24h']
  ])('«%s» → %s', (frase, formato) => {
    expect(ordenRapida(frase)).toMatchObject({ herramienta: 'formato_hora', argumentos: { formato } })
  })
  it('responde con el resultado de la herramienta', () => {
    const o = ordenRapida('pon la hora en 24 horas')!
    expect(respuestaOrden(o, 'pon la hora en 24 horas', { ok: true, content: 'Ahora la hora va en formato de 24 horas. Son las 16:15.' })).toMatch(/24 horas/)
  })
})

describe('apps instaladas y abrir apps sin pasar por el modelo', () => {
  it('reconoce las preguntas y órdenes', async () => {
    const { ordenRapida, pideAccion } = await import('../../../src/main/cerebro/ordenesRapidas')
    expect(ordenRapida('¿Qué aplicaciones tengo instaladas?')).toMatchObject({ herramienta: 'aplicaciones_instaladas', argumentos: {} })
    expect(ordenRapida('¿Qué programas tengo en mi PC?')).toMatchObject({ herramienta: 'aplicaciones_instaladas' })
    expect(ordenRapida('¿Tengo Photoshop?')).toMatchObject({ herramienta: 'aplicaciones_instaladas', argumentos: { filtro: 'photoshop' } })
    expect(ordenRapida('Abre el navegador')).toMatchObject({ herramienta: 'abrir_aplicacion', argumentos: { nombre: 'navegador' } })
    expect(ordenRapida('oye zenpas abre Brave')).toMatchObject({ herramienta: 'abrir_aplicacion', argumentos: { nombre: 'brave' } })
    expect(ordenRapida('abre la carpeta descargas')).toBeNull()
    expect(ordenRapida('abre youtube y pon lofi')).toBeNull()
    expect(ordenRapida('abre google.com')).toBeNull()
    expect(pideAccion('¿Qué aplicaciones tengo?')).toBe(false)
    expect(pideAccion('¿Qué modelo de IA usas?')).toBe(false)
    expect(pideAccion('crea una carpeta en el escritorio')).toBe(true)
    expect(pideAccion('¿puedes abrir Spotify?')).toBe(true)
  })
  it('respuestas habladas', async () => {
    const { ordenRapida, respuestaOrden } = await import('../../../src/main/cerebro/ordenesRapidas')
    const lista = ordenRapida('qué aplicaciones tengo')!
    expect(respuestaOrden(lista, '', { ok: true, content: 'Hay 165 aplicaciones instaladas (destacadas: Brave, Spotify). Todas: A, B.' })).toBe('Tienes 165 aplicaciones instaladas. Entre las principales: Brave, Spotify. Pídeme abrir cualquiera.')
    const tengo = ordenRapida('tengo photoshop')!
    expect(respuestaOrden(tengo, '', { ok: true, content: 'No hay ninguna aplicación instalada que coincida con «photoshop».' })).toBe('No, no veo «photoshop» instalado en este equipo.')
    expect(respuestaOrden(ordenRapida('tengo steam')!, '', { ok: true, content: 'Coinciden 1: Steam.' })).toBe('Sí, tienes Steam.')
  })
})

describe('modo Iron Man sin canción', () => {
  it('no dice «activado» si la música no sonó', () => {
    const o = ordenRapida('modo iron man')!
    expect(o.efecto).toBe('ironman')
    const mal = respuestaOrden(o, 'modo iron man', {
      ok: true,
      content: 'Abrí la búsqueda «Back in Black AC/DC» en Spotify, pero no logré darle a reproducir: todavía NO está sonando. Pulsa reproducir en el resultado que quieras.'
    })
    expect(mal).toBe('No logré poner la canción: te dejé la búsqueda abierta en Spotify, pulsa reproducir en la canción.')
    expect(respuestaOrden(o, 'modo iron man', { ok: true, content: 'Reproduciendo «AC/DC - Back In Black» en Spotify.' })).toBe(o.respuesta)
  })
})

describe('hora en otro lugar y próximo puente', () => {
  it('«¿qué hora es en Japón?» llama a hora_fecha con la zona', () => {
    const o = ordenRapida('¿Qué hora es en Japón?')!
    expect(o).toMatchObject({ herramienta: 'hora_fecha', argumentos: { zona: 'japon' } })
    expect(respuestaOrden(o, '¿Qué hora es en Japón?', { ok: true, content: 'En japon: Son las 3:52 de la tarde del jueves 10 de diciembre de 2026.' })).toBe(
      'En Japón son las 3:52 de la tarde.'
    )
    expect(respuestaOrden(o, '¿Qué hora es en Narnia?', { ok: true, content: 'Hora local: Son las 1:51… (No reconocí el lugar «narnia»…)' })).toContain('No reconozco «Narnia»')
    expect(ordenRapida('qué hora es en mi casa')).toBeNull()
  })
  it('«¿cuándo es el próximo puente?» consulta festivos y elige el primer puente', () => {
    const o = ordenRapida('¿Cuándo es el próximo puente?')!
    expect(o.herramienta).toBe('festivos-colombia__proximos')
    const lista = 'Hoy es 2026-12-10. Próximos festivos:\njueves 2026-12-17: Ficticio\nviernes 2026-12-25: Navidad (puente: fin de semana de tres días)\njueves 2027-01-01: Año Nuevo'
    expect(respuestaOrden(o, '', { ok: true, content: lista })).toBe('El próximo puente es el viernes 25 de diciembre, por Navidad.')
    const f = ordenRapida('cuál es el próximo festivo')!
    expect(respuestaOrden(f, '', { ok: true, content: lista })).toBe('El próximo festivo es el jueves 17 de diciembre, por Ficticio.')
  })
})

describe('dictado directo', () => {
  it('«abre Word y escribe: …» escribe el texto tal cual sin pasar por el modelo', () => {
    const o = ordenRapida('Abre Word y escribe: Reunión el lunes a las 9, sala 2.')!
    expect(o).toMatchObject({ herramienta: 'escribir_en_aplicacion', argumentos: { aplicacion: 'word', texto: 'Reunión el lunes a las 9, sala 2.', nuevo: true } })
    expect(respuestaOrden(o, '', { ok: true, content: 'Escribí el texto en Word (33 caracteres).' })).toBe('Listo, lo escribí en Word.')
    expect(ordenRapida('abre el bloc de notas y escribe: idea para el proyecto')?.argumentos).toMatchObject({ aplicacion: 'bloc de notas', texto: 'idea para el proyecto' })
    expect(ordenRapida('abre Word y escribe una carta para mi jefe')).toBeNull()
  })
  it('«…, y guárdalo como X en Documentos» no se escribe: va a guardar_como y carpeta (caso real 0.3.10)', () => {
    const o = ordenRapida('abre el bloc de notas y escribe: Prueba de Zenpas 0.3.10, y guárdalo como prueba-zenpas en Documentos')!
    expect(o.argumentos).toEqual({ aplicacion: 'bloc de notas', texto: 'Prueba de Zenpas 0.3.10', nuevo: true, guardar_como: 'prueba-zenpas', carpeta: 'documentos' })
    expect(o.respuesta).toBe('Listo, lo escribí en el Bloc de notas y lo guardé como «prueba-zenpas».')
    expect(ordenRapida('abre Word y escribe: lista de compras y guárdala como compras')?.argumentos).toMatchObject({ texto: 'lista de compras', guardar_como: 'compras' })
    // «y guárdalo» sin nombre: decide el modelo
    expect(ordenRapida('abre el bloc de notas y escribe: hola y guárdalo')).toBeNull()
  })
  it('separarGuardado no toca textos sin petición de guardar', () => {
    expect(separarGuardado('pan, leche y huevos')).toEqual({ texto: 'pan, leche y huevos', guardar: false })
    expect(separarGuardado('nota y guárdalo en el escritorio')).toEqual({ texto: 'nota', guardar: true, carpeta: 'escritorio' })
    expect(separarGuardado('el guardia y el salvavidas')).toEqual({ texto: 'el guardia y el salvavidas', guardar: false })
  })
})

describe('puente con el plugin viejo', () => {
  it('un viernes festivo cuenta como puente aunque no venga marcado', () => {
    const o = ordenRapida('¿cuándo es el próximo puente?')!
    const viejo = 'Próximos festivos:\nviernes 2026-12-25: Navidad\nviernes 2027-01-01: Año Nuevo\nlunes 2027-01-11: Día de los Reyes Magos (puente)'
    expect(respuestaOrden(o, '', { ok: true, content: viejo })).toBe('El próximo puente es el viernes 25 de diciembre, por Navidad.')
  })
})

describe('clima directo', () => {
  it('«¿qué tiempo hace en Bogotá?» consulta la herramienta y responde con sus datos', () => {
    const o = ordenRapida('¿Qué tiempo hace en Bogotá?')!
    expect(o).toMatchObject({ herramienta: 'clima', argumentos: { ciudad: 'bogota' } })
    expect(ordenRapida('cómo está el clima en Medellín hoy')?.argumentos).toEqual({ ciudad: 'medellin' })
    expect(ordenRapida('clima en Cali')?.argumentos).toEqual({ ciudad: 'cali' })
    expect(ordenRapida('¿qué tiempo hace?')).toBeNull()
    const datos =
      'Bogotá, Bogotá D.C. (Colombia): parcialmente nublado, 26 °C (sensación 27 °C), humedad 60 %, viento 8 km/h.\n' +
      'Hoy: lluvia ligera, 12–20 °C, 40 % de lluvia\nMañana: nublado, 11–19 °C, 20 % de lluvia'
    expect(respuestaOrden(o, '', { ok: true, content: datos })).toBe(
      'En Bogotá: parcialmente nublado, 26 grados, sensación de 27. Hoy entre 12 y 20 grados, con 40 % de probabilidad de lluvia.'
    )
    expect(respuestaClima('formato raro')).toBe('formato raro')
  })
})

describe('acción denegada', () => {
  it('no lee al usuario la instrucción interna para el modelo', () => {
    const o = ordenRapida('abre la calculadora')!
    const r = respuestaOrden(o, '', { ok: false, content: 'El usuario no autorizó esta acción esta vez. No la repitas en esta respuesta; si más adelante la vuelve a pedir, hazla de nuevo.' })
    expect(r).toBe('Vale, no lo hago.')
  })
})
