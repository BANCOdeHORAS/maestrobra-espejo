'use strict';
// RELEVO DE OFICINA · entrega 219 (13-11-2026)
// Desde el 11-11-2026 la Plataforma de Contratación del Sector Público rechaza las lecturas que hace el servidor del radar
// («Request Rejected»), pero no las de este ordenador. Este programa baja las páginas ATOM oficiales de sindicación
// (datos abiertos publicados para su reutilización), tal cual, identificándose como RADAR-OFILIC, despacio (una página
// cada 3 s) y solo lo nuevo desde la última vez; y las deja en la tabla radar_relevo. El servidor las lee con el mismo
// lector de siempre (tarea «relevo», cada 10 minutos).
//   node 2_RadarObra\relevo\relevo-plataforma.js            → una pasada (lo hace la tarea programada «OFILIC Relevo Plataforma»)
//   node 2_RadarObra\relevo\relevo-plataforma.js probar     → solo pide la primera página de cada canal y dice qué contesta (no sube nada)
//   node 2_RadarObra\relevo\relevo-plataforma.js siempre    → lee aunque el servidor esté leyendo bien
//   node 2_RadarObra\relevo\relevo-plataforma.js documentos  → solo los documentos que ha pedido el servidor (entrega 234)
//   node 2_RadarObra\relevo\relevo-plataforma.js base        → ZIP PRIMERO (19-11-2026): sube la PORCIÓN NUEVA del fichero mensual
//        oficial del mes en curso a radar_relevo, AUNQUE el servidor lea bien, para que la ingesta edge se alimente del fichero
//        (canal en bloque que la Plataforma marca como previsto) y pagine el ATOM en vivo mucho menos. Pensado para una pasada al
//        día (tarea programada). Solo sube lo nuevo desde la última base (marca est.base por canal); si la Plataforma rechaza el
//        fichero, no insiste y se reintenta en la siguiente pasada.
//   node 2_RadarObra\relevo\relevo-plataforma.js mes 202611 [AAAA-MM-DD] [AAAA-MM-DD] → sube del fichero mensual oficial lo de esas fechas
//   node 2_RadarObra\relevo\relevo-plataforma.js historial [AAAA-MM-DD] [AAAA-MM-DD] → carga el histórico de obra (por defecto 24 meses) en radar_empresa_hist (RELEVO-HISTORIAL.bat)
// Entrega 220: la tarea programada se lanza cada hora, pero SOLO lee si el servidor está rechazado (episodio abierto en la
// base). Si el servidor lee bien, no pide nada a la Plataforma. Si el hueco pasa de 3 días, usa el fichero mensual oficial.
// Entrega 234: además, los DOCUMENTOS que el servidor no puede bajar mientras la Plataforma lo rechaza (pliegos de los estudios,
// actas de apertura y pliegos de la lectura diaria). El servidor los pide en la tabla radar_relevo_docs; este programa los baja
// (uno cada 4 s, como mucho RELEVO_MAX_DOCS por pasada, primero los de los estudios) y los deja en Storage («relevo-docs»).
// Esta parte trabaja en cada pasada aunque el servidor lea bien (si no hay nada pedido, solo hace una consulta).
// Lo bajado hace más de 3 días se borra de Storage.
// La clave la lee en el momento de 2_RadarObra\config\radar.env (SUPABASE_URL y SUPABASE_SERVICE_KEY); no la escribe ni la enseña.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), os = require('os'), crypto = require('crypto');
const aqui = __dirname, raiz = path.join(aqui, '..', '..');
const ENV = process.env.RELEVO_ENV || path.join(raiz, '2_RadarObra', 'config', 'radar.env');
const ESTADO = path.join(aqui, 'estado.json'), LOG = path.join(aqui, 'relevo.log');
const UA = 'RADAR-OFILIC/1.0 relevo-oficina (+https://ofilic.es)';
const CANALES = {
  placsp_main: 'https://contrataciondelestado.es/sindicacion/sindicacion_643/licitacionesPerfilesContratanteCompleto3.atom',
  platforms_aggregated: 'https://contrataciondelestado.es/sindicacion/sindicacion_1044/PlataformasAgregadasSinMenores.atom'
};
const MAX_PAG = Number(process.env.RELEVO_MAX_PAG || 60), PAUSA = 3000, PRIMERA_VEZ_DIAS = 3;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
// 24-11-2026 · ninguna petición puede quedarse colgada para siempre. El 23-11 la base dejó de contestar, la pasada de las
// 21:10 se quedó esperando sin fin y la tarea programada no volvió a lanzarse (no arranca otra mientras la anterior sigue viva).
// Tope: 20 minutos para el fichero mensual (ZIP) y 5 para todo lo demás; al vencer, la petición falla y la pasada termina y lo apunta.
const fetchSinTope = globalThis.fetch;
const fetch = (url, opts = {}) => fetchSinTope(url, Object.assign({ signal: AbortSignal.timeout(/\.zip(?:[?#]|$)/i.test(String(url)) ? 20 * 60000 : 5 * 60000) }, opts));
const lineas = [];
function log(t) { const l = new Date().toISOString().slice(0, 19).replace('T', ' ') + '  ' + t; lineas.push(l); console.log(t); }
function guardaLog() { try { const prev = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split(/\r?\n/).filter(Boolean) : []; fs.writeFileSync(LOG, prev.concat(lineas).slice(-800).join('\r\n') + '\r\n', 'utf8'); } catch (e) {} }
function leerEnv() {
  const o = {};
  if (!fs.existsSync(ENV)) throw new Error('No encuentro ' + ENV);
  for (const l of fs.readFileSync(ENV, 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
  if (!o.SUPABASE_URL) o.SUPABASE_URL = 'https://bnuswxowodnlejkjanmt.supabase.co'; // la dirección de la base es pública (va en la web), igual que en copia-base.js
  if (!o.SUPABASE_SERVICE_KEY) throw new Error('En radar.env falta SUPABASE_SERVICE_KEY');
  return o;
}
const esRechazo = (t) => /Request Rejected|The requested URL was rejected/i.test(String(t || '').slice(0, 4000));
const unesc = (s) => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
function pagina(xml) {
  const cab = xml.split(/<entry[\s>]/)[0];
  const sig = /<link\b(?=[^>]*rel="next")[^>]*href="([^"]+)"/.exec(cab);
  let viejo = null, nuevo = null, n = 0;
  for (const m of xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/g)) {
    n++; const u = /<updated>([^<]+)<\/updated>/.exec(m[0].split(/<(?:[\w-]+:)?ContractFolderStatus/)[0]);
    if (u) { const v = u[1].trim(); if (!viejo || v < viejo) viejo = v; if (!nuevo || v > nuevo) nuevo = v; }
  }
  return { siguiente: sig ? unesc(sig[1]) : null, viejo, nuevo, entradas: n };
}
async function bajar(url) {
  const t0 = Date.now();
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/atom+xml, application/xml' } });
  const t = await r.text();
  return { http: r.status, texto: t, ms: Date.now() - t0 };
}
async function subir(env, canal, url, xml, p) {
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/radar_relevo', {
    method: 'POST',
    headers: Object.assign({ apikey: env.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, /^eyJ/.test(env.SUPABASE_SERVICE_KEY) ? { Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY } : {}),
    body: JSON.stringify({ canal, url, xml, entradas: p.entradas, desde: p.viejo, hasta: p.nuevo, origen: p.origen || 'oficina' })
  });
  if (!r.ok) { const t = await r.text(); throw new Error('Supabase ' + r.status + ': ' + t.slice(0, 200) + (r.status === 404 ? ' (¿falta ejecutar SQL-88?)' : '')); }
}

// ---------- 234 · documentos pedidos por el servidor ----------
const MAX_DOCS = Number(process.env.RELEVO_MAX_DOCS || 30), PAUSA_DOC = 4000, MAX_PDF = 25 * 1024 * 1024;
function cab(env, extra) { return Object.assign({ apikey: env.SUPABASE_SERVICE_KEY }, /^eyJ/.test(env.SUPABASE_SERVICE_KEY) ? { Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY } : {}, extra || {}); }
async function patchDoc(env, url, cambios) {
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/radar_relevo_docs?url=eq.' + encodeURIComponent(url), { method: 'PATCH', headers: cab(env, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify(cambios) });
  if (!r.ok) throw new Error('Supabase ' + r.status + ' al apuntar un documento');
}
async function subirStorage(env, ruta, buf, tipo) {
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/relevo-docs/' + ruta, { method: 'POST', headers: cab(env, { 'Content-Type': tipo, 'x-upsert': 'true' }), body: buf });
  if (!r.ok) { const t = await r.text(); throw new Error('Storage ' + r.status + ': ' + t.slice(0, 160)); }
}
async function borrarStorage(env, rutas) {
  if (!rutas.length) return;
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/relevo-docs', { method: 'DELETE', headers: cab(env, { 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: rutas }) });
  if (!r.ok) throw new Error('Storage ' + r.status + ' al borrar');
}
// 09-12-2026 · en GitHub (RELEVO_CHROME=1) los documentos se piden con Chrome de verdad, como el plan B: la Plataforma
// rechaza las peticiones sueltas desde esas máquinas, pero no a un navegador normal. En la oficina sigue como siempre.
let chromePg = null;
async function chrome() {
  if (chromePg) return chromePg;
  const { chromium } = require('playwright');
  const nav = await chromium.launch({ channel: 'chrome', headless: false, args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'] });
  const ctx = await nav.newContext({ locale: 'es-ES', viewport: { width: 1280, height: 900 } });
  chromePg = await ctx.newPage();
  await chromePg.goto('https://contrataciondelestado.es/wps/portal/licitaciones', { waitUntil: 'domcontentloaded', timeout: 90000 }); await espera(5000);
  return chromePg;
}
async function bajarDocChrome(url, motivo) {
  const pg = await chrome();
  let buf;
  if (motivo === 'detalle') { const r = await pg.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 }); await espera(2000); buf = Buffer.from(await pg.content(), 'utf8'); if (esRechazo(buf.slice(0, 4000).toString('latin1'))) return { rechazo: true }; if (r && r.status() !== 200) return { error: 'HTTP ' + r.status() }; return { buf, tipo: 'text/html' }; }
  let r = await pg.request.get(url, { timeout: 120000 }); buf = Buffer.from(await r.body());
  const ini = buf.slice(0, 4000).toString('latin1');
  if (esRechazo(ini)) return { rechazo: true };
  if (r.status() !== 200) return { error: 'HTTP ' + r.status() };
  if (buf.slice(0, 4).toString('latin1') !== '%PDF' && /<html/i.test(ini.slice(0, 2000))) {
    const l = /href="([^"]+?(?:\.pdf|download|descarga|GetDocument)[^"]*)"/i.exec(buf.toString('utf8'));
    if (!l) return { error: 'la plataforma enlaza a una página sin PDF' };
    await espera(PAUSA_DOC);
    r = await pg.request.get(new URL(l[1].replace(/&amp;/g, '&'), url).toString(), { timeout: 120000 }); buf = Buffer.from(await r.body());
    if (esRechazo(buf.slice(0, 4000).toString('latin1'))) return { rechazo: true };
  }
  if (buf.slice(0, 4).toString('latin1') !== '%PDF') return { error: 'no es un PDF' };
  if (buf.length > MAX_PDF) return { error: 'supera 25 MB' };
  return { buf, tipo: 'application/pdf' };
}
async function bajarDoc(url, motivo) {
  if (process.env.RELEVO_CHROME) return bajarDocChrome(url, motivo);
  const r = await fetch(url,{ headers: { 'User-Agent': UA, Accept: motivo === 'detalle' ? 'text/html' : 'application/pdf, */*' }, redirect: 'follow' });
  let buf = Buffer.from(await r.arrayBuffer());
  const ini = buf.slice(0, 4000).toString('latin1');
  if (esRechazo(ini)) return { rechazo: true };
  if (r.status !== 200) return { error: 'HTTP ' + r.status };
  if (motivo === 'detalle') return { buf, tipo: 'text/html' };
  if (buf.slice(0, 4).toString('latin1') !== '%PDF' && /<html/i.test(ini.slice(0, 2000))) { // como el servidor: la página enlaza al PDF
    const l = /href="([^"]+?(?:\.pdf|download|descarga|GetDocument)[^"]*)"/i.exec(buf.toString('utf8'));
    if (!l) return { error: 'la plataforma enlaza a una página sin PDF' };
    await espera(PAUSA_DOC);
    const r2 = await fetch(new URL(l[1].replace(/&amp;/g, '&'), url).toString(), { headers: { 'User-Agent': UA } });
    buf = Buffer.from(await r2.arrayBuffer());
    if (esRechazo(buf.slice(0, 4000).toString('latin1'))) return { rechazo: true };
  }
  if (buf.slice(0, 4).toString('latin1') !== '%PDF') return { error: 'no es un PDF' };
  if (buf.length > MAX_PDF) return { error: 'supera 25 MB' };
  return { buf, tipo: 'application/pdf' };
}
async function documentos(env, soloDetalle) {
  let filas = [];
  // 25-11-2026 · con la nube trabajando, los PDF los baja ella; la oficina solo las fichas HTML («detalle»), que la nube no puede
  try { filas = await rest(env, 'radar_relevo_docs?select=url,motivo,intentos&estado=eq.pendiente&intentos=lt.3' + (soloDetalle ? '&motivo=eq.detalle' : '') + '&order=prioridad.asc,pedido.asc&limit=' + (soloDetalle ? 10 : MAX_DOCS)); }
  catch (e) { log('  documentos: ' + e.message + ' (¿falta la tabla radar_relevo_docs?)'); return { hechos: 0 }; }
  let hechos = 0, fallos = 0;
  for (const f of filas) {
    let b;
    try { b = await bajarDoc(f.url, f.motivo); } catch (e) { b = { error: 'sin conexión (' + e.message + ')' }; }
    if (b.rechazo) { log('  documentos: la Plataforma RECHAZA también desde la oficina. Se para.'); return { hechos, rechazo: true }; }
    if (b.error) {
      fallos++;
      await patchDoc(env, f.url, { intentos: (f.intentos || 0) + 1, error: b.error, estado: (f.intentos || 0) + 1 >= 3 ? 'error' : 'pendiente' });
    } else {
      const ruta = crypto.createHash('sha1').update(f.url).digest('hex') + (b.tipo === 'text/html' ? '.html' : '.pdf');
      await subirStorage(env, ruta, b.buf, b.tipo);
      await patchDoc(env, f.url, { estado: 'hecho', hecho: new Date().toISOString(), ruta, bytes: b.buf.length, tipo: b.tipo, error: null });
      hechos++;
    }
    await espera(PAUSA_DOC);
  }
  // limpieza: lo bajado hace más de 3 días se quita de Storage (si el servidor lo vuelve a necesitar, lo pide otra vez)
  try {
    const viejos = await rest(env, 'radar_relevo_docs?select=url,ruta&estado=eq.hecho&hecho=lt.' + encodeURIComponent(new Date(Date.now() - 3 * 864e5).toISOString()) + '&limit=200');
    if (viejos.length) { await borrarStorage(env, viejos.map((v) => v.ruta).filter(Boolean)); for (const v of viejos) await patchDoc(env, v.url, { estado: 'caducado', ruta: null }); }
  } catch (e) { log('  documentos: limpieza · ' + e.message); }
  if (filas.length) log(`  documentos: ${hechos} traídos${fallos ? ' · ' + fallos + ' sin poder' : ''} de ${filas.length} pedidos.`);
  return { hechos };
}

async function rest(env, ruta) {
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/' + ruta, { headers: Object.assign({ apikey: env.SUPABASE_SERVICE_KEY }, /^eyJ/.test(env.SUPABASE_SERVICE_KEY) ? { Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY } : {}) });
  if (!r.ok) throw new Error('Supabase ' + r.status + ' al leer ' + ruta.split('?')[0]);
  return r.json();
}
// ¿Está el servidor rechazado? (pausa común o episodio abierto, entrega 220)
async function estadoServidor(env) {
  const filas = await rest(env, 'radar_trabajos?select=clave,estado&clave=in.(placsp:pausa,pliegos_pausa,placsp:episodio)');
  const m = Object.fromEntries(filas.map((f) => [f.clave, f.estado || {}]));
  const ahora = Date.now(), ep = m['placsp:episodio'];
  const pausa = [m['placsp:pausa'], m['pliegos_pausa']].some((x) => x && x.hasta && Date.parse(x.hasta) > ahora);
  const abierto = !!(ep && ep.desde && !ep.recuperado);
  return { rechazado: pausa || abierto, desde: abierto ? ep.desde : (pausa ? new Date(ahora - 6 * 36e5).toISOString() : null) };
}
// ---------- fichero mensual oficial (ZIP) ----------
const ZIPS = {
  placsp_main: (m) => `https://contrataciondelestado.es/sindicacion/sindicacion_643/licitacionesPerfilesContratanteCompleto3_${m}.zip`,
  platforms_aggregated: (m) => `https://contrataciondelestado.es/sindicacion/sindicacion_1044/PlataformasAgregadasSinMenores_${m}.zip`
};
// 09-12-2026 · los ficheros mensuales antiguos son grandes y desde GitHub bajan despacio: se escriben a disco según llegan
// (sin cargarlos en memoria) y con un tope propio (RELEVO_ZIP_MIN, 20 min por defecto; en GitHub 50).
async function bajarAFichero(url, destino) {
  const min = Number(process.env.RELEVO_ZIP_MIN || 20);
  const r = await fetchSinTope(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(min * 60000) });
  if (r.status !== 200) return { http: r.status };
  const { Readable } = require('stream'), { pipeline } = require('stream/promises');
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(destino));
  const fd = fs.openSync(destino, 'r'), ini = Buffer.alloc(4000), n = fs.readSync(fd, ini, 0, 4000, 0); fs.closeSync(fd);
  if (esRechazo(ini.slice(0, n).toString('latin1'))) { try { fs.unlinkSync(destino); } catch (e) {} return { http: r.status, rechazo: true }; }
  return { http: 200, bytes: fs.statSync(destino).size };
}
function* entradasZip(fichero) {
  const fd = fs.openSync(fichero, 'r'), tam = fs.fstatSync(fd).size;
  const cola = Buffer.alloc(Math.min(tam, 66000)); fs.readSync(fd, cola, 0, cola.length, tam - cola.length);
  const i = cola.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (i < 0) { fs.closeSync(fd); throw new Error('no es un ZIP'); }
  const n = cola.readUInt16LE(i + 10), tamCd = cola.readUInt32LE(i + 12), offCd = cola.readUInt32LE(i + 16);
  const cd = Buffer.alloc(tamCd); fs.readSync(fd, cd, 0, tamCd, offCd);
  let p = 0;
  for (let k = 0; k < n; k++) {
    const metodo = cd.readUInt16LE(p + 10), comp = cd.readUInt32LE(p + 20), ln = cd.readUInt16LE(p + 28), le = cd.readUInt16LE(p + 30), lc = cd.readUInt16LE(p + 32), offLoc = cd.readUInt32LE(p + 42);
    const nombre = cd.slice(p + 46, p + 46 + ln).toString('utf8'); p += 46 + ln + le + lc;
    if (!/\.atom$/i.test(nombre)) continue;
    const cab = Buffer.alloc(30); fs.readSync(fd, cab, 0, 30, offLoc);
    const datos = Buffer.alloc(comp); fs.readSync(fd, datos, 0, comp, offLoc + 30 + cab.readUInt16LE(26) + cab.readUInt16LE(28));
    yield { nombre, texto: (metodo === 8 ? zlib.inflateRawSync(datos) : datos).toString('utf8') };
  }
  fs.closeSync(fd);
}
async function desdeZip(env, canal, mes, desde, hasta) {
  const tmp = path.join(os.tmpdir(), `relevo-${canal}-${mes}.zip`);
  log(`  ${canal}: bajando el fichero mensual oficial ${mes}…`);
  const b = await bajarAFichero(ZIPS[canal](mes), tmp);
  if (b.rechazo) { log(`  ${canal}: la Plataforma rechaza también el fichero mensual.`); return { rechazo: true, subidas: 0 }; }
  if (b.http !== 200) { log(`  ${canal}: no hay fichero mensual ${mes} (HTTP ${b.http}).`); return { falta: true, subidas: 0 }; }
  let subidas = 0, vistas = 0, tope = null;
  if (hasta && hasta.length === 10) hasta += 'T23:59:59';
  try {
    for (const e of entradasZip(tmp)) {
      vistas++; const p = pagina(e.texto);
      if (!p.nuevo || (desde && p.nuevo < desde) || (hasta && p.viejo && p.viejo > hasta)) continue;
      p.origen = 'oficina-zip'; if (!tope || p.nuevo > tope) tope = p.nuevo;
      if (env) { await subir(env, canal, ZIPS[canal](mes) + '#' + e.nombre, e.texto, p); subidas++; log(`  ${canal}: ${e.nombre} · ${p.entradas} anuncios · de ${p.viejo} a ${p.nuevo}`); }
      else subidas++;
    }
  } finally { try { fs.unlinkSync(tmp); } catch (x) {} }
  log(`  ${canal}: fichero ${mes} · ${vistas} páginas dentro · ${subidas} en el hueco`);
  return { subidas, tope };
}
const mesesEntre = (a, b) => { const out = []; let d = new Date(a.slice(0, 7) + '-01T00:00:00Z'); const fin = new Date(b.slice(0, 7) + '-01T00:00:00Z'); while (d <= fin) { out.push(d.toISOString().slice(0, 7).replace('-', '')); d.setUTCMonth(d.getUTCMonth() + 1); } return out; };

// ---------- histórico de obra (hasta 24 meses) para la ficha de empresa ----------
// Baja los ficheros mensuales oficiales (643 + 1044) y manda cada página a la función
// «radar-historial», que la lee y carga SOLO las adjudicaciones de obra en radar_empresa_hist
// (nunca en el radar en vivo). No se almacena el XML: se envía, se lee y se olvida.
async function cargaHistPagina(env, fuente, mes, xml) {
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/functions/v1/radar-historial', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY, apikey: env.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fuente, mes, xml })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('radar-historial ' + r.status + ': ' + (j.error || JSON.stringify(j)).toString().slice(0, 200));
  return j.filas || 0;
}
async function refrescarHist(env) {
  await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/functions/v1/radar-historial', {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY, apikey: env.SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refrescar: true })
  }).catch(() => {});
}
async function historialDeMes(env, canal, mes, desde, hasta, cargados) {
  if (cargados && cargados.has(canal + '|' + mes)) { log(`  ${canal} ${mes}: ya estaba cargado, se salta`); return { paginas: 0, filas: 0, saltado: true }; }
  const tmp = path.join(os.tmpdir(), `relevohist-${canal}-${mes}.zip`);
  let b;
  try { b = await bajarAFichero(ZIPS[canal](mes), tmp); }
  catch (x) { try { fs.unlinkSync(tmp); } catch (y) {} log(`  ${canal} ${mes}: no se pudo bajar el fichero mensual (${x.message}); se reintenta otro día.`); return { paginas: 0, filas: 0, fallo: true }; }
  if (b.rechazo) { log(`  ${canal} ${mes}: la Plataforma rechaza el fichero mensual.`); return { paginas: 0, filas: 0, rechazo: true }; }
  if (b.http !== 200) { log(`  ${canal} ${mes}: no hay fichero mensual (HTTP ${b.http}).`); return { paginas: 0, filas: 0 }; }
  const hastaT = (hasta && hasta.length === 10) ? hasta + 'T23:59:59' : hasta;
  let paginas = 0, filas = 0;
  try {
    for (const e of entradasZip(tmp)) {
      const p = pagina(e.texto);
      if (!p.nuevo || (desde && p.nuevo < desde) || (hastaT && p.viejo && p.viejo > hastaT)) continue;
      try { filas += await cargaHistPagina(env, canal, mes, e.texto); paginas++; }
      catch (x) { log(`  ${canal} ${mes}: una página no se pudo cargar (${x.message})`); }
      await espera(250);
    }
  } finally { try { fs.unlinkSync(tmp); } catch (x) {} }
  log(`  ${canal} ${mes}: ${paginas} páginas · ${filas} adjudicaciones de obra`);
  return { paginas, filas };
}

