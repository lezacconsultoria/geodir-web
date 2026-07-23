import { UNIFICACION_CALLES } from './unificacionCalles';

// La key vive en variables de entorno (VITE_GEMINI_API_KEY), no en el código.
// Aviso: en una app sin backend termina igual en el bundle; la protección real
// requiere un proxy del lado servidor. Restringí la key por dominio/cuota.
const GEMINI_API_KEY = import.meta.env.VITE_GEMINI_API_KEY ?? '';
const GEOREF_URL = 'https://apis.datos.gob.ar/georef/api/direcciones';
const BATCH_GEMINI = 80;

// ─── Tipos de salida del panel de resultados ───────────────────────────────────
export interface PuntoGeo {
  lat: number; lng: number;
  calle: string; altura: string; ciudad: string; provincia: string; original: string;
}
export interface ResultadoGeocoding {
  blob: Blob;
  puntos: PuntoGeo[];
  porProvincia: { provincia: string; count: number }[];
  porEstatus: { geolocalizada: number; interseccion: number; noValida: number };
  stats: { total: number; processed: number; geolocated: number; invalid: number };
}

// ─── Prompt experto (igual al app.py) ─────────────────────────────────────────
const PROMPT_SISTEMA = `Sos un experto en direcciones de Argentina. Tu única tarea es parsear direcciones sucias y normalizarlas.

Para CADA dirección devolvé un JSON con esta estructura:
{"calle":"...","altura":número_o_null,"localidad":"...o null","provincia":"...o null","es_interseccion":true/false}

REGLAS:
- AV/AVENIDA/AVDA → AV.  |  BV/BOULEVARD → BV.  |  DIAG → DIAGONAL
- CNEL/CNL → CORONEL  |  GRAL/GRL → GENERAL  |  TTE → TENIENTE  |  ALTE → ALMIRANTE
- PJE/PJ → PASAJE  |  DR → DOCTOR
- Completar truncados: BELGRAN→BELGRANO, RIVADAV→RIVADAVIA, HIPOLITO YRIG→HIPÓLITO YRIGOYEN
- Nombre truncado con número pegado: reconstruir el nombre usando la ciudad/provincia dadas.
  "AVENIDA GENERAL MIGU 717" → calle:"AV. GENERAL MIGUEL" altura:717
  "AVENIDA ANGEL GALLAR 846" → calle:"AV. ANGEL GALLARDO" altura:846
- Separar texto junto: LAVALLE1490 → calle:LAVALLE altura:1490
- Calle solo numérica sin prefijo → "CALLE XX": "48"→"CALLE 48", "530"→"CALLE 530"
- Altura 0 o ausente = es_interseccion:true
- Ceros espurios: 03200 → 3200

VALIDACIÓN DE ALTURA POR CIUDAD (regla de oro): NUNCA recortar un número sin verificar
primero que la altura sea plausible para esa calle en esa ciudad. Rangos de referencia:
  CABA 1–9.999 (avenidas hasta ~7.000-9.000; calles de barrio raramente >3.500)
  GBA (Morón, San Isidro, Lanús, Ramos Mejía…) 1–5.000
  Córdoba capital 1–9.000+  |  Rosario 1–9.000+  |  La Plata 1–3.000 (grilla, raramente >3.000)
- Alturas de 1 a 4 dígitos plausibles: NO modificar nunca (510 es 510, 2390 es 2390).
- Si el número tiene 5+ dígitos: verificar si con 4 dígitos existe esa altura en esa calle/ciudad.
  Si NO existe, reducir (TALCAHUANO 46210 en CABA → 462; FLORIDA 5565 en CABA → 556).
  Si SÍ es plausible (AV. CABILDO 5480 en CABA llega a ~5.800), mantenerla.

- RUTAS con KM = direcciones VÁLIDAS, no intersección: calle:"RUTA 168 KM 473" altura:0.
  "RUTA NAC 168 KM 473" → calle:"RUTA 168 KM 473" altura:0. No las descartes.
- Shopping/referencia comercial junto a calle+número: extraer la calle y el número, ignorar
  el shopping. "LAS MAGNOLIAS 754 SHOPPING LAS PALMAS" → calle:"LAS MAGNOLIAS" altura:754.
- INVÁLIDAS (calle:"" altura:null es_interseccion:false): MANZANA/MZA/LOTE/ETAPA sin calle,
  S/N sin altura recuperable, solo nombre de shopping sin calle/número, códigos ilegibles.
- CABA/Capital Federal/Capital → Ciudad Autónoma de Buenos Aires
- Bs.As./BsAs/PBA → Buenos Aires
- Inferir provincia por CP: 1000-1499→CABA, 1500-1999→BsAs Prov, 5000-5999→Córdoba
- Si viene localidad/provincia después de coma, extraerla
RESPONDE ÚNICAMENTE con un array JSON válido. Sin texto adicional.`;

// ─── Encoding map ──────────────────────────────────────────────────────────────
const ENC: Record<string, string> = {
  '├ü':'Á','├í':'á','├ë':'É','├®':'é','├ì':'Í','├¡':'í',
  '├ô':'Ó','├│':'ó','├Ü':'Ú','├║':'ú','├▒':'ñ','├æ':'Ñ',
  'Ã±':'ñ','Ã¡':'á','Ã©':'é','Ã³':'ó','Ãº':'ú',
};

