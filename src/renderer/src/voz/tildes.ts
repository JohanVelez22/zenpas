/**
 * Repone tildes que faltan en palabras inequívocas antes de leer en voz alta. Los modelos locales
 * pequeños a veces escriben «cancion», «tambien» o «aqui», y la voz las acentúa mal («canCIOn» llana,
 * «TAMbien»). Solo se tocan palabras que en español no existen sin tilde, así no se cambia el sentido:
 * se dejan como están las ambiguas («esta/está», «si/sí», «mas/más», «el/él», «ultimo/último»…).
 */

const PALABRAS: Record<string, string> = {
  tambien: 'también', aqui: 'aquí', alli: 'allí', ahi: 'ahí', aca: 'acá', alla: 'allá', despues: 'después',
  ademas: 'además', jamas: 'jamás', atras: 'atrás', detras: 'detrás', quizas: 'quizás',
  musica: 'música', cancion: 'canción', canciones: 'canciones', pagina: 'página', paginas: 'páginas',
  telefono: 'teléfono', telefonos: 'teléfonos', numeros: 'números', rapido: 'rápido', rapida: 'rápida',
  rapidamente: 'rápidamente', facil: 'fácil', faciles: 'fáciles', dificil: 'difícil', util: 'útil', utiles: 'útiles',
  dia: 'día', dias: 'días', pais: 'país', paises: 'países', mama: 'mamá', papa: 'papá', cafe: 'café', sofa: 'sofá',
  ingles: 'inglés', frances: 'francés', aleman: 'alemán', japones: 'japonés', espanol: 'español',
  tecnologia: 'tecnología', energia: 'energía', bateria: 'batería', categoria: 'categoría', compania: 'compañía',
  manana: 'mañana', ano: 'año', anos: 'años', senor: 'señor', senora: 'señora', nino: 'niño', nina: 'niña',
  video: 'video', videos: 'videos', camara: 'cámara', camaras: 'cámaras', boton: 'botón', botones: 'botones',
  basico: 'básico', basica: 'básica', unico: 'único', unica: 'única', practico: 'práctico', proximo: 'próximo',
  proxima: 'próxima', minimo: 'mínimo', maximo: 'máximo', ultimos: 'últimos', ultimas: 'últimas',
  automatico: 'automático', automatica: 'automática', automaticamente: 'automáticamente', electronico: 'electrónico',
  electronica: 'electrónica', grafico: 'gráfico', musical: 'musical', clima: 'clima', temperatura: 'temperatura',
  tecnico: 'técnico', tecnica: 'técnica', publico: 'público', publica: 'pública', rapidos: 'rápidos',
  facilmente: 'fácilmente', segun: 'según', algun: 'algún', ningun: 'ningún', comun: 'común', jardin: 'jardín',
  examen: 'examen', imagen: 'imagen', imagenes: 'imágenes', volumen: 'volumen', pelicula: 'película',
  peliculas: 'películas', album: 'álbum', albumes: 'álbumes', metodo: 'método', periodo: 'periodo',
  sabado: 'sábado', miercoles: 'miércoles', telefonica: 'telefónica', codigo: 'código', codigos: 'códigos',
  articulo: 'artículo', articulos: 'artículos', parrafo: 'párrafo', area: 'área', areas: 'áreas',
  heroe: 'héroe', exito: 'éxito', exitos: 'éxitos', lapiz: 'lápiz', arbol: 'árbol', facilisimo: 'facilísimo'

}

// sustantivos terminados en -ción / -sión (en singular siempre llevan tilde: «cancion» → «canción»)
const TERMINACION = /^([\p{L}]{2,})([cs])ion$/u
// palabras inglesas frecuentes con esa terminación (nombres de canciones, marcas…)
const EXCEPCIONES = new Set(['fashion', 'passion', 'session', 'mission', 'compassion', 'obsession', 'confession', 'expression', 'impression', 'depression', 'aggression', 'possession', 'profession', 'succession'])

function conMayusculas(original: string, corregida: string): string {
  if (original === original.toUpperCase() && original.length > 1) return corregida.toUpperCase()
  if (original[0] === original[0]!.toUpperCase()) return corregida[0]!.toUpperCase() + corregida.slice(1)
  return corregida
}

function corregirPalabra(p: string): string {
  const min = p.toLowerCase()
  if (/[áéíóúü]/.test(min)) return p
  const directa = PALABRAS[min]
  if (directa) return directa === min ? p : conMayusculas(p, directa)
  if (EXCEPCIONES.has(min)) return p
  const m = TERMINACION.exec(min)
  if (m) return conMayusculas(p, `${m[1]}${m[2]}ión`)
  return p
}

export function restaurarTildes(texto: string): string {
  if (!texto) return texto
  // palabras con letras latinas; no se tocan URLs, correos ni palabras pegadas a dígitos o guiones bajos
  return texto.replace(/(?<![\p{L}\p{N}_@./\\-])[A-Za-zñÑ]+(?![\p{L}\p{N}_@]|\.[a-z])/gu, corregirPalabra)
}