// ZIP PRIMERO · sube la porción NUEVA del fichero mensual oficial del mes en curso a radar_relevo (lo consume la ingesta edge).
async function subirBaseMensual(env, est) {
  const mes = new Date().toISOString().slice(0, 7).replace('-', '');
  est.base = est.base || {};
  let total = 0, rech = false;
  log('  base mensual (' + mes + '): subiendo a radar_relevo lo nuevo del fichero oficial…');
  for (const canal of Object.keys(CANALES)) {
    const desde = est.base[canal] || new Date(Date.now() - PRIMERA_VEZ_DIAS * 864e5).toISOString();
    const z = await desdeZip(env, canal, mes, desde, null);
    if (z.rechazo) { rech = true; log('  ' + canal + ': la Plataforma rechaza el fichero mensual; se reintenta en la próxima pasada.'); continue; }
    if (z.falta) { log('  ' + canal + ': aún no hay fichero mensual de ' + mes + '.'); continue; }
    total += z.subidas || 0;
    if (z.tope) est.base[canal] = z.tope;
  }
  return { total, rech };
}

async function main() {
  const modo = process.argv[2] || '', probar = modo === 'probar';
  log('== Relevo de oficina ' + (modo ? '(' + modo + ')' : '') + ' ==');
  const env = probar ? null : leerEnv();
  // 24-11-2026 · latido para el vigía de OFILIC (SQL-99): «la oficina sigue viva», haya o no algo que subir. Si falla, sigue.
  // 24-11-2026 · Navarra no deja entrar al servidor de Supabase (la conexión se queda colgada): la oficina le deja una copia
  // de su CSV de datos abiertos en el almacén, y radar-ingesta (?tarea=alternativas) la lee de ahí. Antes de la base mensual,
  // que puede tardar 20 minutos.
  // 25-11-2026 · RELEVO EN LA NUBE (Worker «ofilic-relevo», cada hora): si ha trabajado en la última hora y cuarto sin que
  // la Plataforma lo rechace, ya trae él las páginas ATOM, los pliegos en PDF y Navarra. La oficina solo hace lo que la
  // nube no puede: el fichero mensual (ZIP) y las fichas HTML («detalle»), y los documentos que queden.
  let nube = false;
  if (env && modo !== 'siempre') {
    try {
      const f = await rest(env, 'radar_trabajos?select=estado,updated_at&clave=eq.relevo:nube');
      const e = f[0] && f[0].estado || {}, errs = (e.resumen && e.resumen.errores) || [];
      nube = !!(f[0] && Date.now() - Date.parse(f[0].updated_at) < 75 * 60000 && !errs.some((x) => /rechaza/i.test(x)));   // la nube pasa una vez por hora
      if (nube) log('  La nube (Cloudflare) está haciendo el relevo: la oficina no pide páginas ATOM ni Navarra.');
    } catch (e) {}
  }
  // 09-12-2026 · SIN DEPENDER DEL PC: el mismo programa corre cada hora en GitHub (flujo «Relevo», repositorio maestrobra-espejo).
  // Si GitHub ha pasado bien en la última hora y cuarto, la oficina no hace nada; si GitHub falla o lo rechazan, la oficina sigue de respaldo.
  if (env && !process.env.GITHUB_ACTIONS && modo === '') {
    try {
      const g = await rest(env, 'radar_trabajos?select=estado,updated_at&clave=eq.relevo:github');
      const fresco = g[0] && Date.now() - Date.parse(g[0].updated_at) < 75 * 60000 && g[0].estado;
      if (fresco && g[0].estado.codigo === 0) { log('  El relevo lo hace GitHub (sin depender de este PC): la oficina queda de respaldo y no pide nada.'); guardaLog(); process.exit(0); }
      if (fresco && g[0].estado.codigo === 3) {   // GitHub hace el fichero y las páginas, pero le rechazan los documentos: la oficina solo trae documentos
        const d = await documentos(env, nube); log('== fin · GitHub hace el relevo; la oficina solo documentos · ' + d.hechos + ' =='); guardaLog(); process.exit(0);
      }
    } catch (e) {}
  }
  if (env && !nube && (modo === '' || modo === 'siempre')) {
    try {
      const r = await fetch('https://datosabiertos.navarra.es/dataset/9299f0a6-755b-480c-b97a-78a51582db77/resource/dda1af7c-0dcd-4992-9852-ded6b1e7625d/download/contrataciones_anuncios.csv', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      await subirStorage(env, 'alternativas/navarra.csv', buf, 'text/csv');
      log('  Navarra: copia del CSV de datos abiertos para el servidor (' + Math.round(buf.length / 1024) + ' kB).');
    } catch (e) { log('  Navarra: no se pudo copiar el CSV (' + (e.message || e) + ').'); }
  }
  if (env) { try { await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/radar_trabajos', { method: 'POST', headers: cab(env, { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify({ clave: 'relevo:latido', estado: { equipo: os.hostname(), modo: modo || 'normal', inicio: new Date().toISOString() }, updated_at: new Date().toISOString() }) }); } catch (e) { log('  latido: ' + (e.message || e)); } }
  if (modo === 'mes') {
    const mes = process.argv[3], d = process.argv[4] || null, h = process.argv[5] || null; let n = 0;
    for (const canal of Object.keys(CANALES)) n += (await desdeZip(env, canal, mes, d, h)).subidas;
    log(`== fin · ${n} páginas subidas del fichero mensual ==`); guardaLog(); process.exit(0);
  }
  if (modo === 'historial') {
    const hoy = new Date();
    const d24 = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 23, 1)).toISOString().slice(0, 10); // 24 meses vista (mes en curso + 23 atrás)
    const desde = process.argv[3] || d24, hasta = process.argv[4] || hoy.toISOString().slice(0, 10);
    // los meses ya cargados no se vuelven a bajar: así el reintento de madrugada es rápido y deja de trabajar cuando está completo.
    let cargados = new Set();
    try { const ya = await rest(env, 'radar_hist_meses?select=fuente,mes'); cargados = new Set((ya || []).map((x) => x.fuente + '|' + x.mes)); } catch (e) {}
    log(`  histórico de obra para la ficha de empresa: de ${desde} a ${hasta} (sindicaciones 643 y 1044) · ${cargados.size} meses ya cargados`);
    let paginas = 0, filas = 0, saltados = 0, rech = false, hechos = 0;
    const maxMeses = Number(process.env.RELEVO_HIST_MAX || 99);   // 09-12-2026 · en GitHub, pocos meses por día (los grandes tardan)
    for (const canal of Object.keys(CANALES)) {
      for (const mes of mesesEntre(desde, hasta)) {
        if (hechos >= maxMeses) break;
        const r = await historialDeMes(env, canal, mes, desde, hasta, cargados); paginas += r.paginas; filas += r.filas;
        if (r.saltado) saltados++; else hechos++;
        if (r.rechazo) { rech = true; break; }
      }
      if (rech || hechos >= maxMeses) break;
    }
    if (hechos >= maxMeses) log(`  tope de ${maxMeses} meses por pasada: el resto, en las próximas.`);
    if (filas) await refrescarHist(env);
    log(`== fin · histórico · ${paginas} páginas · ${filas} adjudicaciones · ${saltados} meses ya estaban${rech ? ' · la Plataforma rechazó: se reintenta en la próxima pasada' : ''} ==`); guardaLog(); process.exit(0);
  }
  let est = {}; try { est = JSON.parse(fs.readFileSync(ESTADO, 'utf8')); } catch (e) {}
  if (modo === 'base') {
    const r = await subirBaseMensual(env, est);
    try { fs.writeFileSync(ESTADO, JSON.stringify(est, null, 1), 'utf8'); } catch (e) {}
    log('== fin · base mensual · ' + r.total + ' páginas nuevas a radar_relevo' + (r.rech ? ' · rechazo (se reintenta)' : '') + ' ==');
    guardaLog();
    process.exit(r.rech && !r.total ? 2 : 0);
  }
  // ZIP PRIMERO AUTOMÁTICO (19-11-2026): una vez al día, el pase normal (tarea programada, sin argumentos) sube la base
  // mensual AUNQUE el servidor lea bien, para que la ingesta edge se alimente del fichero oficial y pagine el ATOM en vivo
  // mucho menos. Gateado por fecha (est.baseDia): solo la primera pasada del día la lanza; las demás no tocan la Plataforma.
  if (!probar && modo === '') {
    const hoy = new Date().toISOString().slice(0, 10);
    if ((est.baseDia || '') !== hoy) {
      try { await subirBaseMensual(env, est); est.baseDia = hoy; fs.writeFileSync(ESTADO, JSON.stringify(est, null, 1), 'utf8'); }
      catch (e) { log('  base mensual (automática): ' + (e.message || e)); }
    }
  }
  let inicioEpisodio = null, docs = { hechos: 0 };
  if (!probar) docs = await documentos(env, nube); // 234: lo que el servidor ha pedido, en cada pasada
  if (modo === 'documentos') { log('== fin · ' + docs.hechos + ' documentos =='); guardaLog(); process.exit(docs.rechazo && !docs.hechos ? 2 : 0); }
  if (nube) { log('== fin · la nube lee la Plataforma · ' + docs.hechos + ' documentos =='); guardaLog(); process.exit(docs.rechazo ? 3 : 0); }
  if (!probar && modo !== 'siempre') {
    const s = await estadoServidor(env);
    if (!s.rechazado) { log('  El servidor lee bien la Plataforma: el relevo no pide nada.'); guardaLog(); process.exit(docs.rechazo ? 3 : 0); }
    inicioEpisodio = s.desde; log('  El servidor está rechazado desde ' + s.desde + ': el relevo lee.');
  }
  let rechazos = 0, subidas = 0;
  for (const [canal, url0] of Object.entries(CANALES)) {
    let marca = est[canal] && est[canal].hasta || new Date(Date.now() - PRIMERA_VEZ_DIAS * 864e5).toISOString();
    if (inicioEpisodio) { const ini = new Date(Date.parse(inicioEpisodio) - 6 * 36e5).toISOString(); if (!(est[canal] && est[canal].hasta) || Date.parse(marca) < Date.parse(ini)) marca = ini; } // desde el inicio del rechazo, salvo lo que el relevo ya subió
    if (!probar && Date.now() - Date.parse(marca) > 3 * 864e5) { // hueco largo: fichero mensual oficial (una descarga en vez de cientos de páginas)
      let n = 0, tope = null, rech = false;
      for (const mes of mesesEntre(marca, new Date().toISOString())) { const z = await desdeZip(env, canal, mes, marca, null); n += z.subidas; if (z.tope && (!tope || z.tope > tope)) tope = z.tope; if (z.rechazo) { rech = true; break; } }
      subidas += n;
      if (rech) { rechazos++; continue; }
      if (tope) { marca = tope; est[canal] = { hasta: tope, ultima: new Date().toISOString(), zip: true }; }
      log(`  ${canal}: lo más reciente, página a página desde ${marca}.`);
    }
    let url = url0, k = 0, nuevoTope = null;
    while (url && k < (probar ? 1 : MAX_PAG)) {
      let b;
      try { b = await bajar(url); } catch (e) { log(`  ${canal}: sin conexión (${e.message})`); break; }
      if (esRechazo(b.texto)) { rechazos++; log(`  ${canal}: la Plataforma RECHAZA también desde la oficina (HTTP ${b.http}). Se para.`); break; }
      if (b.http !== 200 || !/<feed[\s>]/.test(b.texto.slice(0, 4000))) { log(`  ${canal}: respuesta rara (HTTP ${b.http}, ${b.texto.length} bytes). Se para.`); break; }
      const p = pagina(b.texto); k++;
      if (!nuevoTope) nuevoTope = p.nuevo;
      if (probar) { log(`  ${canal}: OK HTTP 200 · ${p.entradas} anuncios · ${Math.round(b.texto.length / 1024)} kB · ${b.ms} ms · de ${p.viejo} a ${p.nuevo}`); break; }
      await subir(env, canal, url, b.texto, p); subidas++;
      log(`  ${canal}: página ${k} · ${p.entradas} anuncios · de ${p.viejo} a ${p.nuevo}`);
      if (!p.siguiente || (p.viejo && p.viejo <= marca)) break;
      url = p.siguiente; await espera(PAUSA);
    }
    if (!probar && nuevoTope && k) est[canal] = { hasta: nuevoTope, ultima: new Date().toISOString(), paginas: k };
  }
  if (!probar) fs.writeFileSync(ESTADO, JSON.stringify(est, null, 1), 'utf8');
  log(`== fin · ${subidas} páginas subidas${rechazos ? ' · ' + rechazos + ' rechazos' : ''} ==`);
  guardaLog();
  process.exit(rechazos && !subidas ? 2 : (docs.rechazo ? 3 : 0));
}
main().catch((e) => { log('ERROR: ' + e.message); guardaLog(); process.exit(1); });
