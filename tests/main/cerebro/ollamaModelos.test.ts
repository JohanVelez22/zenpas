import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { guessModelsDir, type FsLike } from '../../../src/main/cerebro/ollama'

function fsFalso(carpetas: string[]): FsLike {
  const set = new Set(carpetas.map((c) => join(c)))
  return {
    existsSync: (p) => set.has(join(p)),
    readdirSync: (p) => {
      const base = join(p)
      const hijos = new Set<string>()
      for (const c of set) if (c.startsWith(base + '/') || c.startsWith(base + '\\')) hijos.add(c.slice(base.length + 1).split(/[\\/]/)[0]!)
      if (!hijos.size) throw new Error('ENOENT')
      return [...hijos].map((name) => ({ name, isDirectory: () => true, isFile: () => false }))
    },
    statSync: () => ({ isFile: () => false, isDirectory: () => true })
  }
}

describe('guessModelsDir', () => {
  it('encuentra los modelos de WolfCore Dev (data/ollama/actual/models) desde bin/ollama/<versión>', () => {
    const raiz = '/u/AppData/Local/WolfCoreDev'
    const fs = fsFalso([`${raiz}/data/ollama/actual/models/manifests`, `${raiz}/bin/ollama/0.40.18`])
    expect(guessModelsDir(`${raiz}/bin/ollama/0.40.18/ollama.exe`, fs)).toBe(join(`${raiz}/data/ollama/actual/models`))
  })
  it('sigue encontrando la carpeta models junto al ejecutable', () => {
    const fs = fsFalso(['/app/ollama/models/manifests'])
    expect(guessModelsDir('/app/ollama/ollama.exe', fs)).toBe(join('/app/ollama/models'))
  })
  it('null si no hay modelos', () => {
    expect(guessModelsDir('/x/y/ollama.exe', fsFalso([]))).toBeNull()
  })
})
