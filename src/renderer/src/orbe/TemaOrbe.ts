/**
 * Contexto con los colores por estado del tema. Lo provee App (a partir de los ajustes) y lo lee
 * cada <Orbe>, así todas las vistas respetan los colores elegidos sin pasarlos a mano.
 * Las props explícitas de <Orbe> tienen prioridad (vista previa de Apariencia, widget).
 */
import { createContext } from 'react'
import type { OrbState } from '@shared/types'

export interface TemaOrbe {
  stateColors?: Partial<Record<OrbState, string>>
  monochrome?: boolean
}

export const TemaOrbeContexto = createContext<TemaOrbe | null>(null)
