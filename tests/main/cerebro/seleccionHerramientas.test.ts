import { describe, expect, it, vi } from 'vitest'
import type { ToolDefinition } from '@shared/types'
import { seleccionarHerramientas } from '../../../src/main/cerebro/seleccionHerramientas'
import { catalogoReal } from '../herramientas/catalogoReal'

vi.mock('electron', () => ({}))

/** nombres reales de las herramientas integradas de Zenpas 0.3 */
const NOMBRES =
  'abrir_aplicacion abrir_url buscar_web abrir_carpeta buscar_archivos control_volumen control_multimedia brillo_pantalla escribir_texto enviar_teclas info_sistema procesos cerrar_proceso portapapeles_leer portapapeles_escribir captura_pantalla hora_fecha calcular clima precio_divisa recordatorio temporizador listar_recordatorios cancelar_recordatorio crear_nota recordar olvidar buscar_recuerdos bloquear_pc suspender apagar reiniciar cancelar_apagado modo_no_molestar abrir_configuracion_windows ejecutar_powershell correo_no_leidos correo_buscar correo_leer correo_enviar correo_responder calendario_eventos calendario_crear calendario_borrar ver_pantalla leer_pantalla ver_camara describir_imagen leer_documento enviar_whatsapp enviar_telegram abrir_chat guardar_contacto buscar_contacto listar_contactos reproducir_musica navegador_abrir navegador_leer navegador_clic navegador_escribir navegador_tecla navegador_desplazar navegador_atras navegador_ver navegador_cerrar ejecutar_rutina listar_rutinas crear_rutina titulares_noticias chistes__contar cripto__precio cripto__buscar wikipedia-es__resumen wikipedia-es__buscar'.split(
    ' '
  )
const TODAS: ToolDefinition[] = NOMBRES.map((name) => ({
  name,
  description: `Herramienta ${name.replace(/_/g, ' ')}.`,
  parameters: { type: 'object', properties: {} },
  risk: 'seguro',
  source: 'integrada',
  enabled: true
}))

const elegir = (frase: string, max = 10): string[] => seleccionarHerramientas(TODAS, frase, { max }).map((t) => t.name)

describe('seleccionarHerramientas', () => {
  it('un saludo no lleva herramientas (el modelo pequeño no se distrae)', () => {
    expect(elegir('hola me escuchas')).toEqual([])
    expect(elegir('Hola Zenpas, ¿cómo estás?')).toEqual([])
  })

  it.each([
    ['abre el bloc de notas', 'abrir_aplicacion'],
    ['pon música de Shakira', 'reproducir_musica'],
    ['manda un whatsapp a mamá diciendo que llego tarde', 'enviar_whatsapp'],
    ['envíale un mensaje por telegram a Pedro', 'enviar_telegram'],
    ['¿qué hora es?', 'hora_fecha'],
    ['¿qué tiempo hace en Cali?', 'clima'],
    ['sube el volumen', 'control_volumen'],
    ['¿qué ves en mi pantalla?', 'ver_pantalla'],
    ['lee mis correos no leídos', 'correo_no_leidos'],
    ['¿qué tengo en el calendario mañana?', 'calendario_eventos'],
    ['busca en internet el precio del dólar', 'buscar_web'],
    ['recuérdame llamar al médico a las 5', 'recordatorio'],
    ['apaga el equipo', 'apagar'],
    ['¿cuánto es 15 por 23?', 'calcular'],
    ['dime en cuánto está el dólar en estos momentos', 'precio_divisa'],
    ['¿a cómo está el euro hoy?', 'precio_divisa'],
    ['lee esta página', 'navegador_leer'],
    ['abre youtube', 'navegador_abrir']
  ])('«%s» incluye %s', (frase, esperada) => {
    const r = elegir(frase)
    expect(r).toContain(esperada)
    expect(r.length).toBeLessThanOrEqual(10)
  })

  it('«abre la calculadora» es abrir una aplicación, no calcular', () => {
    const r = elegir('abre la calculadora')
    expect(r).toContain('abrir_aplicacion')
    expect(r).not.toContain('calcular')
    expect(elegir('abre el bloc de notas')).not.toContain('crear_nota')
  })

  it('respeta el máximo y mantiene las usadas en los últimos mensajes', () => {
    const r = seleccionarHerramientas(TODAS, 'ciérralo', {
      max: 8,
      historial: [{ id: 'a', role: 'assistant', content: '', createdAt: 1, toolCalls: [{ id: 'c', name: 'navegador_abrir', arguments: {} }] }]
    }).map((t) => t.name)
    expect(r).toContain('navegador_abrir')
    expect(r).toContain('navegador_cerrar')
    expect(r.length).toBeLessThanOrEqual(8)
  })

  it('un saludo no lleva herramientas aunque el historial tenga alguna (caso real: «hola» → abrir_aplicacion)', () => {
    const historial = [{ id: 'a', role: 'assistant' as const, content: '', createdAt: 1, toolCalls: [{ id: 'c', name: 'abrir_aplicacion', arguments: { nombre: 'calculadora' } }] }]
    for (const f of ['hola', 'Hola, Zenpas.', '¿cómo estás?', 'gracias', 'buenas noches']) {
      expect(seleccionarHerramientas(TODAS, f, { max: 8, historial })).toEqual([])
    }
    // pero «otra vez» sí continúa con lo último que se hizo
    expect(seleccionarHerramientas(TODAS, 'otra vez', { max: 8, historial }).map((t) => t.name)).toContain('abrir_aplicacion')
  })

  it('con pocas herramientas devuelve todas', () => {
    expect(seleccionarHerramientas(TODAS.slice(0, 3), 'hola', { max: 10 })).toHaveLength(3)
  })
})

