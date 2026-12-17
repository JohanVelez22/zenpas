/**
 * Dibujo de la explosión del núcleo (autodestrucción): destello blanco, bola de plasma, onda de
 * choque, rayos, esquirlas incandescentes con estela que se enfrían (blanco → naranja → rojo oscuro),
 * brasas, humo y grietas en la «pantalla». Al rearmarse, las esquirlas vuelven al centro en cian.
 * Todo depende del tiempo desde la explosión (`te`), así que no se acelera ni se frena con los FPS.
 */

export interface Esquirla {
  a: number
  v: number
  largo: number
  grosor: number
  giro: number
  retardo: number
}
export interface Brasa {
  a: number
  v: number
  r: number
  fase: number
}
export interface Grieta {
  puntos: [number, number][]
}
export interface Roca {
  a: number
  v: number
  tam: number
  giro: number
  forma: number[]
}
/** chispa en 3D: dirección unitaria, rapidez (fracción de la diagonal) y tamaño */
export interface Chispa {
  dx: number
  dy: number
  dz: number
  v: number
  r: number
  brillo: number
}
export interface Explosion {
  chispas: Chispa[]
  estrellas: { x: number; y: number; r: number; b: number }[]
  rayos: { a: number; largo: number; ancho: number; b: number }[]
  rocas: Roca[]
  esquirlas: Esquirla[]
  brasas: Brasa[]
  grietas: Grieta[]
  humo: { a: number; d: number; r: number; v: number }[]
}

