/**
 * «Trabajar en segundo plano»: cuando Zenpas crea, edita, borra o abre algo, la ventana principal se
 * recoge en el orbe flotante para que se vea lo que hace (el explorador, el archivo, la app) y el orbe
 * cuenta la acción. Funciones puras para poder probarlas.
 */
import type { Settings } from '@shared/types'

/** herramientas cuyo efecto se ve fuera de Zenpas */
export const ACCIONES_VISIBLES: ReadonlySet<string> = new Set([
  'crear_archivo',
  'crear_carpeta',
  'editar_archivo',
  'eliminar_archivo',
  'renombrar_archivo',
  'mover_archivo',
  'abrir_aplicacion',
  'abrir_carpeta',
  'abrir_url',
  'abrir_chat',
  'escribir_texto',
  'escribir_en_aplicacion',
  'guardar_en_aplicacion',
  'enviar_teclas',
  'crear_nota',
  'navegador_abrir',
  // para mirar la pantalla Zenpas se aparta: si no, se vería a sí mismo en la captura
  'ver_pantalla',
  'leer_pantalla',
  'captura_pantalla'
])

/** ¿Hay que recogerse en el orbe al empezar esta herramienta? */
export function recogerAlEmpezar(herramienta: string, s: Pick<Settings, 'widget'>, ventanaVisible: boolean): boolean {
  return ventanaVisible && s.widget.alTrabajar !== false && ACCIONES_VISIBLES.has(herramienta)
}