/**
 * Batería de frases reales (español de Colombia) contra el catálogo REAL de herramientas (nombres y
 * descripciones de verdad, sin ejecutar_powershell, que viene desactivada). «a|b» = vale cualquiera.
 * El motor local recibe 8 herramientas y Ollama/LM Studio 10: se prueba con el límite más estricto.
 */
const BATERIA: [string, string][] = [
  ['crea un archivo llamado compras con leche y pan', 'crear_archivo'],
  ['agrega huevos al archivo de compras', 'editar_archivo'],
  // aplicaciones
  ['abre la calculadora', 'abrir_aplicacion'],
  ['abre el bloc de notas', 'abrir_aplicacion'],
  ['ábreme Spotify', 'abrir_aplicacion'],
  ['abre Word por favor', 'abrir_aplicacion'],
  ['ejecuta el administrador de tareas', 'abrir_aplicacion'],
  ['inicia Discord', 'abrir_aplicacion'],
  ['abre Chrome', 'abrir_aplicacion'],
  ['abre el explorador de archivos', 'abrir_aplicacion'],
  ['abre Visual Studio Code', 'abrir_aplicacion'],
  ['cierra el Chrome', 'cerrar_proceso'],
  ['mata el proceso de Excel que se quedó pegado', 'cerrar_proceso'],
  // web y navegador
  ['abre YouTube y busca el canal de Dross', 'navegador_abrir|buscar_web'],
  ['abre youtube', 'navegador_abrir|abrir_url'],
  ['busca en internet recetas de ajiaco', 'buscar_web|navegador_abrir'],
  ['búscame en Google el horario de Transmilenio', 'buscar_web|navegador_abrir'],
  ['entra a eltiempo.com', 'abrir_url|navegador_abrir'],
  ['abre la página de Bancolombia', 'navegador_abrir|abrir_url'],
  ['lee esta página', 'navegador_leer'],
  ['dale clic al botón de iniciar sesión', 'navegador_clic'],
  ['baja un poco en la página', 'navegador_desplazar'],
  ['vuelve atrás en el navegador', 'navegador_atras'],
  ['cierra el navegador', 'navegador_cerrar'],
  ['escribe mi correo en el campo de usuario', 'navegador_escribir'],
  ['busca en YouTube tutoriales de Excel', 'buscar_web|navegador_abrir'],
  ['muéstrame en el mapa cómo llegar a Monserrate', 'buscar_web|navegador_abrir'],
  // música
  ['pon música de Shakira', 'reproducir_musica'],
  ['ponme Despacito', 'reproducir_musica'],
  ['reproduce la playlist de vallenatos en Spotify', 'reproducir_musica'],
  ['quiero escuchar a Karol G', 'reproducir_musica'],
  ['colócame algo de salsa', 'reproducir_musica'],
  ['pausa la música', 'control_multimedia'],
  ['siguiente canción', 'control_multimedia'],
  ['pasa a la canción anterior', 'control_multimedia'],
  ['para la música', 'control_multimedia'],
  ['reanuda la canción', 'control_multimedia'],
  // volumen y brillo
  ['sube el volumen', 'control_volumen'],
  ['bájale al volumen', 'control_volumen'],
  ['pon el volumen al 50', 'control_volumen'],
  ['silencia el computador', 'control_volumen'],
  ['quita el silencio', 'control_volumen'],
  ['súbele un poquito al sonido', 'control_volumen'],
  ['sube el brillo de la pantalla', 'brillo_pantalla'],
  ['baja el brillo', 'brillo_pantalla'],
  // tiempo
  ['¿qué hora es?', 'hora_fecha'],
  ['¿qué día es hoy?', 'hora_fecha'],
  ['¿a cuántos estamos?', 'hora_fecha'],
  ['¿qué hora es en Madrid?', 'hora_fecha'],
  ['recuérdame llamar al médico a las 5', 'recordatorio'],
  ['recuérdame en 20 minutos sacar la ropa de la lavadora', 'recordatorio'],
  ['ponme una alarma para las 6 de la mañana', 'recordatorio'],
  ['avísame mañana a las 9 que tengo reunión', 'recordatorio'],
  ['pon un temporizador de 10 minutos', 'temporizador'],
  ['cronómetro de 3 minutos para los huevos', 'temporizador'],
  ['¿qué recordatorios tengo pendientes?', 'listar_recordatorios'],
  ['cancela el recordatorio del médico', 'cancelar_recordatorio'],
  // clima y divisas
  ['¿cómo está el clima en Medellín?', 'clima'],
  ['¿va a llover hoy en Bogotá?', 'clima'],
  ['¿qué temperatura hace en Cali?', 'clima'],
  ['¿a cómo está el euro?', 'precio_divisa'],
  ['dime en cuánto está el dólar', 'precio_divisa'],
  ['¿cuál es la TRM de hoy?', 'precio_divisa'],
  ['¿cuánto son 100 dólares en pesos?', 'precio_divisa'],
  ['¿a cuánto está el dólar hoy?', 'precio_divisa'],
  ['convierte 50 euros a pesos colombianos', 'precio_divisa'],
  ['¿cuánto vale el bitcoin?', 'cripto__precio'],
  // cálculos
  ['¿cuánto es 15 por 23?', 'calcular'],
  ['calcula el 15 % de 80.000', 'calcular'],
  ['¿cuál es la raíz cuadrada de 144?', 'calcular'],
  ['divide 1.200.000 entre 3', 'calcular'],
  // sistema
  ['toma una captura de pantalla', 'captura_pantalla'],
  ['hazme un pantallazo', 'captura_pantalla'],
  ['apaga el equipo en 10 minutos', 'apagar'],
  ['apaga el computador', 'apagar'],
  ['reinicia el PC', 'reiniciar'],
  ['suspende el portátil', 'suspender'],
  ['bloquea el computador', 'bloquear_pc'],
  ['cancela el apagado', 'cancelar_apagado'],
  ['¿cuánta batería me queda?', 'info_sistema'],
  ['¿cuánta memoria RAM estoy usando?', 'info_sistema'],
  ['¿cuánto espacio libre hay en el disco?', 'info_sistema'],
  ['¿qué programas están consumiendo más memoria?', 'procesos'],
  ['activa el modo no molestar', 'modo_no_molestar'],
  ['abre la configuración del wifi', 'abrir_configuracion_windows'],
  ['abre los ajustes de bluetooth', 'abrir_configuracion_windows'],
  ['copia esto al portapapeles: hola mundo', 'portapapeles_escribir'],
  ['¿qué tengo copiado?', 'portapapeles_leer'],
  ['escribe "buenos días" en la ventana', 'escribir_texto'],
  ['presiona control c', 'enviar_teclas'],
  ['haz alt tab', 'enviar_teclas'],
  // archivos y notas
  ['abre la carpeta de descargas', 'abrir_carpeta'],
  ['abre mis documentos', 'abrir_carpeta'],
  ['busca el archivo de la factura de la luz', 'buscar_archivos'],
  ['encuentra los PDF de la universidad', 'buscar_archivos'],
  ['lee el documento informe.docx', 'leer_documento'],
  ['resume el PDF contrato.pdf', 'leer_documento'],
  ['crea una nota con la lista del mercado: arroz, huevos y leche', 'crear_nota'],
  ['anota que mañana debo pagar el arriendo', 'crear_nota|recordatorio'],
  // memoria
  ['recuerda que mi hija se llama Ana', 'recordar'],
  ['acuérdate de que no me gusta el café con azúcar', 'recordar'],
  ['olvida lo de mi dirección', 'olvidar'],
  ['¿qué sabes de mí?', 'buscar_recuerdos'],
  // correo y calendario
  ['¿tengo correos nuevos?', 'correo_no_leidos'],
  ['lee mis correos no leídos', 'correo_no_leidos'],
  ['busca el correo de la factura de Claro', 'correo_buscar'],
  ['mándale un correo a juan@empresa.com diciendo que llego tarde', 'correo_enviar'],
  ['responde ese correo diciendo que sí', 'correo_responder'],
  ['¿qué tengo en el calendario mañana?', 'calendario_eventos'],
  ['¿tengo reuniones hoy?', 'calendario_eventos'],
  ['agenda una cita con el odontólogo el viernes a las 3', 'calendario_crear'],
  ['borra la reunión de mañana del calendario', 'calendario_borrar'],
  // mensajería
  ['manda un WhatsApp a mamá diciendo que ya voy', 'enviar_whatsapp'],
  ['escríbele a Pedro por WhatsApp que llego tarde', 'enviar_whatsapp'],
  ['envíale un mensaje por Telegram a Laura', 'enviar_telegram'],
  ['abre el chat de mi hermano en WhatsApp', 'abrir_chat'],
  ['guarda el número de Carlos: 3001234567', 'guardar_contacto'],
  ['¿cuál es el número de mi jefe?', 'buscar_contacto'],
  ['dile a mi esposa por WhatsApp que compre pan', 'enviar_whatsapp'],
  // visión
  ['¿qué ves en mi pantalla?', 'ver_pantalla'],
  ['mira esto, ¿qué error me sale?', 'ver_pantalla'],
  ['léeme lo que hay en la pantalla', 'leer_pantalla'],
  ['¿qué tengo en la mano? mira por la cámara', 'ver_camara'],
  ['describe la foto vacaciones.jpg', 'describir_imagen'],
  // rutinas, noticias, plugins
  ['activa el modo trabajo', 'ejecutar_rutina'],
  ['ejecuta la rutina de buenos días', 'ejecutar_rutina'],
  ['¿qué rutinas tengo?', 'listar_rutinas'],
  ['crea una rutina que abra Spotify y Chrome', 'crear_rutina'],
  ['¿cuáles son las noticias de hoy?', 'titulares_noticias'],
  ['cuéntame un chiste', 'chistes__contar'],
  ['¿quién fue Gabriel García Márquez?', 'wikipedia-es__resumen|wikipedia-es__buscar'],
  ['busca en Wikipedia la historia de Cartagena', 'wikipedia-es__buscar|wikipedia-es__resumen'],
  // segunda tanda (frases no vistas al ajustar las reglas)
  ['ponga una canción de Carlos Vives', 'reproducir_musica'], ['quiero oír reguetón', 'reproducir_musica'], ['dale play', 'control_multimedia'],
  ['más duro el volumen', 'control_volumen'], ['¿a cómo amaneció el dólar?', 'precio_divisa'], ['¿cuánto está la divisa hoy?', 'precio_divisa'],
  ['¿cómo está el día en Pasto?', 'clima'], ['¿hará frío mañana en Tunja?', 'clima'], ['despiértame a las 6', 'recordatorio'],
  ['abre Excel', 'abrir_aplicacion'], ['abre Netflix', 'abrir_aplicacion|navegador_abrir|abrir_url'], ['pásame a la siguiente', 'control_multimedia'],
  ['hazme una nota: comprar leche', 'crear_nota'], ['¿cuánto es 2 más 2?', 'calcular'], ['¿cuánto es la mitad de 350?', 'calcular'],
  ['cierra Spotify', 'cerrar_proceso'], ['envíale a mi mamá un wasap que ya llegué', 'enviar_whatsapp'], ['¿qué noticias hay de la Selección Colombia?', 'titulares_noticias'],
  ['¿quién es el presidente de Francia?', 'wikipedia-es__resumen|wikipedia-es__buscar|buscar_web'], ['pon un timer de 5 minutos', 'temporizador'],
  ['revisa mi bandeja de entrada', 'correo_no_leidos'], ['¿qué hay en mi agenda hoy?', 'calendario_eventos'], ['apaga la pantalla en una hora', 'apagar'],
  ['captura la pantalla', 'captura_pantalla'], ['abre la configuración de sonido', 'abrir_configuracion_windows'], ['escríbele a Juan por Telegram', 'enviar_telegram']
]

