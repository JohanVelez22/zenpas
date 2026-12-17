// Open-Meteo: geocodificación y calidad del aire (https://open-meteo.com), sin clave.
function nivel(aqi) {
  if (aqi <= 50) return 'buena'
  if (aqi <= 100) return 'moderada'
  if (aqi <= 150) return 'dañina para grupos sensibles'
  if (aqi <= 200) return 'dañina'
  if (aqi <= 300) return 'muy dañina'
  return 'peligrosa'
}
function uv(i) {
  if (i < 3) return 'bajo'
  if (i < 6) return 'moderado: usa protector si vas a estar afuera'
  if (i < 8) return 'alto: protector, gorra y sombra al mediodía'
  if (i < 11) return 'muy alto: evita el sol entre 10 y 3'
  return 'extremo: evita el sol'
}

module.exports.actual = async function actual(args, api) {
  const ciudad = String((args && args.ciudad) || 'Bogotá').trim()
  const g = await api.fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&name=' + encodeURIComponent(ciudad))
  if (!g.ok) throw new Error('No pude buscar la ciudad (' + g.status + ')')
  const lugar = ((await g.json()).results || [])[0]
  if (!lugar) return 'No encontré la ciudad «' + ciudad + '».'
  const r = await api.fetch(
    'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + lugar.latitude + '&longitude=' + lugar.longitude +
      '&current=us_aqi,pm2_5,pm10,ozone,uv_index&timezone=auto'
  )
  if (!r.ok) throw new Error('Open-Meteo respondió ' + r.status)
  const c = (await r.json()).current || {}
  const nombre = lugar.name + (lugar.admin1 ? ', ' + lugar.admin1 : '') + (lugar.country ? ', ' + lugar.country : '')
  const lineas = ['Calidad del aire en ' + nombre + ':']
  if (typeof c.us_aqi === 'number') lineas.push('Índice AQI: ' + Math.round(c.us_aqi) + ' (' + nivel(c.us_aqi) + ')')
  if (typeof c.pm2_5 === 'number') lineas.push('PM2.5: ' + c.pm2_5.toFixed(1) + ' µg/m³')
  if (typeof c.pm10 === 'number') lineas.push('PM10: ' + c.pm10.toFixed(1) + ' µg/m³')
  if (typeof c.ozone === 'number') lineas.push('Ozono: ' + Math.round(c.ozone) + ' µg/m³')
  if (typeof c.uv_index === 'number') lineas.push('Índice UV: ' + c.uv_index.toFixed(1) + ' (' + uv(c.uv_index) + ')')
  return lineas.join('\n')
}
