// Sin internet: usa las zonas horarias que trae el propio motor (Intl).
const ZONAS = {
  bogota: 'America/Bogota', colombia: 'America/Bogota', medellin: 'America/Bogota', cali: 'America/Bogota',
  'nueva york': 'America/New_York', 'new york': 'America/New_York', miami: 'America/New_York', washington: 'America/New_York',
  'estados unidos': 'America/New_York', 'los angeles': 'America/Los_Angeles', california: 'America/Los_Angeles',
  chicago: 'America/Chicago', texas: 'America/Chicago', toronto: 'America/Toronto', canada: 'America/Toronto',
  mexico: 'America/Mexico_City', 'ciudad de mexico': 'America/Mexico_City', cancun: 'America/Cancun',
  panama: 'America/Panama', lima: 'America/Lima', peru: 'America/Lima', quito: 'America/Guayaquil', ecuador: 'America/Guayaquil',
  caracas: 'America/Caracas', venezuela: 'America/Caracas', santiago: 'America/Santiago', chile: 'America/Santiago',
  'buenos aires': 'America/Argentina/Buenos_Aires', argentina: 'America/Argentina/Buenos_Aires',
  'sao paulo': 'America/Sao_Paulo', brasil: 'America/Sao_Paulo', 'rio de janeiro': 'America/Sao_Paulo',
  montevideo: 'America/Montevideo', uruguay: 'America/Montevideo', 'la paz': 'America/La_Paz', bolivia: 'America/La_Paz',
  asuncion: 'America/Asuncion', paraguay: 'America/Asuncion', 'santo domingo': 'America/Santo_Domingo', 'republica dominicana': 'America/Santo_Domingo',
  'puerto rico': 'America/Puerto_Rico', 'la habana': 'America/Havana', cuba: 'America/Havana', 'costa rica': 'America/Costa_Rica',
  guatemala: 'America/Guatemala', 'el salvador': 'America/El_Salvador', honduras: 'America/Tegucigalpa', nicaragua: 'America/Managua',
  madrid: 'Europe/Madrid', espana: 'Europe/Madrid', barcelona: 'Europe/Madrid', londres: 'Europe/London', inglaterra: 'Europe/London',
  'reino unido': 'Europe/London', paris: 'Europe/Paris', francia: 'Europe/Paris', berlin: 'Europe/Berlin', alemania: 'Europe/Berlin',
  roma: 'Europe/Rome', italia: 'Europe/Rome', lisboa: 'Europe/Lisbon', portugal: 'Europe/Lisbon', amsterdam: 'Europe/Amsterdam',
  moscu: 'Europe/Moscow', rusia: 'Europe/Moscow', estambul: 'Europe/Istanbul', turquia: 'Europe/Istanbul',
  dubai: 'Asia/Dubai', india: 'Asia/Kolkata', 'nueva delhi': 'Asia/Kolkata', pekin: 'Asia/Shanghai', china: 'Asia/Shanghai',
  shanghai: 'Asia/Shanghai', 'hong kong': 'Asia/Hong_Kong', tokio: 'Asia/Tokyo', japon: 'Asia/Tokyo', seul: 'Asia/Seoul',
  corea: 'Asia/Seoul', singapur: 'Asia/Singapore', sidney: 'Australia/Sydney', sydney: 'Australia/Sydney', australia: 'Australia/Sydney',
  'nueva zelanda': 'Pacific/Auckland', 'el cairo': 'Africa/Cairo', egipto: 'Africa/Cairo', johannesburgo: 'Africa/Johannesburg',
  sudafrica: 'Africa/Johannesburg', lagos: 'Africa/Lagos', nigeria: 'Africa/Lagos'
}

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

function desfase(zona, fecha) {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: zona, hour12: false, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(fecha)
  const v = (t) => Number((partes.find((p) => p.type === t) || {}).value)
  const local = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'))
  return Math.round((local - fecha.getTime()) / 60000)
}

module.exports.horaEn = function horaEn(args) {
  const lugar = String((args && args.lugar) || '')
  const clave = quitarTildes(lugar)
  const zona = ZONAS[clave] || Object.entries(ZONAS).find(([k]) => clave.includes(k))?.[1]
  if (!zona) return 'No conozco la zona horaria de «' + lugar + '». Prueba con la capital del país.'
  const ahora = new Date()
  const hora = ahora.toLocaleString('es-CO', { timeZone: zona, weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: true })
  const dif = (desfase(zona, ahora) - desfase('America/Bogota', ahora)) / 60
  const texto =
    dif === 0 ? 'la misma hora que en Colombia' : Math.abs(dif) + (Math.abs(dif) === 1 ? ' hora ' : ' horas ') + (dif > 0 ? 'más que' : 'menos que') + ' en Colombia'
  return 'En ' + lugar + ' son las ' + hora + ' (' + texto + ').'
}
