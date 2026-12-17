import { describe, expect, it } from 'vitest'
import { enteroALetras, naturalizarParaVoz as n } from '../../src/renderer/src/voz/vozNatural'

describe('voz natural', () => {
  it('números a palabras', () => {
    expect(enteroALetras(0)).toBe('cero')
    expect(enteroALetras(21)).toBe('veintiuno')
    expect(enteroALetras(100)).toBe('cien')
    expect(enteroALetras(101)).toBe('ciento uno')
    expect(enteroALetras(1000)).toBe('mil')
    expect(enteroALetras(21000)).toBe('veintiún mil')
    expect(enteroALetras(3490)).toBe('tres mil cuatrocientos noventa')
    expect(enteroALetras(2026)).toBe('dos mil veintiséis')
    expect(enteroALetras(1_000_000)).toBe('un millón')
    expect(enteroALetras(2_500_000)).toBe('dos millones quinientos mil')
  })

  it('horas como las diría una persona (caso real: «Es miércoles…, 05:56.»)', () => {
    expect(n('Es miércoles, 9 de diciembre de 2026, 05:56.')).toBe('Es miércoles, nueve de diciembre de dos mil veintiséis, las cinco y cincuenta y seis de la mañana.')
    expect(n('Son las 17:00.')).toBe('Son las cinco de la tarde.')
    expect(n('son las 13:30')).toBe('es la una y media de la tarde')
    expect(n('La reunión es a las 9:15 a. m.')).toBe('La reunión es a las nueve y cuarto de la mañana')
    expect(n('Son las 00:00')).toBe('Son las doce de la medianoche')
    expect(n('a las 8:05 pm')).toBe('a las ocho y cinco de la noche')
  })

  it('clima sin símbolos', () => {
    expect(n('En Bogotá hay 14 °C, viento de 12 km/h y 80% de humedad. ☁️')).toBe(
      'En Bogotá hay catorce grados, viento de doce kilómetros por hora y ochenta por ciento de humedad.'
    )
    expect(n('Mínima de -2°C')).toBe('Mínima de menos dos grados')
    expect(n('Máxima 1 °C')).toBe('Máxima un grado')
  })

  it('divisas (caso real de precio_divisa)', () => {
    expect(n('1 USD = 3.490,52 COP')).toBe('un dólar es igual a tres mil cuatrocientos noventa pesos colombianos con cincuenta y dos centavos')
    expect(n('El dólar está a 3.509,31 COP según la TRM.')).toBe(
      'El dólar está a tres mil quinientos nueve pesos colombianos con treinta y un centavos según la tasa representativa del mercado.'
    )
    expect(n('Cuesta $25.000')).toBe('Cuesta veinticinco mil pesos')
  })

  it('cálculos y porcentajes', () => {
    expect(n('80000 * 0.15 = 12.000')).toBe('ochenta mil por cero coma quince es igual a doce mil')
    expect(n('El 15% de 80.000 es 12.000.')).toBe('El quince por ciento de ochenta mil es doce mil.')
  })

  it('quita emojis y símbolos, deja el texto normal igual', () => {
    expect(n('¡Hola, Pascal! ¿En qué puedo ayudarte hoy? 😊🚀')).toBe('¡Hola, Pascal! ¿En qué puedo ayudarte hoy?')
    expect(n('Abrí la Calculadora.')).toBe('Abrí la Calculadora.')
    expect(n('Fecha 2026-12-01')).toBe('Fecha primero de diciembre de dos mil veintiséis')
  })
})

describe('voz natural: franja ya escrita', () => {
  it('no repite «de la mañana»', () => {
    expect(n('Son las 5:56 de la mañana.')).toBe('Son las cinco y cincuenta y seis de la mañana.')
    expect(n('Son las 7:10 de la noche')).toBe('Son las siete y diez de la noche')
  })
})

describe('voz natural: dinero', () => {
  it('«con» para los centavos y «un» delante de pesos', () => {
    expect(n('31 COP')).toBe('treinta y un pesos colombianos')
    expect(n('21.000 COP')).toBe('veintiún mil pesos colombianos')
    expect(n('$3.509,31')).toBe('tres mil quinientos nueve pesos con treinta y un centavos')
    expect(n('1 USD')).toBe('un dólar')
  })
})

describe('dinero escrito con palabras (QA en Windows)', () => {
  it('lee la moneda detrás de la parte entera, sin «coma» ni «uno pesos»', () => {
    expect(n('31,50 pesos')).toBe('treinta y un pesos con cincuenta centavos')
    expect(n('$31,50')).toBe('treinta y un pesos con cincuenta centavos')
    expect(n('21 dólares')).toBe('veintiún dólares')
    expect(n('3.490,52 pesos colombianos')).toBe('tres mil cuatrocientos noventa pesos colombianos con cincuenta y dos centavos')
    expect(n('US$ 10,05')).toBe('diez dólares con cinco centavos')
  })
})
