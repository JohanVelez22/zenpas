/** Reúne todas las herramientas integradas. */
import type { DependenciasIntegradas, Herramienta } from '../tipos'
import { herramientasArchivos } from './archivos'
import { herramientasEscritura } from './escritura'
import { herramientasInfo } from './info'
import { herramientasMultimedia } from './multimedia'
import { herramientasPersonales } from './personal'
import { herramientasSistema } from './sistema'
import { crearPlanificador, herramientasTiempo } from './tiempo'
import { herramientasUtiles } from './utiles'
import { herramientasWindows } from './windows'

export interface Integradas {
  herramientas: Herramienta[]
  iniciar(): void
  detener(): void
}

export function crearIntegradas(deps: DependenciasIntegradas): Integradas {
  const planificador = crearPlanificador(deps.settings.dataDir, deps.entorno)
  const windows = herramientasWindows(deps)
  return {
    herramientas: [
      ...herramientasSistema(deps),
      ...herramientasMultimedia(deps),
      ...herramientasInfo(deps),
      ...herramientasTiempo(deps, planificador),
      ...herramientasPersonales(deps),
      ...herramientasArchivos(deps),
      ...herramientasEscritura(deps),
      ...herramientasUtiles(deps),
      ...windows.herramientas
    ],
    iniciar: () => planificador.iniciar(),
    detener() {
      planificador.detener()
      windows.detener()
    }
  }
}
