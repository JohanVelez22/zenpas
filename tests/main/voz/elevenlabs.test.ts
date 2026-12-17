import { describe, expect, it, vi } from 'vitest'
import { anadirDeBiblioteca, buscarBiblioteca, muestra, vocesCuenta } from '../../../src/main/voz/elevenlabs'

const json = (c: unknown, status = 200) => new Response(JSON.stringify(c), { status, headers: { 'Content-Type': 'application/json' } })

describe('catálogo de ElevenLabs', () => {
  it('lista las voces de la cuenta con sus etiquetas', async () => {
    const f = vi.fn(async () => json({ voices: [{ voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', category: 'premade', labels: { gender: 'male', accent: 'british' }, preview_url: 'https://storage.googleapis.com/a.mp3' }] }))
    const v = await vocesCuenta('k', f as unknown as typeof fetch)
    expect(v).toEqual([expect.objectContaining({ id: 'JBFqnCBsd6RMkjVDRZzb', nombre: 'George', genero: 'male', acento: 'british', propia: true, predeterminada: true })])
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ 'xi-api-key': 'k' })
  })
  it('busca en la biblioteca por idioma y texto, con la muestra del idioma', async () => {
    const f = vi.fn(async () =>
      json({ voices: [{ voice_id: 'aBcDeFgHiJkLmNoPqRsT', public_owner_id: 'owner1234567890', name: 'Andrés', preview_url: 'https://storage.googleapis.com/en.mp3', verified_languages: [{ language: 'es', accent: 'colombian', preview_url: 'https://storage.googleapis.com/es.mp3' }] }] })
    )
    const v = await buscarBiblioteca('k', { idioma: 'es-CO', busqueda: 'narrador' }, f as unknown as typeof fetch)
    const url = (f.mock.calls[0] as unknown as [string])[0]
    expect(url).toContain('/v1/shared-voices?')
    expect(url).toContain('language=es')
    expect(url).toContain('search=narrador')
    expect(v[0]).toMatchObject({ propia: false, propietario: 'owner1234567890', acento: 'colombian', muestra: 'https://storage.googleapis.com/es.mp3' })
  })
  it('al añadir una voz que ya está en la cuenta no la duplica', async () => {
    const f = vi.fn(async () => json({ voices: [{ voice_id: 'aBcDeFgHiJkLmNoPqRsT', name: 'Andrés' }] }))
    expect(await anadirDeBiblioteca('k', 'owner1234567890', 'aBcDeFgHiJkLmNoPqRsT', 'Andrés', f as unknown as typeof fetch)).toBe('aBcDeFgHiJkLmNoPqRsT')
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('explica el límite del plan al añadir', async () => {
    let n = 0
    const f = vi.fn(async () => (n++ === 0 ? json({ voices: [] }) : json({ detail: { status: 'voice_limit_reached', message: 'You have reached your voice limit' } }, 400)))
    await expect(anadirDeBiblioteca('k', 'owner1234567890', 'aBcDeFgHiJkLmNoPqRsT', 'Andrés', f as unknown as typeof fetch)).rejects.toThrow(/plan de ElevenLabs/)
  })
  it('solo descarga muestras de hosts de ElevenLabs', async () => {
    await expect(muestra('https://evil.example.com/a.mp3', vi.fn() as unknown as typeof fetch)).rejects.toThrow(/no válida/)
  })
})

describe('clave sin permiso voices_read (caso real de Johan)', () => {
  const sinPermiso = (): Response =>
    new Response(JSON.stringify({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission voices_read' } }), { status: 401 })
  it('las predeterminadas salen de la lista pública, con muestra en español', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/v2/voices')) return sinPermiso()
      expect((init?.headers as Record<string, string>)['xi-api-key']).toBeUndefined()
      return new Response(
        JSON.stringify({
          voices: [
            {
              voice_id: 'CwhRBWXzGAHq8TQ4Fs17',
              name: 'Roger',
              category: 'premade',
              preview_url: 'https://storage.googleapis.com/x/en.mp3',
              verified_languages: [{ language: 'es', preview_url: 'https://storage.googleapis.com/x/es.mp3' }]
            },
            { voice_id: 'abcdefghijklmnop', name: 'Clonada', category: 'cloned' }
          ]
        })
      )
    })
    const v = await vocesCuenta('k', f as unknown as typeof fetch)
    expect(v).toHaveLength(1)
    expect(v[0]).toMatchObject({ nombre: 'Roger', muestra: 'https://storage.googleapis.com/x/es.mp3', predeterminada: true })
  })
  it('buscar en la biblioteca explica qué falta', async () => {
    const f = vi.fn(async () => sinPermiso())
    await expect(buscarBiblioteca('k', { busqueda: 'narrador' }, f as unknown as typeof fetch)).rejects.toThrow(/Voices: Read.*cuenta gratuita/s)
  })
})