describe('seleccionarHerramientas con el catálogo real', () => {
  const catalogo = catalogoReal().filter((t) => t.name !== 'ejecutar_powershell')
  const real = (frase: string, max = 8): string[] => seleccionarHerramientas(catalogo, frase, { max }).map((t) => t.name)
  const soloNombres = catalogo.map((t) => ({ ...t, description: `Herramienta ${t.name.replace(/_/g, ' ')}.` }))

  it('el catálogo tiene las herramientas que se esperan en la batería', () => {
    const nombres = new Set(catalogo.map((t) => t.name))
    for (const [, esp] of BATERIA) expect(esp.split('|').some((e) => nombres.has(e)), esp).toBe(true)
    expect(BATERIA.length).toBeGreaterThanOrEqual(80)
  })

  it.each(BATERIA)('«%s» → %s', (frase, esperada) => {
    const r = real(frase)
    expect(r.length).toBeLessThanOrEqual(8)
    expect(esperada.split('|').some((e) => r.includes(e)), `eligió [${r.join(', ')}]`).toBe(true)
  })

  it('acierta también si cambian las descripciones (solo por nombres y sinónimos)', () => {
    const fallos = BATERIA.filter(([f, esp]) => {
      const r = seleccionarHerramientas(soloNombres, f, { max: 8 }).map((t) => t.name)
      return !esp.split('|').some((e) => r.includes(e))
    })
    expect(fallos).toEqual([])
  })

  it('«¿cuánto está el dólar?» no ofrece calcular (caso real: el modelo eligió calcular)', () => {
    for (const f of ['Dime en cuánto está el dólar', '¿cuánto son 100 dólares en pesos?', '¿a cuánto está el euro hoy?', '¿cuánto vale el bitcoin?']) {
      const r = real(f)
      expect(r, f).not.toContain('calcular')
    }
    expect(real('Dime en cuánto está el dólar')).toContain('precio_divisa')
    // con cifras y operación, «cuánto» sí es un cálculo
    expect(real('¿cuánto es 1500 entre 4?')).toContain('calcular')
    expect(real('calcula cuánto son 30 dólares por 4')).toContain('calcular')
  })

  it('«¿cuánto/cuánta…?» sin cifras no es un cálculo', () => {
    for (const f of ['¿cuánta batería me queda?', '¿a cuántos estamos?', '¿cuánto falta para navidad?']) expect(real(f), f).not.toContain('calcular')
  })

  it('«apaga el equipo en 10 minutos» no ofrece un temporizador', () => {
    const r = real('apaga el equipo en 10 minutos')
    expect(r).toContain('apagar')
    expect(r).not.toContain('temporizador')
    expect(real('pon un temporizador de 10 minutos')).toContain('temporizador')
  })

  it('un saludo sigue sin herramientas con el catálogo real', () => {
    for (const f of ['hola', 'Hola Zenpas, ¿cómo estás?', 'buenas tardes', 'gracias']) expect(real(f), f).toEqual([])
  })
})

