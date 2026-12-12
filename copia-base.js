'use strict';
/* =====================================================================
   MaestrObra · COPIA DIARIA PROPIA DE LA BASE (25-10-2026, R4)
   Baja TODAS las tablas de la base (Supabase) a archivos JSON con fecha, en la carpeta de Drive
   «_copias-base», y guarda las 30 últimas. No depende del plan de Supabase: si un día se borra algo
   por error, aquí está cómo estaba cada noche.
   · La clave la lee en el momento de 2_RadarObra\config\radar.env (SUPABASE_URL y SUPABASE_SERVICE_KEY).
     No la escribe en ningún sitio, no la enseña y no la manda a nadie más que a Supabase.
   · Las tablas las descubre solas (todas las que publica la base), así que una tabla nueva entra sin tocar nada.
   · Se saltan las tablas públicas grandes del radar (se vuelven a cargar solas cada día); con --todo, también.
   · Solo LEE. Nunca escribe ni borra nada en la base.
   Uso: node copia-base.js [--todo] [--carpeta RUTA] [--guardar N]
   ===================================================================== */
const fs = require('fs'), path = require('path'), https = require('https'), http = require('http');
const aqui = __dirname, raiz = path.join(aqui, '..', '..', '..');            // …\MaestrObra
const ENV = process.env.COPIA_ENV || path.join(raiz, '2_RadarObra', 'config', 'radar.env');
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const TODO = process.argv.includes('--todo');
const DESTINO = arg('--carpeta') || path.join(raiz, '_copias-base');
const GUARDAR = Math.max(3, Number(arg('--guardar')) || 30);
// 26-10-2026 · Solo lo imprescindible (decisión de Salva): fuera las tablas del radar que salen de los datos abiertos de
// la Plataforma de Contratación y se vuelven a cargar (licitaciones, adjudicatarias, historial de empresas) y las copias
// de seguridad puntuales (tablas que acaban en _copia_AAAAMMDD). Con --todo se copia todo.
// 12-12-2026 · + radar_lista_src: la vista de la lista del radar (se recalcula sola cada 10 minutos); por lenta se cortaba por
// tiempo y la copia salía «fallada» (12-12, 03:23). No hace falta para recuperar nada. (Igual que la copia de la oficina.)
const SALTAR = TODO ? [] : ['radar_lista', 'radar_lista_src', 'radar_lista_hist', 'radar_licitaciones', 'radar_adjudicatarias', 'radar_indice',
  'radar_empresa_todas', 'radar_empresa_adj', 'radar_empresa_hist'];
const esCopiaPuntual = n => !TODO && /_copia_\d{8}$/.test(n);
// 04-12-2026 (blindaje, fase 2): las claves internas NO se copian a Drive en claro, ni con --todo. Tras una pérdida
// se vuelven a generar (ofilic_secretos desde el Panel, push_vapid con el script de avisos al móvil).
const SECRETAS = ['ofilic_secretos', 'push_vapid'];
SALTAR.push(...SECRETAS);
const PAGINA = 1000;

