import { describe, expect, it } from 'vitest'
import { alinearClaves, validarArgumentos } from '../../../src/main/herramientas/validacion'

const esquema = {
  properties: {
    nombre: { type: 'string', minLength: 1, maxLength: 10 },
    cantidad: { type: 'integer', minimum: 0, maximum: 100 },
    activo: { type: 'boolean' },
    modo: { type: 'string', enum: ['rápido', 'lento'], default: 'lento' },
    etiquetas: { type: 'array', items: { type: 'string' }, maxItems: 3 }
  },
  required: ['nombre']
}

describe('validarArgumentos', () => {
  it('acepta argumentos correctos y aplica valores por defecto', () => {
    const r = validarArgumentos(esquema, { nombre: 'Ana', cantidad: 5 })
    expect(r.ok).toBe(true)
    expect(r.valor).toEqual({ nombre: 'Ana', cantidad: 5, modo: 'lento' })
  })

  it('exige los obligatorios', () => {
    const r = validarArgumentos(esquema, {})
    expect(r.ok).toBe(false)
    expect(r.errores.join()).toContain('nombre: es obligatorio')
  })

  it('convierte tipos inequívocos que envían los modelos pequeños', () => {
    const r = validarArgumentos(esquema, { nombre: 'x', cantidad: '42', activo: 'true' })
    expect(r.ok).toBe(true)
    expect(r.valor['cantidad']).toBe(42)
    expect(r.valor['activo']).toBe(true)
  })

  it('rechaza tipos, rangos, longitudes y enums incorrectos', () => {
    expect(validarArgumentos(esquema, { nombre: 'x', cantidad: 'muchos' }).ok).toBe(false)
    expect(validarArgumentos(esquema, { nombre: 'x', cantidad: 101 }).ok).toBe(false)
    expect(validarArgumentos(esquema, { nombre: 'x', cantidad: 1.5 }).ok).toBe(false)
    expect(validarArgumentos(esquema, { nombre: 'demasiado largo' }).ok).toBe(false)
    expect(validarArgumentos(esquema, { nombre: 'x', modo: 'medio' }).ok).toBe(false)
    expect(validarArgumentos(esquema, { nombre: 'x', etiquetas: ['a', 'b', 'c', 'd'] }).ok).toBe(false)
    expect(validarArgumentos(esquema, { nombre: 'x', etiquetas: [1] }).valor['etiquetas']).toEqual(['1'])
  })

  it('tolera mayúsculas y acentos distintos en enums', () => {
    const r = validarArgumentos(esquema, { nombre: 'x', modo: 'RAPIDO' })
    expect(r.ok).toBe(true)
    expect(r.valor['modo']).toBe('rápido')
  })

  it('descarta propiedades desconocidas y acepta JSON en texto', () => {
    const r = validarArgumentos(esquema, '{"nombre":"Luis","inyectado":"rm -rf"}')
    expect(r.ok).toBe(true)
    expect(r.valor).not.toHaveProperty('inyectado')
  })

  it('rechaza argumentos que no son objeto o JSON inválido', () => {
    expect(validarArgumentos(esquema, '{malo').ok).toBe(false)
    expect(validarArgumentos(esquema, [1, 2]).ok).toBe(false)
  })

  it('ignora palabras clave que no entiende (esquemas MCP complejos)', () => {
    const r = validarArgumentos({ properties: { q: { anyOf: [{ type: 'string' }, { type: 'number' }] } } }, { q: 3 })
    expect(r.ok).toBe(true)
    expect(r.valor['q']).toBe(3)
  })
})

describe('alinearClaves', () => {
  const esquema = { type: 'object', properties: { aplicacion: { type: 'string' }, texto: { type: 'string' }, guardar_como: { type: 'string' } } }
  it('acepta claves con tilde, mayúsculas o espacios', () => {
    expect(alinearClaves(esquema, { 'aplicación': 'word', Texto: 'hola', 'guardar como': 'ideas' })).toEqual({
      aplicacion: 'word',
      texto: 'hola',
      guardar_como: 'ideas'
    })
  })
  it('no toca claves correctas ni pisa una que ya viene', () => {
    const a = { aplicacion: 'word', texto: 'x' }
    expect(alinearClaves(esquema, a)).toBe(a)
    expect(alinearClaves(esquema, { aplicacion: 'word', 'aplicación': 'bloc' })).toEqual({ aplicacion: 'word', 'aplicación': 'bloc' })
  })
})
