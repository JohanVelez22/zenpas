/**
 * Integración REAL con Electron (opcional: necesita pantalla o xvfb-run). Se activa con
 *   ZENPAS_E2E_NAVEGADOR=1 npx vitest run tests/main/navegador
 * o directamente: node tests/main/navegador/e2e/ejecutar.mjs
 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe.skipIf(process.env['ZENPAS_E2E_NAVEGADOR'] !== '1')('Navegador de Zenpas con Electron real', () => {
  it('abre, lee, hace clic, escribe y respeta la seguridad en páginas locales', () => {
    const r = spawnSync(process.execPath, [join(__dirname, 'e2e', 'ejecutar.mjs')], { encoding: 'utf8', timeout: 240_000 })
    expect(r.stdout + r.stderr).toMatch(/(\d+)\/\1 pruebas de integración correctas/)
    expect(r.status).toBe(0)
  }, 250_000)
})