function leerEnv() {
  if (!fs.existsSync(ENV)) throw new Error('No encuentro ' + ENV);
  const o = {}; fs.readFileSync(ENV, 'utf8').split(/\r?\n/).forEach(l => { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, ''); });
  if (!o.SUPABASE_URL) o.SUPABASE_URL = 'https://bnuswxowodnlejkjanmt.supabase.co';   // la dirección de la base es pública (va en la web)
  if (!o.SUPABASE_SERVICE_KEY) throw new Error('En radar.env falta SUPABASE_SERVICE_KEY (Supabase → Project Settings → API keys → «secret»). Ponla tú; Claude no maneja claves.');
  return { url: o.SUPABASE_URL.replace(/\/+$/, ''), key: o.SUPABASE_SERVICE_KEY };
}
function pedir(u, key, cab) {
  return new Promise((ok, mal) => {
    const q = (u.startsWith('http:') ? http : https).get(u, { headers: Object.assign({ apikey: key, Accept: 'application/json' }, /^eyJ/.test(key) ? { Authorization: 'Bearer ' + key } : {}, cab || {}), timeout: 120000 }, r => {
      const ch = []; r.on('data', c => ch.push(c)); r.on('end', () => { const t = Buffer.concat(ch).toString('utf8'); if (r.statusCode >= 300) return mal(new Error('HTTP ' + r.statusCode + ' en ' + u.split('?')[0].split('/').pop() + ': ' + t.slice(0, 200))); try { ok(JSON.parse(t)); } catch (e) { mal(new Error('Respuesta que no es JSON en ' + u.split('?')[0])); } });
    });
    q.on('timeout', () => q.destroy(new Error('Sin respuesta en 2 minutos'))); q.on('error', mal);
  });
}
async function tablas(cfg) {
  const api = await pedir(cfg.url + '/rest/v1/', cfg.key, { Accept: 'application/openapi+json' });
  const defs = api.definitions || (api.components && api.components.schemas) || {};
  return Object.keys(defs).filter(t => !/^rpc\//.test(t)).map(t => ({ nombre: t, columnas: Object.keys((defs[t] && defs[t].properties) || {}) }));
}
async function bajar(cfg, t) {
  const orden = t.columnas.includes('id') ? '&order=id.asc' : (t.columnas.includes('created_at') ? '&order=created_at.asc' : '');
  const filas = [];
  for (let p = 0; p < 2000; p++) {
    const d = await pedir(cfg.url + '/rest/v1/' + encodeURIComponent(t.nombre) + '?select=*' + orden + '&limit=' + PAGINA + '&offset=' + (p * PAGINA), cfg.key);
    if (!Array.isArray(d)) throw new Error('La tabla ' + t.nombre + ' no ha devuelto una lista');
    filas.push(...d); if (d.length < PAGINA) break;
  }
  return filas;
}
(async () => {
  const t0 = Date.now(), cfg = leerEnv();
  const sello = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 13);
  const dir = path.join(DESTINO, sello); fs.mkdirSync(dir, { recursive: true });
  const T = (await tablas(cfg)).filter(t => !SALTAR.includes(t.nombre) && !esCopiaPuntual(t.nombre));
  const resumen = [], fallos = [];
  for (const t of T) {
    try { const f = await bajar(cfg, t); fs.writeFileSync(path.join(dir, t.nombre + '.json'), JSON.stringify(f)); resumen.push(t.nombre + ': ' + f.length + ' filas'); }
    catch (e) { fallos.push(t.nombre + ': ' + e.message); }
  }
  const txt = ['COPIA DE LA BASE · ' + new Date().toLocaleString('es-ES'), 'Tablas: ' + T.length + (SALTAR.length ? ' (solo lo imprescindible: sin las tablas del radar que se vuelven a cargar solas ni las copias puntuales _copia_AAAAMMDD)' : ''), ''].concat(resumen, fallos.length ? ['', 'NO SE HAN PODIDO COPIAR:'].concat(fallos) : [], ['', 'Tardó ' + Math.round((Date.now() - t0) / 1000) + ' s.']).join('\r\n');
  fs.writeFileSync(path.join(dir, 'LEEME.txt'), txt, 'utf8');
  // guardar las N últimas (borra solo carpetas de copias, con el formato de fecha de este script)
  const viejas = fs.readdirSync(DESTINO).filter(n => /^\d{8}_\d{4}$/.test(n)).sort();
  viejas.slice(0, Math.max(0, viejas.length - GUARDAR)).forEach(n => { try { fs.rmSync(path.join(DESTINO, n), { recursive: true, force: true }); } catch (e) {} });
  fs.writeFileSync(path.join(DESTINO, 'ULTIMA-COPIA.txt'), txt, 'utf8');
  console.log(txt);
  process.exit(fallos.length ? 1 : 0);
})().catch(e => { const m = 'LA COPIA HA FALLADO: ' + e.message; console.log(m); try { fs.mkdirSync(DESTINO, { recursive: true }); fs.writeFileSync(path.join(DESTINO, 'ULTIMA-COPIA.txt'), m + '\r\n' + new Date().toLocaleString('es-ES'), 'utf8'); } catch (x) {} process.exit(1); });
