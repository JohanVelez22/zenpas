// Sismos del USGS (https://earthquake.usgs.gov/fdsnws/event/1/), servicio público sin clave.
module.exports.recientes = async function recientes(args, api) {
  const a = args || {}
  const dias = a.dias || 3
  const desde = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10)
  const url =
    'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&orderby=time' +
    '&starttime=' + desde +
    '&latitude=' + (a.lat ?? 4.6) +
    '&longitude=' + (a.lon ?? -74.1) +
    '&maxradiuskm=' + (a.radio_km || 1000) +
    '&minmagnitude=' + (a.magnitud_minima ?? 3) +
    '&limit=' + (a.cantidad || 5)
  const r = await api.fetch(url)
  if (!r.ok) throw new Error('El USGS respondió ' + r.status)
  const datos = await r.json()
  const lista = (datos && datos.features) || []
  if (!lista.length) return 'No hubo sismos de magnitud ' + (a.magnitud_minima ?? 3) + ' o más en los últimos ' + dias + ' días en esa zona.'
  return (
    'Sismos de los últimos ' + dias + ' días:\n' +
    lista
      .map((f) => {
        const p = f.properties || {}
        const cuando = new Date(p.time).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' })
        const prof = f.geometry && f.geometry.coordinates ? Math.round(f.geometry.coordinates[2]) + ' km de profundidad' : ''
        return '- M' + Number(p.mag).toFixed(1) + ' · ' + p.place + ' · ' + cuando + ' (hora de Colombia)' + (prof ? ' · ' + prof : '')
      })
      .join('\n')
  )
}
