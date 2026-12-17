/** Tipos públicos del Navegador de Zenpas (sin dependencias de Electron para poder probarlos). */
import type { BrowserStatus } from '@shared/types'

/** Buscador usado cuando el usuario pide algo que no es una URL. */
export type Buscador = 'google' | 'bing'

/**
 * Elemento sobre el que actuar:
 *  - número (o texto con solo dígitos): índice que devolvió leer() (atributo data-zenpas-id)
 *  - texto: texto visible / etiqueta del elemento (si no aparece, se prueba como selector CSS)
 *  - { selector }: selector CSS explícito
 */
export type Objetivo = number | string | { indice: number } | { texto: string } | { selector: string }

/** Forma normalizada de un objetivo, la que viaja (vía JSON) al script de la página. */
export type ObjetivoNormalizado = { indice: number } | { texto: string } | { selector: string }

export type Direccion = 'arriba' | 'abajo' | 'inicio' | 'fin'

export interface ElementoInteractivo {
  /** índice estable dentro de la página (data-zenpas-id) */
  id: number
  /** enlace, botón, campo text, casilla, lista… */
  tipo: string
  etiqueta: string
  /** valor actual de campos no sensibles */
  valor?: string
  /** destino de los enlaces */
  href?: string
  /** campo de contraseña o de tarjeta: Zenpas no escribe en él */
  sensible?: boolean
  deshabilitado?: boolean
  marcado?: boolean
  /** visible en la zona actual de la ventana sin desplazarse */
  enVista: boolean
}

export interface ResultadoLectura {
  titulo: string
  url: string
  texto: string
  truncado: boolean
  elementos: ElementoInteractivo[]
  /** elementos interactivos visibles en total (puede ser mayor que elementos.length) */
  totalElementos: number
  desplazamiento: { y: number; alto: number; vista: number }
}

export interface Descarga {
  nombre: string
  ruta: string
  estado: 'en curso' | 'completada' | 'cancelada' | 'interrumpida'
}

export interface OpcionesNavegador {
  /** carpeta de datos de Zenpas (se guarda ahí la última captura) */
  dataDir: string
  /** ruta del icono de la ventana */
  icono?: string
  /** visión: describe una captura PNG respondiendo a la pregunta */
  describirImagen?: (png: Buffer, pregunta: string) => Promise<string>
  /** buscador por defecto (google) */
  buscador?: Buscador
}

export interface Navegador {
  status(): BrowserStatus
  /** muestra la ventana (la crea en blanco si no existe) */
  show(): void
  /** cierra y destruye la ventana; se recrea bajo demanda */
  close(): void
  /** abre una URL http/https o busca el texto en el buscador */
  abrir(destino: string): Promise<{ url: string; titulo: string; busqueda: boolean; aviso?: string }>
  leer(): Promise<ResultadoLectura>
  clic(objetivo: Objetivo): Promise<string>
  escribir(objetivo: Objetivo, texto: string, enviar?: boolean): Promise<string>
  teclas(tecla: string): Promise<string>
  desplazar(direccion: Direccion): Promise<string>
  atras(): Promise<string>
  adelante(): Promise<string>
  /** PNG de la zona visible de la página */
  captura(): Promise<Buffer>
  /** captura + descripción con el modelo de visión (si está configurado) */
  ver(pregunta: string): Promise<string>
  /** espera a que termine la carga; true si terminó antes del límite */
  esperarCarga(timeoutMs?: number): Promise<boolean>
  descargas(): Descarga[]
  /** se llama cada vez que cambia el estado (URL, título, abierto/cerrado) */
  alCambiar(cb: (s: BrowserStatus) => void): () => void
  /** libera la ventana y los oyentes (al salir de la app) */
  dispose(): void
}

/** Error con mensaje en español pensado para devolverse tal cual al modelo. */
export class ErrorNavegador extends Error {
  constructor(
    message: string,
    readonly codigo: 'cerrado' | 'url' | 'carga' | 'objetivo' | 'campo_sensible' | 'script' | 'tiempo' | 'vision' | 'tecla' = 'script'
  ) {
    super(message)
    this.name = 'ErrorNavegador'
  }
}
