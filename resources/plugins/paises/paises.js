// REST Countries (https://restcountries.com), API pública sin clave.
const CAMPOS = 'name,translations,capital,population,currencies,languages,region,subregion,idd,borders,area'

async function buscar(pais, api) {
  const q = encodeURIComponent(pais)
  for (const ruta of ['translation/' + q, 'name/' + q]) {
    const r = await api.fetch('https://restcountries.com/v3.1/' + ruta + '?fields=' + CAMPOS)
    if (r.ok) {
      const lista = await r.json()
      if (Array.isArray(lista) && lista.length) return lista
    }
  }
  return []
}

module.exports.info = async function info(args, api) {
  const pais = String((args && args.pais) || '').trim()
  const lista = await buscar(pais, api)
  if (!lista.length) return 'No encontré el país «' + pais + '».'
  const minus = pais.toLowerCase()
  const p =
    lista.find((x) => (x.translations && x.translations.spa && x.translations.spa.common.toLowerCase() === minus) || x.name.common.toLowerCase() === minus) ||
    lista[0]
  const nombre = (p.translations && p.translations.spa && p.translations.spa.common) || p.name.common
  const monedas = Object.values(p.currencies || {}).map((m) => m.name + (m.symbol ? ' (' + m.symbol + ')' : ''))
  const idiomas = Object.values(p.languages || {})
  const prefijo = p.idd && p.idd.root ? p.idd.root + ((p.idd.suffixes || []).length === 1 ? p.idd.suffixes[0] : '') : ''
  return [
    nombre + (p.name.official && p.name.official !== nombre ? ' (' + p.name.official + ')' : ''),
    'Capital: ' + ((p.capital || []).join(', ') || 'sin dato'),
    'Población: ' + (p.population || 0).toLocaleString('es-CO') + ' habitantes',
    'Superficie: ' + (p.area || 0).toLocaleString('es-CO') + ' km²',
    'Moneda: ' + (monedas.join(', ') || 'sin dato'),
    'Idiomas: ' + (idiomas.join(', ') || 'sin dato'),
    'Región: ' + [p.region, p.subregion].filter(Boolean).join(' · '),
    prefijo ? 'Prefijo telefónico: ' + prefijo : '',
    (p.borders || []).length ? 'Fronteras (códigos): ' + p.borders.join(', ') : 'Sin fronteras terrestres'
  ]
    .filter(Boolean)
    .join('\n')
}