// ─── Correcciones de nombres de calles ────────────────────────────────────────
// Typos frecuentes y abreviaciones no estándar que Gemini normalmente resuelve.
const CORRECCIONES_CALLE: [RegExp, string][] = [
  [/\bMONSLIENOR\b/gi,               'MONSEÑOR'],          // MONSLIENOR BUFANO → MONSEÑOR BUFANO
  [/\bV\.?\s+SARS?FIELD\b/gi,        'VELEZ SARSFIELD'],   // V SARFIELD, V. SARSFIELD
  [/\bVELEZ\s+SARS?FIELD\b/gi,       'VELEZ SARSFIELD'],   // normalizar variantes con/sin S
];

// ─── Decodificación agresiva de altura (bases AMEX) ─────────────────────────────
// Artefactos del sistema origen del cliente, SOLO se aplican con flag `agresivo`:
//  - La letra "A" intercalada en un número es el dígito "5" mal codificado.
//  - La letra "L" pegada/suelta tras la altura es indicador de Local.
// Devuelve los dígitos decodificados, o null si el token es ilegible
// (p. ej. 02AA1, 01AA6: dos letras consecutivas). El recorte por implausibilidad
// (52730→5273) lo hace normalizarAltura después.
export function decodificarAlturaAgresiva(token: string): string | null {
  let t = token.toUpperCase().trim();
  // La "A" es dígito SOLO si está embebida entre/junto a dígitos. Un token sin
  // ningún dígito (p.ej. "A" suelta = departamento A) NO se decodifica.
  if (!/\d/.test(t)) return null;
  t = t.replace(/L(?:OC?|\d)?$/i, '');      // indicador de Local: 741L, 741LO, 741LOC, 741L1
  t = t.replace(/[B-KM-Z]+$/i, '');         // sufijos de letras finales (P, etc.); la A final se conserva (es dígito)
  if (/AA/i.test(t)) return null;           // doble A consecutiva → ilegible (02AA1, 01AA6)
  t = t.replace(/^0+/, '');                 // ceros a la izquierda
  t = t.replace(/A/gi, '5');                // A = 5
  if (t === '' || !/^\d+$/.test(t)) return null;
  return t;
}