/** generador determinista para que cada explosión sea distinta pero estable entre fotogramas */
function azar(semilla: number): () => number {
  let s = semilla >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

export function crearExplosion(semilla = Date.now()): Explosion {
  const r = azar(semilla)
  const esquirlas = Array.from({ length: 150 }, () => ({
    a: r() * Math.PI * 2,
    v: 0.35 + r() ** 1.6 * 1.25, // fracción de la diagonal por segundo
    largo: 6 + r() * 26,
    grosor: 1 + r() * 2.4,
    giro: (r() - 0.5) * 0.6,
    retardo: r() * 90
  }))
  const brasas = Array.from({ length: 260 }, () => ({ a: r() * Math.PI * 2, v: 0.08 + r() * 0.55, r: 0.6 + r() * 1.8, fase: r() * Math.PI * 2 }))
  const grietas: Grieta[] = Array.from({ length: 9 }, (_, i) => {
    const base = (i / 9) * Math.PI * 2 + r() * 0.5
    const puntos: [number, number][] = []
    let d = 0.04
    let ang = base
    while (d < 0.75) {
      puntos.push([Math.cos(ang) * d, Math.sin(ang) * d])
      d += 0.04 + r() * 0.08
      ang += (r() - 0.5) * 0.5
    }
    return { puntos }
  })
  const humo = Array.from({ length: 22 }, () => ({ a: r() * Math.PI * 2, d: r() * 0.12, r: 0.08 + r() * 0.12, v: 0.02 + r() * 0.05 }))
  const rocas = Array.from({ length: 46 }, () => ({
    a: r() * Math.PI * 2,
    v: 0.18 + r() ** 1.3 * 0.7,
    tam: 4 + r() ** 2 * 22,
    giro: (r() - 0.5) * 6,
    forma: Array.from({ length: 5 + Math.floor(r() * 4) }, () => 0.6 + r() * 0.4)
  }))
  const chispas = Array.from({ length: 900 }, () => {
    // dirección al azar en la esfera, algo aplastada hacia el plano de la pantalla
    const th = r() * Math.PI * 2
    const u = (r() * 2 - 1) * 0.85
    const q = Math.sqrt(1 - u * u)
    return { dx: q * Math.cos(th), dy: q * Math.sin(th), dz: u, v: 0.15 + r() ** 2.2 * 1.1, r: 0.5 + r() ** 3 * 2.2, brillo: 0.4 + r() * 0.6 }
  })
  const estrellas = Array.from({ length: 260 }, () => ({ x: r(), y: r(), r: 0.3 + r() ** 4 * 1.4, b: 0.15 + r() * 0.55 }))
  const rayos = Array.from({ length: 36 }, () => ({ a: r() * Math.PI * 2, largo: 0.35 + r() * 0.65, ancho: 0.002 + r() ** 2 * 0.012, b: 0.25 + r() * 0.75 }))
  return { chispas, estrellas, rayos, rocas, esquirlas, brasas, grietas, humo }
}

const facil = (x: number): number => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3

type Rgb = [number, number, number]
/** temperatura del núcleo: 0 = sano (el cian de Zenpas) … 1 = sobrecalentado (rojo) */
const PARADAS_CALOR: [number, Rgb][] = [
  [0, [0, 220, 255]],
  [0.22, [150, 236, 255]], // sobrecarga: cian casi blanco
  [0.45, [255, 214, 110]], // ámbar
  [0.7, [255, 118, 28]], // naranja
  [1, [235, 22, 14]] // rojo
]
const mezcla = (a: Rgb, b: Rgb, f: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * f)) as Rgb
const rgba = (c: Rgb, a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`
const suave = (a: number, b: number, x: number): number => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return k * k * (3 - 2 * k)
}

/** color de una esquirla según cuánto se ha enfriado (0 = recién salida, 1 = fría) */
function colorCaliente(f: number, alfa: number): string {
  // blanco → amarillo → naranja → rojo oscuro
  const h = 50 - 45 * f
  const l = 95 - 60 * f
  return `hsla(${h.toFixed(0)},100%,${l.toFixed(0)}%,${alfa.toFixed(3)})`
}

const CIAN: Rgb = [90, 225, 255]
/** los fragmentos siguen visibles mientras vuelven y se funden con el núcleo al llegar */
const alfaRearme = (rearme: number, t: number): number => Math.max(0.55, Math.min(1, 1 - t / 8)) * (1 - suave(0.78, 1, rearme))

/** capa de luz a media resolución para el «bloom» (resplandor que se derrama) */
let capaLuz: HTMLCanvasElement | OffscreenCanvas | null = null
function obtenerCapa(w: number, h: number): { c: HTMLCanvasElement | OffscreenCanvas; x: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D } | null {
  const cw = Math.max(1, Math.round(w / 2))
  const ch = Math.max(1, Math.round(h / 2))
  try {
    if (!capaLuz) capaLuz = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(cw, ch) : Object.assign(document.createElement('canvas'), { width: cw, height: ch })
    if (capaLuz.width !== cw || capaLuz.height !== ch) {
      capaLuz.width = cw
      capaLuz.height = ch
    }
    const x = capaLuz.getContext('2d') as OffscreenCanvasRenderingContext2D | null
    return x ? { c: capaLuz, x } : null
  } catch {
    return null
  }
}

/** paleta de la explosión: una sola gama, del blanco que quema al naranja y el rojo oscuro */
function fuego(f: number, a: number): string {
  const c: Rgb = f < 0.25 ? mezcla([255, 255, 250], [255, 214, 140], f / 0.25) : f < 0.6 ? mezcla([255, 214, 140], [255, 110, 32], (f - 0.25) / 0.35) : mezcla([255, 110, 32], [150, 18, 8], (f - 0.6) / 0.4)
  return rgba(c, a)
}

/** fracción recorrida con frenado (estalla rápido y luego se expande despacio) */
const recorrido = (t: number, k: number): number => (1 - Math.exp(-t * k)) / k

/**
 * Explosión del núcleo `te` ms después del «¡bum!», en una sola gama de fuego y con profundidad:
 * destello que quema con «bloom», rayos de luz finos, plasma de borde turbulento, onda de choque
 * suave, chispas en 3D con perspectiva y estela de movimiento, y un campo de estrellas al fondo que
 * aparece cuando se va la luz. `rearme` (0…1): todo se recoge hacia el centro en cian.
 */
export function dibujarExplosion(ctx: CanvasRenderingContext2D, w: number, h: number, te: number, ex: Explosion, rearme: number): void {
  const cx = w / 2
  const cy = h / 2
  const diag = Math.hypot(w, h)
  const s = te / 1000
  const focal = diag * 0.8
  const enRearme = rearme > 0
  // en el rearme, el tiempo de las chispas va hacia atrás: implosionan de vuelta al núcleo, en cian
  const sc = enRearme ? Math.max(0, Math.min(s, 3) * (1 - facil(rearme / 0.8))) : s

  // fondo: estrellas lejanas que aparecen cuando el destello se apaga (con una deriva lenta hacia fuera)
  const vistaEstrellas = Math.min(1, Math.max(0, (s - 0.35) / 1.2)) * (1 - rearme)
  if (vistaEstrellas > 0) {
    const zoom = 1 + s * 0.015
    for (const e of ex.estrellas) {
      const x = cx + (e.x * w - cx) * zoom
      const y = cy + (e.y * h - cy) * zoom
      ctx.fillStyle = `rgba(220,230,255,${(e.b * vistaEstrellas).toFixed(3)})`
      ctx.fillRect(x, y, e.r, e.r)
    }
  }

  const capa = obtenerCapa(w, h)
  const L = capa?.x ?? ctx
  const esc = capa ? 0.5 : 1
  if (capa) L.clearRect(0, 0, capa.c.width, capa.c.height)
  L.save()
  L.scale(esc, esc)
  L.globalCompositeOperation = 'lighter'

  if (!enRearme) {
    // plasma: masa de fuego con borde turbulento que se abre rápido y luego despacio
    const radio = (0.03 + 0.16 * recorrido(s, 2.6) * 2.6 + 0.02 * s) * diag
    const vida = Math.max(0, 1 - s / 2.2) ** 1.4
    if (vida > 0) {
      const nucleo = L.createRadialGradient(cx, cy, 0, cx, cy, radio * 0.55)
      nucleo.addColorStop(0, fuego(Math.min(1, s * 0.5), vida))
      nucleo.addColorStop(1, fuego(Math.min(1, 0.3 + s * 0.5), 0))
      L.fillStyle = nucleo
      L.fillRect(cx - radio, cy - radio, radio * 2, radio * 2)
      for (let i = 0; i < 48; i++) {
        const ang = (i / 48) * Math.PI * 2
        // turbulencia fina (sin lóbulos grandes: el borde se ve como gas, no como una mancha)
        const ruido = Math.sin(ang * 5 + s * 2.1) * 0.25 + Math.sin(ang * 11 - s * 3.3 + i) * 0.4 + Math.sin(ang * 19 + s * 5 + i * 0.7) * 0.35
        const rr = radio * (0.85 + 0.15 * ruido)
        const px = cx + Math.cos(ang) * rr * 0.75
        const py = cy + Math.sin(ang) * rr * 0.75
        const pr = radio * (0.22 + 0.08 * (ruido + 1))
        const g = L.createRadialGradient(px, py, 0, px, py, pr)
        g.addColorStop(0, fuego(Math.min(1, 0.35 + s * 0.45), 0.16 * vida))
        g.addColorStop(1, fuego(0.9, 0))
        L.fillStyle = g
        L.fillRect(px - pr, py - pr, pr * 2, pr * 2)
      }
    }

    // destello inicial que quema a blanco
    if (te < 600) {
      const k = 1 - te / 600
      const rd = diag * (0.15 + 0.5 * (1 - k))
      const g = L.createRadialGradient(cx, cy, 0, cx, cy, rd)
      g.addColorStop(0, `rgba(255,255,255,${k.toFixed(3)})`)
      g.addColorStop(0.35, `rgba(255,236,200,${(0.6 * k).toFixed(3)})`)
      g.addColorStop(1, 'rgba(255,140,60,0)')
      L.fillStyle = g
      L.fillRect(cx - rd, cy - rd, rd * 2, rd * 2)
    }

    // rayos de luz finos (god rays)
    const vidaRayos = Math.max(0, 1 - s / 1.6)
    if (vidaRayos > 0) {
      for (const r of ex.rayos) {
        const largo = diag * r.largo * (0.4 + 0.6 * recorrido(s, 5) * 5 * 0.2)
        const ang = r.a + s * 0.05
        const g = L.createLinearGradient(cx, cy, cx + Math.cos(ang) * largo, cy + Math.sin(ang) * largo)
        g.addColorStop(0, fuego(0.1, 0.55 * r.b * vidaRayos))
        g.addColorStop(1, fuego(0.5, 0))
        L.fillStyle = g
        const an = diag * r.ancho
        L.beginPath()
        L.moveTo(cx + Math.cos(ang + Math.PI / 2) * an * 0.2, cy + Math.sin(ang + Math.PI / 2) * an * 0.2)
        L.lineTo(cx + Math.cos(ang) * largo + Math.cos(ang + Math.PI / 2) * an, cy + Math.sin(ang) * largo + Math.sin(ang + Math.PI / 2) * an)
        L.lineTo(cx + Math.cos(ang) * largo - Math.cos(ang + Math.PI / 2) * an, cy + Math.sin(ang) * largo - Math.sin(ang + Math.PI / 2) * an)
        L.closePath()
        L.fill()
      }
    }

    // onda de choque: un anillo de luz suave (sin trazo duro) que se expande y se apaga
    if (s < 1.6) {
      const k = s / 1.6
      const rr = diag * 0.7 * facil(k)
      const grosor = diag * (0.012 + 0.05 * k)
      const g = L.createRadialGradient(cx, cy, Math.max(0, rr - grosor), cx, cy, rr + grosor)
      g.addColorStop(0, fuego(0.4, 0))
      g.addColorStop(0.5, fuego(0.15 + 0.4 * k, 0.5 * (1 - k)))
      g.addColorStop(1, fuego(0.6, 0))
      L.fillStyle = g
      L.fillRect(cx - rr - grosor, cy - rr - grosor, (rr + grosor) * 2, (rr + grosor) * 2)
    }
  }

  // chispas en 3D: salen en todas direcciones, las que vienen hacia ti crecen y dejan estela
  L.lineCap = 'round'
  const dtEstela = enRearme ? 0.05 : 0.04
  for (const c of ex.chispas) {
    const d1 = recorrido(sc, 1.5) * c.v * diag * 1.6
    const d0 = recorrido(Math.max(0, sc - dtEstela), 1.5) * c.v * diag * 1.6
    const pos = (d: number): [number, number, number] | null => {
      const z = c.dz * d
      if (z > focal * 0.85) return null
      const k = focal / (focal - z)
      return [cx + c.dx * d * k, cy + c.dy * d * k + 40 * sc * sc, k]
    }
    const p1 = pos(d1)
    const p0 = pos(d0)
    if (!p1 || !p0) continue
    if (p1[0] < -50 || p1[1] < -50 || p1[0] > w + 50 || p1[1] > h + 50) continue
    const vida = enRearme ? Math.min(1, sc * 3) * (1 - suave(0.85, 1, rearme)) : Math.max(0, 1 - s / (2.2 + c.brillo * 1.6))
    if (vida <= 0.02) continue
    const enfriado = Math.min(1, s / 2.2)
    L.strokeStyle = enRearme ? rgba(mezcla(CIAN, [230, 250, 255], c.brillo * 0.5), vida * c.brillo) : fuego(0.05 + 0.8 * enfriado * (1 - c.brillo * 0.4), vida * c.brillo)
    L.lineWidth = c.r * p1[2]
    L.beginPath()
    L.moveTo(p0[0], p0[1])
    L.lineTo(p1[0] + 0.01, p1[1])
    L.stroke()
  }
  L.restore()

  // composición con «bloom»: la luz nítida y dos pasadas desenfocadas que se derraman alrededor
  if (capa) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.drawImage(capa.c as CanvasImageSource, 0, 0, w, h)
    ctx.filter = 'blur(6px)'
    ctx.drawImage(capa.c as CanvasImageSource, 0, 0, w, h)
    ctx.filter = 'blur(22px)'
    ctx.globalAlpha = 0.9
    ctx.drawImage(capa.c as CanvasImageSource, 0, 0, w, h)
    ctx.restore()
  }
  ctx.globalCompositeOperation = 'source-over'

  // el núcleo se reconstruye con los fragmentos: vuelve a encenderse en cian y las grietas cicatrizan
  if (rearme > 0) {
    const k = facil(rearme)
    const R = Math.min(w, h) * 0.13 * (0.35 + 0.65 * k)
    ctx.globalCompositeOperation = 'lighter'
    const halo = ctx.createRadialGradient(cx, cy, R * 0.4, cx, cy, R * 2.6)
    halo.addColorStop(0, rgba(CIAN, 0.45 * k))
    halo.addColorStop(1, rgba(CIAN, 0))
    ctx.fillStyle = halo
    ctx.fillRect(cx - R * 3, cy - R * 3, R * 6, R * 6)
    ctx.globalCompositeOperation = 'source-over'
    // la esfera se desvanece al final: la sustituye el orbe real de Zenpas
    const opaca = k * (1 - suave(0.8, 1, rearme))
    const esfera = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R)
    esfera.addColorStop(0, rgba([200, 245, 255], opaca))
    esfera.addColorStop(0.7, rgba([0, 140, 190], opaca))
    esfera.addColorStop(1, rgba([0, 30, 50], opaca))
    ctx.fillStyle = esfera
    ctx.beginPath()
    ctx.arc(cx, cy, R, 0, Math.PI * 2)
    ctx.fill()
    // costuras: las grietas del estallido, ahora en cian, que se cierran
    const costura = 1 - suave(0.35, 0.9, rearme)
    if (costura > 0.02) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.clip()
      ctx.globalCompositeOperation = 'lighter'
      ctx.strokeStyle = rgba([210, 250, 255], 0.9 * costura * k)
      ctx.shadowColor = rgba(CIAN, 1)
      ctx.shadowBlur = 12
      ctx.lineWidth = 0.6 + 2.4 * costura
      for (const g of ex.grietas) {
        ctx.beginPath()
        g.puntos.forEach(([px, py], j) => {
          if (j === 0) ctx.moveTo(cx + px * R * 0.2, cy + py * R * 0.2)
          ctx.lineTo(cx + px * R * 1.4, cy + py * R * 1.4)
        })
        ctx.stroke()
      }
      ctx.restore()
      ctx.shadowBlur = 0
      ctx.globalCompositeOperation = 'source-over'
    }
  }
}

/** color del núcleo según su temperatura (0 = cian sano, 1 = rojo sobrecalentado) */
export function colorCalor(calor: number): Rgb {
  const c = Math.min(1, Math.max(0, calor))
  for (let i = 1; i < PARADAS_CALOR.length; i++) {
    const [t1, c1] = PARADAS_CALOR[i]!
    const [t0, c0] = PARADAS_CALOR[i - 1]!
    if (c <= t1) return mezcla(c0, c1, (c - t0) / (t1 - t0))
  }
  return PARADAS_CALOR[PARADAS_CALOR.length - 1]![1]
}

/** temperatura que se muestra en pantalla (°C) para un nivel de calor */
export function gradosNucleo(calor: number): number {
  const c = Math.min(1, Math.max(0, calor))
  return Math.round((380 + 9400 * c ** 2.2) / 10) * 10
}

/**
 * El núcleo durante la cuenta: empieza como el orbe sano de Zenpas (cian), se sobrecarga, pasa a
 * ámbar, naranja y rojo mientras la corteza se oscurece y se abren grietas incandescentes; suelta
 * chispas y protuberancias, el anillo de energía se desestabiliza y al final implosiona en blanco.
 * `progreso` va de 0 a 1 hasta la explosión.
 */
export function dibujarNucleoCritico(ctx: CanvasRenderingContext2D, w: number, h: number, progreso: number, ms: number, ex: Explosion): void {
  const cx = w / 2
  const cy = h / 2
  const base = Math.min(w, h) * 0.13
  const calor = Math.min(1, Math.max(0, progreso / 0.94))
  const col = colorCalor(calor)
  // implosión en el último 6 %: se encoge y se vuelve blanco
  const implosion = progreso > 0.94 ? (progreso - 0.94) / 0.06 : 0
  const latido = 1 + (0.02 + 0.05 * calor) * Math.sin(ms / (110 - 70 * calor))
  const temblor = calor ** 2 * 4
  const x = cx + (Math.random() - 0.5) * temblor
  const y = cy + (Math.random() - 0.5) * temblor
  const R = base * latido * (1 - 0.85 * facil(implosion))
  // la corteza se enfría y oscurece por fuera mientras el interior se calienta
  const costra = 0.45 * suave(0.45, 0.95, calor) * (1 - implosion)

  ctx.globalCompositeOperation = 'lighter'
  // halo del color de la temperatura
  const halo = ctx.createRadialGradient(x, y, R * 0.5, x, y, R * (2.2 + 1.2 * calor))
  halo.addColorStop(0, rgba(implosion > 0 ? mezcla(col, [255, 255, 255], implosion) : col, 0.32 + 0.4 * calor))
  halo.addColorStop(1, rgba(col, 0))
  ctx.fillStyle = halo
  ctx.fillRect(x - R * 4, y - R * 4, R * 8, R * 8)

  // anillo de contención: estable en cian, tiembla y se rompe en arcos al calentarse
  if (implosion < 1) {
    const roto = suave(0.4, 0.9, calor)
    const arcos = 1 + Math.floor(roto * 7)
    ctx.lineWidth = 2 - roto
    for (let i = 0; i < arcos; i++) {
      const ini = (i / arcos) * Math.PI * 2 + ms / (900 - 500 * calor)
      const largo = ((Math.PI * 2) / arcos) * (1 - 0.55 * roto)
      const rr = R * (1.45 + 0.08 * Math.sin(ms / 70 + i) * roto)
      ctx.strokeStyle = rgba(col, (0.75 - 0.35 * roto) * (1 - implosion))
      ctx.beginPath()
      ctx.arc(x, y, rr, ini, ini + largo)
      ctx.stroke()
    }
  }

  // protuberancias: chispas que salen de la superficie, más y más largas con el calor
  if (calor > 0.25 && implosion < 1) {
    const n = Math.floor(ex.brasas.length * 0.35 * suave(0.25, 1, calor))
    for (let i = 0; i < n; i++) {
      const b = ex.brasas[i]!
      const ciclo = (ms / (700 + 900 * b.v) + b.fase) % 1
      const d = R * (1 + ciclo * (0.4 + 1.1 * calor))
      const ang = b.a + ciclo * 0.3
      const px = x + Math.cos(ang) * d
      const py = y + Math.sin(ang) * d
      ctx.fillStyle = rgba(mezcla(col, [255, 240, 200], 0.35 * (1 - ciclo)), (1 - ciclo) * 0.9 * (1 - implosion))
      ctx.fillRect(px, py, b.r + calor, b.r + calor)
    }
  }
  ctx.globalCompositeOperation = 'source-over'

  // esfera: luminosa (orbe sano) que pasa a roca oscura con luz interior
  const brillante = mezcla(col, [255, 255, 255], 0.45)
  const centro = implosion > 0 ? mezcla(mezcla(brillante, [90, 20, 12], costra), [255, 250, 240], implosion) : mezcla(brillante, [110, 28, 16], costra)
  const medio = implosion > 0 ? mezcla(col, [255, 190, 120], implosion) : mezcla(mezcla(col, [0, 0, 0], 0.35), [42, 9, 7], costra)
  const borde = mezcla(mezcla(col, [0, 10, 20], 0.7), [16, 4, 4], costra)
  const esfera = ctx.createRadialGradient(x - R * 0.3, y - R * 0.35, R * 0.1, x, y, R)
  esfera.addColorStop(0, rgba(centro, 1))
  esfera.addColorStop(0.7, rgba(medio, 1))
  esfera.addColorStop(1, rgba(borde, 1))
  ctx.fillStyle = esfera
  ctx.beginPath()
  ctx.arc(x, y, R, 0, Math.PI * 2)
  ctx.fill()

  // plasma del orbe: filamentos que giran dentro, cada vez más rápidos y agitados con el calor
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, R, 0, Math.PI * 2)
  ctx.clip()
  ctx.globalCompositeOperation = 'lighter'
  const velocidad = 0.0006 + 0.004 * calor
  for (let i = 0; i < 9; i++) {
    const giro = ms * velocidad * (i % 2 ? 1 : -1.3) + i * 0.7
    const agit = 1 + 0.25 * calor * Math.sin(ms / 90 + i)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(giro)
    ctx.scale(1, 0.35 + 0.08 * i)
    const g = ctx.createRadialGradient(0, 0, R * 0.1, 0, 0, R * 0.95 * agit)
    g.addColorStop(0, rgba(brillante, 0))
    g.addColorStop(0.75, rgba(brillante, 0.16 + 0.1 * calor))
    g.addColorStop(1, rgba(col, 0))
    ctx.strokeStyle = g
    ctx.lineWidth = R * 0.05
    ctx.beginPath()
    ctx.arc(0, 0, R * (0.55 + 0.04 * i) * agit, 0, Math.PI * (1.1 + 0.1 * i))
    ctx.stroke()
    ctx.restore()
  }
  // centro que se quema a blanco
  const nucleo = ctx.createRadialGradient(x, y, 0, x, y, R * 0.6)
  nucleo.addColorStop(0, rgba([255, 255, 255], 0.55 + 0.35 * calor))
  nucleo.addColorStop(1, rgba(brillante, 0))
  ctx.fillStyle = nucleo
  ctx.fillRect(x - R, y - R, R * 2, R * 2)
  ctx.restore()
  ctx.globalCompositeOperation = 'source-over'

  // grietas incandescentes que se abren con el calor (del color de la temperatura, más claras dentro)
  if (calor > 0.55) {
    const abiertas = suave(0.55, 1, calor)
    ctx.save()
    ctx.beginPath()
    ctx.arc(x, y, R, 0, Math.PI * 2)
    ctx.clip()
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    const visibles = Math.ceil(ex.grietas.length * Math.min(1, 0.3 + abiertas))
    const brillo = mezcla(col, [255, 245, 220], 0.4)
    ex.grietas.slice(0, visibles).forEach((g, i) => {
      const largo = Math.max(2, Math.ceil(g.puntos.length * Math.min(1, abiertas * 1.3 - i * 0.04)))
      const pulso = 0.8 + 0.2 * Math.sin(ms / 60 + i * 1.7)
      ctx.strokeStyle = rgba(brillo, (0.35 + 0.65 * abiertas) * pulso)
      ctx.lineWidth = 0.8 + 2.8 * abiertas
      ctx.shadowColor = rgba(col, 1)
      ctx.shadowBlur = 6 + 16 * abiertas
      ctx.beginPath()
      g.puntos.slice(0, largo).forEach(([px, py], j) => {
        if (j === 0) ctx.moveTo(x + px * R * 0.2, y + py * R * 0.2)
        ctx.lineTo(x + px * R * 1.4, y + py * R * 1.4)
      })
      ctx.stroke()
    })
    ctx.restore()
    ctx.shadowBlur = 0
  }
  ctx.globalCompositeOperation = 'source-over'
}
