import { describe, expect, it } from 'vitest'
import { interpretarSalidaOcr, ocrImagen, scriptOcr } from '../../../src/main/vision/ocr'
import type { Ejecutor } from '../../../src/main/herramientas/powershell'

const decodificar = (args: string[]): string => Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le')

describe('OCR de Windows', () => {
  it('fuera de Windows devuelve un error claro', async () => {
    const ejecutor: Ejecutor = async () => ({ stdout: '', stderr: '', code: 0 })
    await expect(ocrImagen('C:\\a.png', { ejecutor, plataforma: 'linux' })).rejects.toThrow(/solo está disponible en Windows/)
  })

  it('la ruta maliciosa entra solo como literal escapado', async () => {
    const maliciosa = "C:\\x'; Remove-Item -Recurse C:\\ ; $(calc) ’ ‘.png"
    let script = ''
    const ejecutor: Ejecutor = async (archivo, args) => {
      expect(archivo).toBe('powershell.exe')
      script = decodificar(args)
      return { stdout: '{"idioma":"es-ES","lineas":["Hola","Mundo"]}', stderr: '', code: 0 }
    }
    const r = await ocrImagen(maliciosa, { ejecutor, plataforma: 'win32' })
    expect(r).toEqual({ idioma: 'es-ES', lineas: ['Hola', 'Mundo'] })
    expect(script).toContain("$ruta = 'C:\\x''; Remove-Item -Recurse C:\\ ; $(calc) ’’ ‘‘.png'")
    // fuera de la asignación de $ruta, el texto malicioso no aparece en el script
    const sinLiteral = script.replace(/\$ruta = '(?:[^'’‘‚‛]|['’‘‚‛]{2})*'/, '')
    expect(sinLiteral).not.toContain('Remove-Item')
    expect(sinLiteral).not.toContain('calc')
  })

  it('el script usa AsTask sobre IAsyncOperation y prefiere español/inglés', () => {
    const s = scriptOcr('C:\\a.png', 'en')
    expect(s).toContain("ParameterType.Name -eq 'IAsyncOperation`1'")
    expect(s).toContain('MakeGenericMethod')
    expect(s).toContain("$preferido = 'en'")
    expect(s).toContain("@($preferido, 'es', 'en')")
    expect(s).toContain('TryCreateFromUserProfileLanguages')
    // un idioma no válido se sustituye por es
    expect(scriptOcr('a', "es'; rm")).toContain("$preferido = 'es'")
  })

  it('interpreta la salida (array de 1 convertido en cadena, ruido previo)', () => {
    expect(interpretarSalidaOcr('aviso\n{"idioma":"en-US","lineas":"Solo una"}')).toEqual({ idioma: 'en-US', lineas: ['Solo una'] })
    expect(interpretarSalidaOcr('{"idioma":"es","lineas":[]}').lineas).toEqual([])
    expect(() => interpretarSalidaOcr('')).toThrow()
  })

  it('propaga el error de PowerShell', async () => {
    const ejecutor: Ejecutor = async () => ({ stdout: '', stderr: 'Windows no tiene ningún idioma de OCR instalado.', code: 1 })
    await expect(ocrImagen('C:\\a.png', { ejecutor, plataforma: 'win32' })).rejects.toThrow(/idioma de OCR/)
  })
})