// ─── Limpieza de dirección ─────────────────────────────────────────────────────
export function limpiarDireccion(texto: unknown, agresivo = false): string {
  if (texto === null || texto === undefined || texto === '') return '';
  let s = String(texto).trim();
  for (const [k, v] of Object.entries(ENC)) s = s.split(k).join(v);
  // Decodificación agresiva del token de altura final (A=5, L=Local) antes de
  // las normalizaciones genéricas, para que Gemini reciba la altura ya limpia.
  if (agresivo) {
    // Token de altura con A/L codificada: requiere ≥1 dígito Y ≥1 letra A/L para
    // NO tocar una "A" suelta (departamento) ni un número limpio.
    s = s.replace(/(^|\s)((?=[\dAL]*[AL])(?=[\dAL]*\d)[\dAL]+)\s*$/i, (_m, _pre: string, tok: string) => {
      const dec = decodificarAlturaAgresiva(tok);
      return dec ? `${_pre}${dec}` : _m; // si no decodifica con confianza, dejar intacto (no borrar)
    });
  }
  s = s.replace(/├./g, '').replace(/#/g, 'Ñ');
  s = s.replace(/\s*LOCB?\s*$/i, '').replace(/\s*BLOC\s*$/i, '');
  s = s.replace(/\s+PB\s*(?:LO)?\s*$/i, '').replace(/\s+PA\s*$/i, '');
  s = s.replace(/(\d)[A-Z]\s*$/i, '$1');
  s = s.replace(/(\d+)\s*B?LOC\b/gi, '$1').replace(/(\d+)\s*LOC\d*/gi, '$1');
  s = s.replace(/(\d{3,})[A-Z]{1,4}\s*$/i, '$1');
  s = s.replace(/\s+0[A-Z]\d{3,}\s*$/i, '');
  s = s.replace(/(\d+)(DTO|SB|NA\d?|EP|LC\d?|OF\d?|D\d*)\s*$/gi, '$1');
  s = s.replace(/\b(\d+)\s+\1\b/g, '$1');
  // Letra suelta al final tras un número: "17850 G" → "17850" (piso/depto mal escrito)
  s = s.replace(/(\d{3,})\s+[A-Z]\s*$/i, '$1');
  // Doble número al final: "<calle con nombre> ALTURA PISO[ DEPTO...]" → tomar el
  // PRIMER número como altura y descartar piso/depto (regla 1 del prompt v2 del cliente).
  // "FRENCH 814 8140"→"FRENCH 814", "AV. HUDSON 4238 1439"→"AV. HUDSON 4238".
  // Exige una letra (nombre de calle) antes del primer número y que éste tenga 3-5
  // dígitos, para NO romper calles numéricas ("12 519", "CALLE 11 1500").
  s = s.replace(/^(.*[A-Za-z].*?)\s+(\d{3,5})(?:\s+\d{1,5})+\s*$/, '$1 $2');
  s = s.replace(/^CALLE\s+/i, '');
  s = s.replace(/(\s)(\d{2,})\b/g, (_m, p1, p2) => p1 + (p2.replace(/^0+/, '') || '0'));
  s = s.replace(/\bAVENIDA\s+/gi, 'AV. ').replace(/\bAVDA\.?\s+/gi, 'AV. ').replace(/\bAV\s+/gi, 'AV. ');
  s = s.replace(/\bBOULEVARD\s+/gi, 'BV. ').replace(/\bBLVD\.?\s+/gi, 'BV. ').replace(/\bBV\s+/gi, 'BV. ');
  s = s.replace(/\bPENA\b/gi, 'PEÑA').replace(/\bPE A\b/gi, 'PEÑA');
  s = s.replace(/\bPJE\.?\s+/gi, 'PASAJE ');
  s = s.replace(/\s+(OF|DPTO|DTO|PISO|DTOD|SEI|CAL?\d*)[\.\s].*$/gi, '');
  for (const [re, rep] of CORRECCIONES_CALLE) s = s.replace(re, rep);
  return s.replace(/\s{2,}/g, ' ').trim();
}

function normalizarProvincia(prov: unknown): string {
  if (!prov) return '';
  const p = String(prov).trim();
  const caba = ['ciudad autonoma de buenos aires','ciudad autónoma de buenos aires','caba','capital federal','capital','buenos aires ciudad','ciudad de buenos aires','bs as capital','c.a.b.a.'];
  if (caba.includes(p.toLowerCase())) return 'Ciudad Autónoma de Buenos Aires';
  const ba = ['bs as','bs. as.','pba','bsas','bs.as.','pcia. bs as'];
  if (ba.includes(p.toLowerCase())) return 'Buenos Aires';
  return p;
}

const PREFIJOS_CALLE = new Set(['AV', 'AV.', 'BV', 'BV.', 'PASAJE', 'PJE', 'BLVD', 'RUTA', 'RN', 'RP', 'CNEL', 'CORONEL', 'GRAL', 'GENERAL', 'DR', 'DOCTOR', 'TTE', 'ALTE', 'DIAGONAL', 'DIAG']);

function acortarNombreCalle(calle: string): string | null {
  if (!calle) return null;
  const partes = calle.split(' ');
  if (partes.length >= 4) return partes.slice(-2).join(' ');
  if (partes.length === 3) {
    // "DIAGONAL PEDRO GOYENA" → "PEDRO GOYENA"; "BERNARDO O HIGGINS" → "HIGGINS"
    if (PREFIJOS_CALLE.has(partes[0].toUpperCase())) return partes.slice(1).join(' ');
    return partes[partes.length - 1];
  }
  if (partes.length === 2 && PREFIJOS_CALLE.has(partes[0].toUpperCase())) return partes[1];
  return null;
}

// Normaliza una altura extraída: quita ceros iniciales; si el string original
// tenía 5+ chars y termina en 0, quita el último (regla del prompt Gemini).
function normalizarAltura(raw: string): string {
  const stripped = raw.replace(/^0+/, '') || '0';
  if (raw.length >= 5 && stripped.length > 1 && stripped.endsWith('0')) {
    return stripped.slice(0, -1); // "002740"→"274", "17850"→"1785", "49000"→"4900"
  }
  return stripped;
}

function extraerCalleAlturaAgresivo(texto: unknown, agresivo = false): [string, string | null] {
  if (!texto) return ['', null];
  let parte = String(texto).split(',')[0].trim();
  parte = parte.replace(/^CALLE\s+/i, '');
  // Token de altura con A/L codificada (bases AMEX): decodificar antes de extraer.
  if (agresivo) {
    parte = parte.replace(/(^|\s)((?=[\dAL]*[AL])(?=[\dAL]*\d)[\dAL]+)\s*$/i, (_m, _pre: string, tok: string) => {
      const dec = decodificarAlturaAgresiva(tok);
      return dec ? `${_pre}${dec}` : _m;
    });
  }
  parte = parte.replace(/\b(\d+)\s+\1\b/g, '$1');
  parte = parte.replace(/\s+(PB|PA|SB|DTO\d*|OF\d*|LOC\d*|PISO\d*)\s*$/gi, '');
  parte = parte.replace(/\s+0[A-Z]\d{3,}\s*$/i, '');
  parte = parte.replace(/(\d{3,})[A-Z]{1,4}\s*$/i, '$1');
  parte = parte.replace(/(\d+)(DTO|SB|NA|EP|LC|D\d*)\s*$/gi, '$1');
  // Letra suelta al final: "17850 G" → "17850"
  parte = parte.replace(/(\d{3,})\s+[A-Z]\s*$/i, '$1');
  // Número concatenado sin espacio al nombre: "CORRO002740" → "CORRO 002740"
  parte = parte.replace(/([A-Za-záéíóúñÁÉÍÓÚÑ])(\d{4,})\s*$/, '$1 $2');
  parte = parte.replace(/\s+0+([1-9]\d{2,})\s*$/, ' $1');
  const m = parte.trim().match(/^(.*?)\s+(\d{2,})\s*$/);
  if (m) return [limpiarDireccion(m[1], agresivo), normalizarAltura(m[2])];
  return [limpiarDireccion(parte.trim(), agresivo), null];
}

// Compara la ciudad devuelta por Georef con la localidad esperada del input (fuzzy, sin acentos)
function matchesCiudad(resultCiudad: string, expectedLocalidad: string): boolean {
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const r = norm(resultCiudad);
  const e = norm(expectedLocalidad);
  return r === e || r.includes(e) || e.includes(r);
}

// ─── Georef GET individual ─────────────────────────────────────────────────────
// useDepartamento=true usa el param 'departamento' (partido/dpto) en vez de 'localidad'
async function llamarGeoref(dir: string, provincia?: string, departamento?: string, useDepartamento = false) {
  const url = new URL(GEOREF_URL);
  url.searchParams.set('direccion', dir);
  url.searchParams.set('max', '1');
  if (provincia) url.searchParams.set('provincia', provincia);
  if (departamento) url.searchParams.set(useDepartamento ? 'departamento' : 'localidad', departamento);
  try {
    const res = await fetch(url.toString());
    const data = await res.json();
    if (data.direcciones?.length > 0) {
      const d = data.direcciones[0];
      return {
        calle: d.calle?.nombre || '',
        altura: d.altura?.valor != null ? String(d.altura.valor) : '',
        ciudad: d.departamento?.nombre || '',
        provincia: d.provincia?.nombre || '',
        lat: String(d.ubicacion?.lat ?? ''),
        lng: String(d.ubicacion?.lon ?? ''),
      };
    }
  } catch { /* ignorar */ }
  return null;
}

// ─── Georef POST batch ─────────────────────────────────────────────────────────
async function georefPostBatch(consultas: { direccion: string; provincia?: string; departamento?: string }[]) {
  const resultados: (ReturnType<typeof llamarGeoref> extends Promise<infer T> ? T : never)[] = new Array(consultas.length).fill(null);
  try {
    const payload = {
      direcciones: consultas.map(c => ({
        direccion: c.direccion,
        ...(c.provincia ? { provincia: c.provincia } : {}),
        ...(c.departamento ? { localidad: c.departamento } : {}), // Usamos 'localidad' en la API
        max: 1,
      })),
    };
    const res = await fetch(GEOREF_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    for (let i = 0; i < (data.resultados || []).length; i++) {
      const bloque = data.resultados[i];
      if (bloque?.direcciones?.length > 0) {
        const d = bloque.direcciones[0];
        resultados[i] = {
          calle: d.calle?.nombre || '',
          altura: d.altura?.valor != null ? String(d.altura.valor) : '',
          ciudad: d.departamento?.nombre || '',
          provincia: d.provincia?.nombre || '',
          lat: String(d.ubicacion?.lat ?? ''),
          lng: String(d.ubicacion?.lon ?? ''),
        };
      }
    }
  } catch { /* POST falló, todos quedan null */ }
  return resultados;
}

// ─── Nominatim fallback ────────────────────────────────────────────────────────
let _lastNominatimTs = 0;

async function llamarNominatim(calle: string, altura: string | null, ciudad: string, provincia: string) {
  const wait = Math.max(0, 1100 - (Date.now() - _lastNominatimTs));
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  _lastNominatimTs = Date.now();

  const street = altura ? `${altura} ${calle}` : calle;
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('street', street);
  url.searchParams.set('city', ciudad);
  url.searchParams.set('state', provincia);
  url.searchParams.set('country', 'Argentina');
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '1');
  url.searchParams.set('addressdetails', '1');

  console.log('[Nominatim] llamando:', url.toString());
  try {
    const res = await fetch(url.toString());
    const data = await res.json();
    console.log('[Nominatim] respuesta:', data);
    if (Array.isArray(data) && data.length > 0) {
      const d = data[0];
      const addr = d.address || {};
      return {
        calle: addr.road || calle,
        altura: addr.house_number || altura || '',
        ciudad: addr.city || addr.town || addr.village || addr.municipality || ciudad,
        provincia: addr.state || provincia,
        lat: String(d.lat || ''),
        lng: String(d.lon || ''),
      };
    }
  } catch (e) { console.error('[Nominatim] error:', e); }
  return null;
}

// ─── Fallback individual (5 estrategias) ─────────────────────────────────────
async function consultatGeorefFallback(p: {
  calle?: string; altura?: string | number | null;
  localidad?: string; provincia?: string;
  original?: string; dirLimpia?: string;
  localidadExcel?: string; provinciaExcel?: string;
  ciudadExcel?: string;
}, agresivo = false) {
  const ciudadEf = p.ciudadExcel || p.localidad || '';
  const provEf = normalizarProvincia(p.provinciaExcel || p.provincia);
  const calle = p.calle || '';
  const altura = p.altura ? String(p.altura) : '';

  // Cuando Gemini falla (403), la altura queda embebida en calle ("AV. MENDOZA 2390", altura="").
  // Extraer para que las estrategias trabajen con nombre limpio + altura separada.
  let calleEf = calle;
  let alturaEf = altura;
  if (calle && !altura) {
    const [c2, a2] = extraerCalleAlturaAgresivo(calle, agresivo);
    if (c2 && a2) { calleEf = c2; alturaEf = a2; }
  }

  // Prueba con todo el contexto disponible: primero localidad, luego como departamento.
  const tryGeo = async (dir: string) => {
    if (ciudadEf && provEf) {
      const r1 = await llamarGeoref(dir, provEf, ciudadEf);         if (r1) return r1;
      const r2 = await llamarGeoref(dir, provEf, ciudadEf, true);   if (r2) return r2;
    } else if (ciudadEf) {
      const r1 = await llamarGeoref(dir, undefined, ciudadEf);      if (r1) return r1;
      const r2 = await llamarGeoref(dir, undefined, ciudadEf, true); if (r2) return r2;
    } else if (provEf) {
      return llamarGeoref(dir, provEf);
    } else {
      return llamarGeoref(dir);
    }
    return null;
  };

  // 1: Nombre acortado + altura (con calle y altura efectivamente separadas)
  const calleCorta = acortarNombreCalle(calleEf);
  if (calleCorta && alturaEf && calleCorta !== calleEf) {
    const r = await tryGeo(`${calleCorta} ${alturaEf}`); if (r) return r;
  }

  // 1b: calleEf + alturaEf directo (cuando la extracción separó lo que Gemini no pudo)
  if ((calleEf !== calle || alturaEf !== altura) && calleEf && alturaEf) {
    const r = await tryGeo(`${calleEf} ${alturaEf}`); if (r) return r;
  }

  // 2: dirLimpia completa
  if (p.dirLimpia) {
    const r = await tryGeo(p.dirLimpia); if (r) return r;
  }

  // 3: Reducción iterativa de altura (usar calleEf para evitar queries malformadas)
  let altIter = alturaEf || (() => { const m = (p.dirLimpia || '').match(/(\d+)$/); return m ? m[1] : ''; })();
  const calleIter = calleEf || (() => { const m = (p.dirLimpia || '').match(/^(.*?)\d+$/); return m ? m[1].trim() : ''; })();
  if (altIter && calleIter) {
    let altI = altIter;
    while (altI.length > 1) {
      altI = altI.slice(0, -1);
      const r = await tryGeo(`${calleIter} ${altI}`); if (r) return r;
      const cc = acortarNombreCalle(calleIter);
      if (cc && cc !== calleIter) {
        const r2 = await tryGeo(`${cc} ${altI}`); if (r2) return r2;
      }
    }
  }

  // 4: Extracción agresiva del original
  if (p.original) {
    const [calleAg, altAg] = extraerCalleAlturaAgresivo(p.original, agresivo);
    if (calleAg && calleAg !== calleEf) {
      if (altAg) {
        const r = await tryGeo(`${calleAg} ${altAg}`); if (r) return r;
        // También probar con nombre acortado
        const calleAgCorta = acortarNombreCalle(calleAg);
        if (calleAgCorta && calleAgCorta !== calleAg) {
          const r2 = await tryGeo(`${calleAgCorta} ${altAg}`); if (r2) return r2;
        }
        let altA = altAg;
        while (altA.length > 1) {
          altA = altA.slice(0, -1);
          const r3 = await tryGeo(`${calleAg} ${altA}`); if (r3) return r3;
        }
      }
      const r = await tryGeo(calleAg); if (r?.altura) return r;
    }
  }

  // 5: Primera parte del original (antes de la coma)
  if (p.original) {
    const sinCtx = p.original.split(',')[0].trim();
    if (sinCtx !== p.dirLimpia) {
      const r = await tryGeo(sinCtx); if (r?.altura) return r;
    }
  }

  // Último recurso Georef: solo provincia. Prefiere coincidencia de ciudad;
  // si no hay, acepta cualquier resultado en la provincia (por ej. San Justo → La Matanza).
  if (provEf) {
    const candidatos = [
      calleEf && alturaEf ? `${calleEf} ${alturaEf}` : null,
      calleCorta && alturaEf ? `${calleCorta} ${alturaEf}` : null,
      calle && altura ? `${calle} ${altura}` : null,
      p.dirLimpia || null,
      p.original ? p.original.split(',')[0].trim() : null,
    ].filter((x, i, a) => x && a.indexOf(x) === i) as string[];
    const georefProv: NonNullable<Awaited<ReturnType<typeof llamarGeoref>>>[] = [];
    for (const dir of candidatos) {
      const r = await llamarGeoref(dir, provEf);
      if (r?.altura) georefProv.push(r);
    }
    const cityMatch = georefProv.find(r => !ciudadEf || matchesCiudad(r.ciudad, ciudadEf));
    if (cityMatch) return cityMatch;
  }

  // Nominatim con ciudad
  if (ciudadEf && provEf) {
    const dirNom = calleEf || calle || p.dirLimpia || '';
    if (dirNom) {
      const r = await llamarNominatim(dirNom, alturaEf || null, ciudadEf, provEf);
      if (r) return r;
    }
  }

  // Nominatim solo provincia (último recurso para nombres con typos o calles sin cobertura)
  if (provEf) {
    const dirNom = calleEf || calle || '';
    if (dirNom) {
      const r = await llamarNominatim(dirNom, alturaEf || null, '', provEf);
      if (r) return r;
    }
  }

  return null;
}

// ─── Unificación de calles (regla 13 del prompt v2) ────────────────────────────
// Mapea nombres de calle "incorrectos" a su forma canónica, con prioridad absoluta.
// El mapa se autogenera desde UNIFICACION-DE-CALLES.csv (ver gen_unif.py).
function aplicarUnificacion(calle: string): string {
  if (!calle) return calle;
  const key = calle.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  return UNIFICACION_CALLES[key] ?? calle;
}

// ─── Gemini batch parsing ──────────────────────────────────────────────────────
async function parsearConGemini(lote: { original: string; ciudad?: string; provincia?: string }[]): Promise<any[]> {
  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const gemini = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = gemini.getGenerativeModel({
    model: 'gemini-2.0-flash',
    systemInstruction: PROMPT_SISTEMA,
  });
  // Incluir ciudad/provincia como contexto: habilita validación de altura por
  // ciudad y reconstrucción de nombres truncados (reglas del prompt v2).
  const lista = lote.map((d, i) => {
    const ctx = [d.ciudad, d.provincia].filter(Boolean).join(', ');
    return ctx ? `${i + 1}. "${d.original}" (Ciudad/Provincia: ${ctx})` : `${i + 1}. "${d.original}"`;
  }).join('\n');
  const prompt = `Parseá estas ${lote.length} direcciones argentinas. Devolvé un array JSON con exactamente ${lote.length} elementos en orden.\n\n${lista}`;
  for (let intento = 0; intento < 3; intento++) {
    try {
      const resp = await model.generateContent(prompt);
      let txt = resp.response.text().trim();
      txt = txt.replace(/^```json\s*/i, '').replace(/\s*```\s*$/, '');
      const parsed = JSON.parse(txt);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      while (arr.length < lote.length) arr.push({ calle: lote[arr.length].original, altura: null, localidad: null, provincia: null, es_interseccion: false });
      return arr.slice(0, lote.length);
    } catch {
      await new Promise(r => setTimeout(r, 1000 * (intento + 1)));
    }
  }
  return lote.map(d => ({ calle: d.original, altura: null, localidad: null, provincia: null, es_interseccion: false }));
}

// ─── Proceso principal ─────────────────────────────────────────────────────────
export async function processGeocoding(
  file: File,
  opciones: { agresivo?: boolean },
  onProgress: (msg: string, progress: number, stats?: any) => void
): Promise<ResultadoGeocoding> {
  if (!GEMINI_API_KEY) {
    throw new Error('Falta la API key de Gemini. Configurá VITE_GEMINI_API_KEY en el archivo .env.');
  }
  const agresivo = !!opciones?.agresivo;
  onProgress('Leyendo archivo...', 0);
  const XLSX = await import('xlsx');
  const data = await file.arrayBuffer();
  let wb: import('xlsx').WorkBook;
  try {
    wb = XLSX.read(data);
  } catch {
    throw new Error('No se pudo leer el archivo. Verificá que sea un .CSV o .XLSX válido.');
  }
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new Error('El archivo no tiene ninguna hoja con datos.');
  const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  if (rows.length === 0) throw new Error('El archivo no contiene filas de datos.');

  const hdrs = Object.keys(rows[0] || {});
  const normalizeHdr = (h: string) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const dirKey = hdrs.find(h => ['direccion','domicilio','calle','referencia'].includes(normalizeHdr(h))) || hdrs[0];
  const provKey = hdrs.find(h => ['provincia','prov'].includes(normalizeHdr(h)));
  const locKey = hdrs.find(h => ['localidad','ciudad','barrio','loc'].includes(normalizeHdr(h)));
  const cpKey = hdrs.find(h => ['cp','codigo postal','cod postal','codigo_postal'].includes(normalizeHdr(h)));
  // Columna ID/Guía: buscar columnas cuyo nombre contenga palabras clave de ID
  const guiaKey = hdrs.find(h => {
    const n = normalizeHdr(h);
    return (
      ['guia','id','codigo','cod','ref','nro','numero'].some(k => n === k || n.startsWith(k) || n.includes(k))
    ) && h !== dirKey;
  });

  const stats = { total: rows.length, processed: 0, geolocated: 0, invalid: 0 };

  // ── Paso 1: Limpiar y preparar ────────────────────────────────────────────
  onProgress('Limpiando y preparando datos...', 2);
  const items = rows.map((row, i) => {
    const dirCruda = String(row[dirKey] ?? '').trim();
    const localidad = locKey ? String(row[locKey] ?? '').trim() : '';
    const provincia = provKey ? normalizarProvincia(String(row[provKey] ?? '')) : '';
    const cp = cpKey ? String(row[cpKey] ?? '').trim() : '';
    const dirLimpia = limpiarDireccion(dirCruda, agresivo);
    const partes = [dirLimpia, localidad, provincia, cp ? `CP:${cp}` : ''].filter(Boolean);
    return {
      rowIdx: i,
      row,
      guia: guiaKey ? String(row[guiaKey] ?? '') : '',
      dirCruda,
      dirLimpia,
      localidad,
      provincia,
      cp,
      original: partes.join(', '),
      calle: '',
      altura: null as string | null,
      esInterseccion: false,
      resultado: null as any,
    };
  }).filter(it => it.dirCruda !== '');

  // Marcar sin altura como No Valida directamente (no tiene sentido geocodificar)
  items.forEach(it => {
    const calleLimpia = it.dirLimpia.split(',')[0];
    const tieneNumeros = /\d/.test(calleLimpia); 
    if (!tieneNumeros) {
      it.resultado = null; // nos aseguramos que no tenga resultado
      // Usaremos una propiedad custom para forzar el estatus
      (it as any).forzarNoValida = true;
    }
  });

  stats.total = rows.length;

  // ── Paso 2: Parsear con Gemini en lotes ───────────────────────────────────
  onProgress('Enviando a IA para parsear...', 5);
  const lotes = [];
  for (let i = 0; i < items.length; i += BATCH_GEMINI) lotes.push(items.slice(i, i + BATCH_GEMINI));

  let lotesProcesados = 0;
  for (const lote of lotes) {
    const parsed = await parsearConGemini(lote.map((it: typeof items[0]) => ({ original: it.dirLimpia, ciudad: it.localidad, provincia: it.provincia })));
    for (let j = 0; j < lote.length; j++) {
      const p = parsed[j] || {};
      lote[j].calle = aplicarUnificacion(String(p.calle || '').trim());
      lote[j].altura = p.altura != null ? String(p.altura) : null;
      lote[j].esInterseccion = !!p.es_interseccion;
      if (p.localidad && !lote[j].localidad) lote[j].localidad = p.localidad;
      if (p.provincia && !lote[j].provincia) lote[j].provincia = normalizarProvincia(p.provincia);
    }
    lotesProcesados++;
    onProgress(`Parseando con IA... (${lotesProcesados}/${lotes.length} lotes)`, 5 + Math.round(lotesProcesados / lotes.length * 25));
  }

  // ── Paso 3: Ronda 1 — POST batch calle+altura+provincia+ciudad ───────────
  onProgress('Ronda 1: Georef batch (calle + altura + provincia + ciudad)...', 32);
  const pend1: { idx: number; c: { direccion: string; provincia?: string; departamento?: string } }[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.calle && it.altura && !it.esInterseccion) {
      pend1.push({ idx: i, c: { direccion: `${it.calle} ${it.altura}`, provincia: it.provincia || undefined, departamento: it.localidad || undefined } });
    }
  }
  for (let off = 0; off < pend1.length; off += 500) {
    const chunk = pend1.slice(off, off + 500);
    const res = await georefPostBatch(chunk.map(x => x.c));
    for (let k = 0; k < chunk.length; k++) {
      if (res[k]) items[chunk[k].idx].resultado = res[k];
    }
  }

  // ── Paso 4: Ronda 2 — batch sin provincia/ciudad (solo si no tenía ninguna) ─
  onProgress('Ronda 2: Georef batch sin restricciones...', 50);
  const pend2 = pend1.filter(x => !items[x.idx].resultado && !items[x.idx].provincia && !items[x.idx].localidad);
  for (let off = 0; off < pend2.length; off += 500) {
    const chunk = pend2.slice(off, off + 500);
    const res = await georefPostBatch(chunk.map(x => ({ direccion: x.c.direccion })));
    for (let k = 0; k < chunk.length; k++) {
      if (res[k]) items[chunk[k].idx].resultado = res[k];
    }
  }

  // ── Paso 5: Ronda 3 — batch con dirección limpia (solo parte calle) ────────
  onProgress('Ronda 3: Georef batch (dirección limpia + provincia + ciudad)...', 62);
  const pend3 = items.map((it, i) => ({ idx: i, it })).filter(x => !x.it.resultado && !x.it.esInterseccion && x.it.dirLimpia);
  for (let off = 0; off < pend3.length; off += 500) {
    const chunk = pend3.slice(off, off + 500);
    // Si Gemini ya extrajo la calle, usar calle+altura; sino usar solo la parte
    // antes de la primera coma de dirLimpia (para no enviar localidad/provincia
    // embebidas en la cadena como si fueran parte de la calle)
    const res = await georefPostBatch(chunk.map(x => {
      const it = x.it;
      const dirQuery = it.calle
        ? (it.altura ? `${it.calle} ${it.altura}` : it.calle)
        : it.dirLimpia.split(',')[0].trim();
      return { direccion: dirQuery, provincia: it.provincia || undefined, departamento: it.localidad || undefined };
    }));
    for (let k = 0; k < chunk.length; k++) {
      if (res[k]) items[chunk[k].idx].resultado = res[k];
    }
  }

  // ── Paso 6: Ronda 4 — fallback individual (5 estrategias) ────────────────
  const pendFallback = items.filter(it => !it.resultado && !it.esInterseccion && !(it as any).forzarNoValida);
  let fbDone = 0;
  for (const it of pendFallback) {
    it.resultado = await consultatGeorefFallback({
      calle: it.calle,
      altura: it.altura,
      localidad: it.localidad,
      provincia: it.provincia,
      original: it.original,
      dirLimpia: it.dirLimpia,
      provinciaExcel: it.provincia,
      ciudadExcel: it.localidad,
    }, agresivo);
    fbDone++;
    if (fbDone % 10 === 0) {
      onProgress(`Ronda 4: fallbacks individuales (${fbDone}/${pendFallback.length})...`, 70 + Math.round(fbDone / Math.max(pendFallback.length, 1) * 25));
    }
  }

  // ── Paso 7: Escribir resultados ───────────────────────────────────────────
  onProgress('Generando archivo final...', 97);
  for (const it of items) {
    const r = it.resultado;
    const dirOriginalCompleta = it.original; // muestra dirección + localidad + provincia
    if (r) {
      it.row['Dirección Original'] = dirOriginalCompleta;
      it.row['Dirección'] = r.calle || it.calle;
      it.row['Altura'] = r.altura || it.altura || '';
      it.row['Ciudad'] = r.ciudad || '';
      it.row['Provincia'] = r.provincia || '';
      it.row['Latitud'] = r.lat || '';
      it.row['Longitud'] = r.lng || '';
      it.row['Estatus'] = 'Geolocalizada';
      stats.geolocated++;
    } else {
      it.row['Dirección Original'] = dirOriginalCompleta;
      it.row['Dirección'] = it.calle || '';
      it.row['Altura'] = it.altura || '';
      it.row['Ciudad'] = '';
      it.row['Provincia'] = '';
      it.row['Latitud'] = '';
      it.row['Longitud'] = '';
      it.row['Estatus'] = (it as any).forzarNoValida ? 'No Valida' : (it.esInterseccion ? 'Intersección' : 'No Valida');
      stats.invalid++;
    }
    stats.processed++;
  }

  onProgress('Generando Excel con formato...', 97);
  const XLSXStyle = (await import('xlsx-js-style')).default;

  // ── Columnas de salida ────────────────────────────────────────────
  // Si hay columna guía, va primero; si no, la dirección original es la primera
  const tieneGuia = !!guiaKey;
  const HEADERS = [
    ...(tieneGuia ? [guiaKey!] : []),
    'Dirección Original',
    'Dirección',
    'Altura',
    'Ciudad',
    'Provincia',
    'Latitud',
    'Longitud',
    'Estatus',
  ];
  const COL_WIDTHS = [
    ...(tieneGuia ? [{ wch: 16 }] : []),
    { wch: 38 }, { wch: 30 }, { wch: 10 },
    { wch: 22 }, { wch: 22 }, { wch: 16 }, { wch: 16 }, { wch: 18 },
  ];
  const lastCol = String.fromCharCode(65 + HEADERS.length - 1); // A=65

  const STYLE_HEADER = {
    font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 11, name: 'Calibri' },
    fill: { fgColor: { rgb: '2F5496' }, patternType: 'solid' },
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
    border: { top: { style: 'thin', color: { rgb: 'D9D9D9' } }, bottom: { style: 'thin', color: { rgb: 'D9D9D9' } }, left: { style: 'thin', color: { rgb: 'D9D9D9' } }, right: { style: 'thin', color: { rgb: 'D9D9D9' } } },
  };
  const makeRowStyle = (estatus: string) => {
    const rgb = estatus === 'Geolocalizada' ? 'E2EFDA' : estatus === 'Intersección' ? 'FFF2CC' : 'FCE4EC';
    return {
      fill: { fgColor: { rgb }, patternType: 'solid' },
      border: { top: { style: 'thin', color: { rgb: 'D9D9D9' } }, bottom: { style: 'thin', color: { rgb: 'D9D9D9' } }, left: { style: 'thin', color: { rgb: 'D9D9D9' } }, right: { style: 'thin', color: { rgb: 'D9D9D9' } } },
    };
  };

  const sheetData: any[][] = [HEADERS.map(h => ({ v: h, t: 's', s: STYLE_HEADER }))];

  // Datos para el panel de resultados (mapa, últimas filas, resumen por provincia)
  const puntos: PuntoGeo[] = [];
  const conteoProvincia: Record<string, number> = {};
  const porEstatus = { geolocalizada: 0, interseccion: 0, noValida: 0 };

  for (const it of items) {
    const r = it.resultado;
    // Validar que Georef efectivamente haya devuelto una altura, sino es una geolocalización incompleta (a nivel calle)
    const tieneAlturaGeoref = r && r.altura != null && String(r.altura).trim() !== '';
    const estatus = tieneAlturaGeoref ? 'Geolocalizada' : ((it as any).forzarNoValida ? 'No Valida' : (it.esInterseccion ? 'Intersección' : 'No Valida'));
    const s = makeRowStyle(estatus);

    const calleFinal = tieneAlturaGeoref ? (r.calle || it.calle || '') : (it.calle || '');
    const alturaFinal = tieneAlturaGeoref ? (r.altura || it.altura || '') : (it.altura || '');
    const ciudadFinal = tieneAlturaGeoref ? (r.ciudad || '') : '';
    const provFinal = tieneAlturaGeoref ? (r.provincia || '') : '';
    if (tieneAlturaGeoref) {
      const lat = parseFloat(r.lat), lng = parseFloat(r.lng);
      if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
        puntos.push({ lat, lng, calle: calleFinal, altura: String(alturaFinal), ciudad: ciudadFinal, provincia: provFinal, original: it.original });
      }
      if (provFinal) conteoProvincia[provFinal] = (conteoProvincia[provFinal] || 0) + 1;
    }
    if (estatus === 'Geolocalizada') porEstatus.geolocalizada++;
    else if (estatus === 'Intersección') porEstatus.interseccion++;
    else porEstatus.noValida++;

    sheetData.push([
      ...(tieneGuia ? [{ v: it.guia, t: 's', s }] : []),
      { v: it.original, t: 's', s },
      { v: tieneAlturaGeoref ? (r.calle || it.calle || '') : (it.calle || ''), t: 's', s },
      { v: tieneAlturaGeoref ? (r.altura || it.altura || '') : (it.altura || ''), t: 's', s },
      { v: tieneAlturaGeoref ? (r.ciudad || '') : '', t: 's', s },
      { v: tieneAlturaGeoref ? (r.provincia || '') : '', t: 's', s },
      { v: tieneAlturaGeoref ? (r.lat || '') : '', t: 's', s },
      { v: tieneAlturaGeoref ? (r.lng || '') : '', t: 's', s },
      { v: estatus, t: 's', s },
    ]);
  }

  const xlsxWs = XLSXStyle.utils.aoa_to_sheet(sheetData);
  xlsxWs['!cols'] = COL_WIDTHS;
  xlsxWs['!autofilter'] = { ref: `A1:${lastCol}${items.length + 1}` };

  const xlsxWb = XLSXStyle.utils.book_new();
  XLSXStyle.utils.book_append_sheet(xlsxWb, xlsxWs, 'Direcciones Estandarizadas');

  onProgress('¡Proceso completado!', 100, stats);
  const wbout = XLSXStyle.write(xlsxWb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const porProvincia = Object.entries(conteoProvincia)
    .map(([provincia, count]) => ({ provincia, count }))
    .sort((a, b) => b.count - a.count);

  return {
    blob,
    puntos,
    porProvincia,
    porEstatus,
    stats,
  };
}
