/**
 * Rutinas que trae Zenpas de serie. Se pueden editar y desactivar, pero no borrar.
 * Los ids son fijos para poder reconocerlas y añadir las que falten en versiones nuevas.
 */
import type { Routine } from '@shared/types'

export const ID_BUENOS_DIAS = 'rutina-buenos-dias'
export const ID_MODO_TRABAJO = 'rutina-modo-trabajo'
export const ID_BUENAS_NOCHES = 'rutina-buenas-noches'
export const ID_MODO_CINE = 'rutina-modo-cine'

export function rutinasIntegradas(): Routine[] {
  return [
    {
      id: ID_BUENOS_DIAS,
      name: 'Buenos días',
      description: 'Hora y fecha, el tiempo, tus recordatorios de hoy y los titulares de Colombia. Puedes programarla a las 7:00 de lunes a viernes.',
      phrases: ['buenos días', 'buen día', 'empieza mi día', 'resumen de la mañana'],
      steps: [
        { kind: 'herramienta', tool: 'hora_fecha', args: {} },
        { kind: 'herramienta', tool: 'clima', args: { ciudad: 'Bogotá, Colombia' } },
        { kind: 'herramienta', tool: 'listar_recordatorios', args: {} },
        { kind: 'herramienta', tool: 'titulares_noticias', args: { cantidad: 5 } },
        {
          kind: 'pedir',
          prompt:
            'Empieza con «Buenos días» y mi nombre si lo conoces. De los recordatorios menciona solo los de hoy (si no hay, dilo en una frase). Resume el tiempo en una frase y lee los titulares en una línea cada uno, sin enlaces.'
        }
      ],
      enabled: true,
      builtin: true
    },
    {
      id: ID_MODO_TRABAJO,
      name: 'Modo trabajo',
      description: 'Abre VS Code, pone música de concentración en YouTube (en tu navegador) y activa no molestar.',
      phrases: ['modo trabajo', 'a trabajar', 'hora de trabajar', 'modo concentración'],
      steps: [
        // sin «abrir navegador»: YouTube ya lo abre, y antes salía primero una ventana de Google y luego otra de YouTube
        { kind: 'herramienta', tool: 'abrir_aplicacion', args: { nombre: 'vscode' } },
        { kind: 'herramienta', tool: 'reproducir_musica', args: { consulta: 'música lofi para concentrarse', servicio: 'youtube' } },
        { kind: 'herramienta', tool: 'modo_no_molestar', args: { activar: true } },
        { kind: 'decir', text: 'Modo trabajo activado. Yo me encargo de las distracciones.' }
      ],
      enabled: true,
      builtin: true
    },
    {
      id: ID_BUENAS_NOCHES,
      name: 'Buenas noches',
      description: 'Resume los recordatorios de mañana, baja el volumen y te sugiere programar el apagado.',
      phrases: ['buenas noches', 'me voy a dormir', 'hora de dormir'],
      steps: [
        { kind: 'herramienta', tool: 'listar_recordatorios', args: {} },
        { kind: 'herramienta', tool: 'control_volumen', args: { accion: 'establecer', cantidad: 20 } },
        {
          kind: 'pedir',
          prompt:
            'Resume solo los recordatorios de mañana (si no hay, dilo). Despídete deseando buenas noches y SUGIERE, sin hacerlo ni llamar a ninguna herramienta, que puedes programar el apagado del equipo en 30 minutos si el usuario lo pide.'
        }
      ],
      enabled: true,
      builtin: true
    },
    {
      id: ID_MODO_CINE,
      name: 'Modo cine',
      description: 'Baja el brillo, deja el volumen al 60 % y pausa las notificaciones.',
      phrases: ['modo cine', 'modo película', 'vamos a ver una película'],
      steps: [
        { kind: 'herramienta', tool: 'brillo_pantalla', args: { accion: 'establecer', cantidad: 30 } },
        { kind: 'herramienta', tool: 'control_volumen', args: { accion: 'establecer', cantidad: 60 } },
        { kind: 'herramienta', tool: 'modo_no_molestar', args: { activar: true } },
        { kind: 'decir', text: 'Modo cine listo. Que disfrutes la película.' }
      ],
      enabled: true,
      builtin: true
    }
  ]
}

export const IDS_INTEGRADAS = new Set(rutinasIntegradas().map((r) => r.id))

/**
 * Arregla copias guardadas de rutinas integradas de versiones anteriores. «Modo trabajo» abría el
 * navegador (Google) y luego YouTube en otra ventana: se quita ese paso si sigue igual que antes.
 * Devuelve la rutina corregida o la misma si no había nada que cambiar.
 */
export function migrarRutinaIntegrada(r: Routine): Routine {
  if (r.id !== ID_MODO_TRABAJO) return r
  const abreNavegador = (p: Routine['steps'][number]): boolean =>
    p.kind === 'herramienta' && p.tool === 'abrir_aplicacion' && /^(navegador|browser|chrome|brave|edge)$/i.test(String((p.args as Record<string, unknown> | undefined)?.['nombre'] ?? ''))
  const ponYoutube = r.steps.some((p) => p.kind === 'herramienta' && p.tool === 'reproducir_musica' && (p.args as Record<string, unknown> | undefined)?.['servicio'] === 'youtube')
  if (!ponYoutube || !r.steps.some(abreNavegador)) return r
  return { ...r, steps: r.steps.filter((p) => !abreNavegador(p)), description: r.description.replace('Abre el navegador y VS Code, pone música de concentración en YouTube', 'Abre VS Code, pone música de concentración en YouTube (en tu navegador)') }
}