describe('listas frente a listar_contactos (QA en Windows)', () => {
  it('«mi lista de la compra» no elige listar_contactos', async () => {
    const { seleccionarHerramientas } = await import('../../../src/main/cerebro/seleccionHerramientas')
    const def = (name: string, description: string) => ({ name, description, parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada' }) as never
    const hs = [
      def('lista', 'Listas personales del usuario (lista de la compra o mercado, tareas o pendientes): añadir, tachar, ver.'),
      def('listar_contactos', 'Lista los contactos guardados.'),
      def('listar_recordatorios', 'Lista los recordatorios pendientes.'),
      ...Array.from({ length: 12 }, (_, i) => def(`otra_${i}`, 'nada que ver'))
    ]
    const nombres = (q: string) => seleccionarHerramientas(hs, q, { max: 8 }).map((t: { name: string }) => t.name)
    expect(nombres('¿qué hay en mi lista de la compra?')).toEqual(['lista'])
    expect(nombres('añade leche a la lista')).toEqual(['lista'])
    expect(nombres('lista mis contactos')).toContain('listar_contactos')
  })
})

describe('contexto y archivos (QA 0.3.8)', () => {
  const T: ToolDefinition[] = [...TODAS, ...['crear_carpeta', 'renombrar_archivo', 'eliminar_archivo', 'crear_archivo'].map((name) => ({ name, description: name, parameters: { type: 'object', properties: {} } }))] as ToolDefinition[]
  const hist = (...nombres: string[]) => [{ id: 'a', role: 'assistant' as const, content: '', createdAt: 1, toolCalls: nombres.map((name, i) => ({ id: `c${i}`, name, arguments: {} })) }]
  it('una pregunta nueva no arrastra herramientas del historial', () => {
    const r = seleccionarHerramientas(T, '¿cuál es la capital de Francia?', { max: 8, historial: hist('leer_documento') }).map((t) => t.name)
    expect(r).not.toContain('leer_documento')
    const r2 = seleccionarHerramientas(T, 'dame una idea para cenar esta noche', { max: 8, historial: hist('leer_documento') }).map((t) => t.name)
    expect(r2).not.toContain('leer_documento')
  })
  it('borrar no ofrece renombrar y renombrar no ofrece borrar', () => {
    const borrar = seleccionarHerramientas(T, 'borra nota final del escritorio', { max: 8, historial: hist('renombrar_archivo') }).map((t) => t.name)
    expect(borrar).toContain('eliminar_archivo')
    expect(borrar).not.toContain('renombrar_archivo')
    const ren = seleccionarHerramientas(T, 'renombra nota a nota final', { max: 8, historial: hist('crear_archivo') }).map((t) => t.name)
    expect(ren).toContain('renombrar_archivo')
    expect(ren).not.toContain('eliminar_archivo')
  })
})

describe('sin efectos que nadie pidió (QA 0.3.8, segunda ronda)', () => {
  const catalogo = catalogoReal()
  const real = (frase: string, historial?: Parameters<typeof seleccionarHerramientas>[2]['historial']): string[] =>
    seleccionarHerramientas(catalogo, frase, { max: 8, historial }).map((t) => t.name)
  it('crear nota.txt no ofrece crear_nota, ni el portapapeles, ni abrir la carpeta', () => {
    const r = real('crea un archivo nota.txt en una carpeta Pruebas del escritorio con el texto hola')
    expect(r).toContain('crear_archivo')
    for (const t of ['crear_nota', 'portapapeles_escribir', 'abrir_carpeta']) expect(r).not.toContain(t)
  })
  it('sí los ofrece cuando se piden', () => {
    expect(real('apunta que mañana compro pan')).toContain('crear_nota')
    expect(real('copia este texto al portapapeles: hola')).toContain('portapapeles_escribir')
    expect(real('abre la carpeta de descargas')).toContain('abrir_carpeta')
  })
  it('«repite la frase» no vuelve a poner música aunque se acabe de usar', () => {
    const hist = [{ id: 'a', role: 'assistant' as const, content: '', createdAt: 1, toolCalls: [{ id: 'c', name: 'reproducir_musica', arguments: {} }] }]
    expect(real('repite la frase otra vez', hist)).not.toContain('reproducir_musica')
  })
  it('un dato general no usa calcular_fecha; una fecha concreta sí', () => {
    expect(real('¿cuántos días tiene un año bisiesto?')).not.toContain('calcular_fecha')
    expect(real('cuánto falta para navidad')).toContain('calcular_fecha')
  })
})

describe('plugins incluidos (0.3.9)', () => {
  it('elige traductor, festivos y países por sus palabras', () => {
    const t = (name: string, description = 'x') => ({ name, description, parameters: { type: 'object', properties: {} }, risk: 'seguro' as const, source: 'plugin' as const })
    const todas = [
      t('traductor__traducir', 'Traduce un texto entre idiomas'),
      t('festivos_colombia__proximos', 'Próximos días festivos'),
      t('paises__info', 'Datos de un país'),
      t('sismos__recientes', 'Sismos recientes'),
      t('calidad-aire__actual', 'Calidad del aire'),
      t('hora-mundial__hora_en', 'Hora en otra ciudad'),
      t('frases__frase', 'Frase célebre'),
      ...Array.from({ length: 40 }, (_, i) => t(`relleno_${i}`))
    ]
    const nombres = (q: string) => seleccionarHerramientas(todas as never, q, { max: 8 }).map((x) => x.name)
    expect(nombres('¿cómo se dice buenos días en inglés?')).toContain('traductor__traducir')
    expect(nombres('¿cuándo es el próximo puente?')).toContain('festivos_colombia__proximos')
    expect(nombres('¿cuál es la capital de Japón?')).toContain('paises__info')
    expect(nombres('¿tembló hoy?')).toContain('sismos__recientes')
    expect(nombres('¿cómo está el aire en Medellín?')).toContain('calidad-aire__actual')
    expect(nombres('¿qué hora es en Japón?')).toContain('hora-mundial__hora_en')
    expect(nombres('dame una frase motivadora')).toContain('frases__frase')
  })
})
