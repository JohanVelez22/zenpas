/**
 * Catálogo REAL de herramientas de Zenpas (nombres, descripciones y esquemas tal como los ve el modelo),
 * construido con los mismos módulos y en el mismo orden que src/main/index.ts, con dependencias falsas.
 * Sirve para probar la selección de herramientas con las descripciones de verdad y no con textos inventados.
 * Quien lo importe debe simular 'electron' (vi.mock('electron', () => ({}))).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ToolDefinition } from '@shared/types'
import { crearIntegradas } from '../../../src/main/herramientas/integradas'
import { validarManifiesto, ARCHIVO_MANIFIESTO } from '../../../src/main/herramientas/plugins'
import type { Herramienta } from '../../../src/main/herramientas/tipos'
import { crearHerramientasCuentas } from '../../../src/main/cuentas/herramientas'
import { crearHerramientasVision } from '../../../src/main/vision/herramientas'
import { crearHerramientasMensajeria } from '../../../src/main/mensajeria/herramientas'
import { crearHerramientasMusica } from '../../../src/main/musica/herramientas'
import { crearHerramientasNavegador } from '../../../src/main/navegador/herramientas'
import { crearHerramientasRutinas } from '../../../src/main/rutinas/herramientas'
import { ajustesFalsos, carpetaTemporal, entornoFalso, memoriaFalsa } from './ayudas'

const EJEMPLOS = resolve(__dirname, '../../../resources/plugins')

export function catalogoReal(): ToolDefinition[] {
  const dir = carpetaTemporal('zenpas-catalogo-')
  const entorno = entornoFalso(dir)
  const settings = ajustesFalsos(dir)
  const falso = {} as never
  const integradas = crearIntegradas({ entorno, settings, memory: memoriaFalsa() as never })
  const extra: Herramienta[] = [
    ...crearHerramientasCuentas(falso),
    ...crearHerramientasVision({ vision: falso, entorno, settings }),
    ...crearHerramientasMensajeria({ entorno, settings, contactos: falso }),
    ...crearHerramientasMusica({ entorno, settings, reproductor: falso }),
    ...crearHerramientasNavegador(falso),
    ...crearHerramientasRutinas(() => null)
  ]
  const plugins: Herramienta[] = []
  for (const d of readdirSync(EJEMPLOS, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    const carpeta = join(EJEMPLOS, d.name)
    const r = validarManifiesto(JSON.parse(readFileSync(join(carpeta, ARCHIVO_MANIFIESTO), 'utf8')), carpeta)
    if (!r.ok) throw new Error(r.error)
    for (const h of r.manifiesto.herramientas)
      plugins.push({
        name: `${r.manifiesto.id}__${h.name}`,
        description: `${h.description} (plugin «${r.manifiesto.nombre}»)`,
        parameters: h.parameters,
        risk: h.risk,
        source: `plugin:${r.manifiesto.id}`,
        run: async () => ({ ok: true, content: '' })
      })
  }
  const vistos = new Set<string>()
  return [...integradas.herramientas, ...extra, ...plugins]
    .filter((h) => (vistos.has(h.name) ? false : (vistos.add(h.name), true)))
    .map((h) => ({ name: h.name, description: h.description, parameters: h.parameters, risk: h.risk, source: h.source, enabled: true }))
}
