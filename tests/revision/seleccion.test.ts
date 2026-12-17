/** Revisión 0.3.6: regresiones de la selección de herramientas (motor local, máx. 8). */
import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({}))
import { seleccionarHerramientas } from '../../src/main/cerebro/seleccionHerramientas'
import { catalogoReal } from '../main/herramientas/catalogoReal'

const sel = (t: string) => seleccionarHerramientas(catalogoReal(), t, { max: 8 }).map((x) => x.name)

describe('revisión: selección de herramientas', () => {
  it('«pesos», «libras», «cambio» borran calcular aunque sea una operación (antes se elegía)', () => {
    expect(sel('Cuánto es el 19% de 250000 pesos')).toContain('calcular')
    expect(sel('cuánto es 30000 pesos más 15000 pesos')).toContain('calcular')
    expect(sel('Cuánto pesan 5 libras en kilos')).toContain('calcular')
    expect(sel('Cuánto me devuelven de cambio si pago 20000 y cuesta 13500')).toContain('calcular')
  })
  it('«apague» (subjuntivo) dentro de un recordatorio borra temporizador', () => {
    expect(sel('avísame en 10 minutos que apague el horno')).toContain('temporizador')
  })
  it('sin hora en el prompt, «cuántos minutos faltan para las 5» no recibe hora_fecha', () => {
    expect(sel('Cuántos minutos faltan para las 5')).toContain('hora_fecha')
  })
})
