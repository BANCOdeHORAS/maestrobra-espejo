'use strict';
/* =====================================================================
   OFILIC · RELEVO POR LA WEB · PLAN B de la Plataforma del Estado (09-12-2026)
   Cuando el fichero oficial de datos abiertos (sindicación 643) se congela —como del 30-11 al …-12-2026—, las licitaciones
   siguen saliendo en la WEB de la Plataforma. Este programa las lee desde la oficina, con tacto, y las entrega a la base por
   el mismo camino que el fichero (tabla radar_relevo, canal placsp_main): misma clave (órgano + expediente), así que cuando
   el fichero vuelva no hay duplicados: la versión oficial simplemente pisa a esta.
   · Navegador de verdad (Chrome instalado, ventana normal): el modo «sin ventana» lo rechaza la Plataforma.
   · Pausas largas y al azar; tope de fichas por pasada; si la Plataforma rechaza algo, se para y lo apunta.
   · Solo pide la ficha de las licitaciones que NO tenemos ya por el fichero oficial.
   Uso:
     node relevo-web.js --vigilante            → solo actúa si el fichero oficial lleva más de 30 h sin moverse (lo lanza el recadero)
     node relevo-web.js --forzar [--desde=30-11-2026] [--tipos=3] [--estados=PUB,PRE] [--max=120]
     node relevo-web.js --verificar            → 2 fichas de prueba: calcula la clave y NO sube nada
   Resultado: relevo\ultimo-relevo-web.txt · estado en relevo\estado-web.json · resumen en la base (radar_trabajos «placsp:web»)
   ===================================================================== */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const AQUI = __dirname, MO = path.join(AQUI, '..', '..');
const ENVF = path.join(AQUI, '..', 'config', 'radar.env');
const SB = 'https://bnuswxowodnlejkjanmt.supabase.co';
const HEAD643 = 'https://contrataciondelestado.es/sindicacion/sindicacion_643/licitacionesPerfilesContratanteCompleto3.atom';
const INFORME = path.join(AQUI, 'ultimo-relevo-web.txt'), ESTADO = path.join(AQUI, 'estado-web.json');
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=').slice(1).join('=') : d; };
const tiene = k => process.argv.includes('--' + k);
const L = ['RELEVO WEB (plan B) · ' + new Date().toLocaleString('es-ES')];
const log = t => { L.push(t); console.log(t); try { fs.writeFileSync(INFORME, L.join('\r\n'), 'utf8'); } catch (e) {} };
const esp = ms => new Promise(r => setTimeout(r, ms));
const azar = (a, b) => esp(a + Math.random() * (b - a));
const env = {}; try { fs.readFileSync(ENVF, 'utf8').split(/\r?\n/).forEach(l => { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const K = env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_KEY || '';   // oficina: radar.env · nube (GitHub): secreto
const cab = (x = {}) => Object.assign({ apikey: K, 'Content-Type': 'application/json' }, /^eyJ/.test(K) ? { Authorization: 'Bearer ' + K } : {}, x);
const leerEstado = () => { try { return JSON.parse(fs.readFileSync(ESTADO, 'utf8')); } catch (e) { return { hechos: {} }; } };
const guardarEstado = s => fs.writeFileSync(ESTADO, JSON.stringify(s));
const ESTADOS_TXT = { 'Anuncio Previo': 'PRE', 'Publicada': 'PUB', 'Evaluación Previa': 'EV', 'Evaluación': 'EV', 'Adjudicada': 'ADJ', 'Parcialmente Adjudicada': 'ADJ', 'Adjudicación Provisional': 'ADJ', 'Resuelta': 'RES', 'Parcialmente Resuelta': 'RES', 'Desistida': 'ANUL', 'Anulada': 'ANUL' };
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const RECHAZO = /Request Rejected|The requested URL was rejected|support ID/i;

async function apuntar(estado) {   // resumen en la base para el vigía y el Panel
  try { await fetch(SB + '/rest/v1/radar_trabajos?on_conflict=clave', { method: 'POST', headers: cab({ Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify({ clave: 'placsp:web', estado, updated_at: new Date().toISOString() }) }); } catch (e) {}
}

// ---- ¿Está congelado el fichero oficial? (una sola petición, la misma que hace el relevo de siempre)
async function cabeceraOficial() {
  // la Plataforma corta las peticiones HEAD: se pide el principio del fichero (2 KB) y se mira su fecha
  const r = await fetch(HEAD643, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', Range: 'bytes=0-2000' }, signal: AbortSignal.timeout(60000) });
  const lm = r.headers.get('last-modified'); try { await r.arrayBuffer(); } catch (e) {} return lm ? new Date(lm) : null;
}

// ---- De la ficha web + el XML del anuncio (CODICE) a una entrada como las del fichero oficial
function entradaDesde(fila, notice, docs) {
  const raiz = /<(\w+)\b[^>]*xmlns=[^>]*>([\s\S]*)<\/\1>\s*$/.exec(notice.trim());
  if (!raiz) return null;
  let cuerpo = raiz[2];
  const folder = (/<cbc:ContractFolderID>([^<]+)<\/cbc:ContractFolderID>/.exec(cuerpo) || [])[1];
  if (!folder) return null;
  const fecha = (/<cbc:IssueDate>([^<]+)<\/cbc:IssueDate>/.exec(cuerpo) || [])[1] || '';
  const hora = (/<cbc:IssueTime>([^<]+)<\/cbc:IssueTime>/.exec(cuerpo) || [])[1] || '00:00:00';
  const updated = (fecha.slice(0, 10) || new Date().toISOString().slice(0, 10)) + 'T' + hora.slice(0, 8) + '+01:00';
  // fuera la cabecera del documento (ID, UUID, fechas, firma) y el órgano pasa a «LocatedContractingParty» como en el fichero
  cuerpo = cuerpo.replace(/<ext:UBLExtensions>[\s\S]*?<\/ext:UBLExtensions>/, '')
    .replace(/^[\s\S]*?(?=<cac:ContractingParty[\s>])/, '')
    .replace(/<cac:ContractingParty(\s[^>]*)?>/, '<cac-place-ext:LocatedContractingParty>').replace(/<\/cac:ContractingParty>/, '</cac-place-ext:LocatedContractingParty>');
  const codigo = ESTADOS_TXT[fila.estado] || 'PUB';
  const ref = (tag, id, url, extra = '') => `<cac:${tag}><cbc:ID>${esc(id)}</cbc:ID>${extra}<cac:Attachment><cac:ExternalReference><cbc:URI>${esc(url)}</cbc:URI></cac:ExternalReference></cac:Attachment></cac:${tag}>`;
  let refs = '';
  for (const d of docs) {
    const t = d.tipoDoc;
    if (/^Anuncio/i.test(t)) {
      const code = /Previo/i.test(t) ? 'DOC_PIN' : /Adjudicaci/i.test(t) ? 'DOC_CAN_ADJ' : /Formalizaci/i.test(t) ? 'DOC_FORM' : /Anulaci/i.test(t) ? 'DOC_ANUL' : 'DOC_CN';
      refs += `<cac-place-ext:ValidNoticeInfo><cbc-place-ext:NoticeTypeCode>${code}</cbc-place-ext:NoticeTypeCode><cac-place-ext:AdditionalPublicationStatus><cac-place-ext:AdditionalPublicationDocumentReference><cbc:IssueDate>${esc(d.fecha)}</cbc:IssueDate><cac:Attachment><cac:ExternalReference><cbc:URI>${esc(d.url)}</cbc:URI></cac:ExternalReference></cac:Attachment></cac-place-ext:AdditionalPublicationDocumentReference></cac-place-ext:AdditionalPublicationStatus></cac-place-ext:ValidNoticeInfo>`;
    } else if (/cl[aá]usulas|administrativ/i.test(t)) refs += ref('LegalDocumentReference', t, d.url);
    else if (/prescripciones|t[eé]cnic/i.test(t)) refs += ref('TechnicalDocumentReference', t, d.url);
    else refs += `<cac-place-ext:GeneralDocument>${ref('GeneralDocumentDocumentReference', t, d.url).replace(/cac:GeneralDocumentDocumentReference/g, 'cac-place-ext:GeneralDocumentDocumentReference')}</cac-place-ext:GeneralDocument>`;
  }
  const id = 'https://contrataciondelestado.es/sindicacion/licitacionesPerfilContratante/web-' + crypto.createHash('sha1').update(fila.url).digest('hex').slice(0, 12);
  return { updated, xml: `<entry><id>${id}</id><link href="${esc(fila.url)}"/><summary type="text">${esc(fila.titulo)}</summary><title>${esc(fila.titulo)}</title><updated>${updated}</updated>` +
    `<cac-place-ext:ContractFolderStatus><cbc:ContractFolderID>${esc(folder)}</cbc:ContractFolderID><cbc-place-ext:ContractFolderStatusCode>${codigo}</cbc-place-ext:ContractFolderStatusCode>${cuerpo}${refs}</cac-place-ext:ContractFolderStatus></entry>`,
    clave: claveDe(cuerpo, folder) };
}
function claveDe(cuerpo, folder) {   // la misma que calcula el servidor: placsp_main | DIR3 o ID_PLATAFORMA o NIF | expediente
  const party = (/<cac:Party>([\s\S]*?)<\/cac:Party>/.exec(cuerpo) || [])[1] || '';
  const ids = {}; for (const m of party.matchAll(/<cbc:ID[^>]*schemeName="([^"]+)"[^>]*>([^<]+)<\/cbc:ID>/g)) ids[m[1]] = m[2].trim();
  const nombre = ((/<cac:PartyName>\s*<cbc:Name>([^<]+)<\/cbc:Name>/.exec(party) || [])[1] || '').trim();
  return 'placsp_main|' + (ids.DIR3 || ids.ID_PLATAFORMA || ids.NIF || nombre) + '|' + folder;
}
const NS = 'xmlns="http://www.w3.org/2005/Atom" xmlns:cbc-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonBasicComponents-2" xmlns:cac-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:dgpe:names:draft:codice:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:dgpe:names:draft:codice:schema:xsd:CommonAggregateComponents-2"';
async function subir(entradas) {
  if (!entradas.length) return 0;
  const ups = entradas.map(e => e.updated).sort();
  const xml = `<?xml version="1.0" encoding="UTF-8"?><feed ${NS}><title>Plataforma · leído de la web (plan B)</title><updated>${ups[ups.length - 1]}</updated>${entradas.map(e => e.xml).join('')}</feed>`;
  const r = await fetch(SB + '/rest/v1/radar_relevo', { method: 'POST', headers: cab({ Prefer: 'return=minimal' }),
    body: JSON.stringify({ canal: 'placsp_main', url: 'https://contrataciondelestado.es/sindicacion/web/plan-b/' + Date.now(), xml, entradas: entradas.length, desde: ups[0], hasta: ups[ups.length - 1], origen: 'oficina-web' }) });
  if (!r.ok) throw new Error('radar_relevo ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return entradas.length;
}
// ¿Ya la tenemos por el fichero oficial? (expediente + órgano); las de TED/BOE sí se leen: la web trae los pliegos
async function yaEstan(filas) {
  const exps = [...new Set(filas.map(f => f.expediente).filter(Boolean))]; if (!exps.length) return new Set();
  const q = 'radar_licitaciones?select=business_key,organo&datos->>expediente=in.(' + exps.map(e => '"' + e.replace(/"/g, '') + '"').map(encodeURIComponent).join(',') + ')';
  const r = await fetch(SB + '/rest/v1/' + q, { headers: cab() }); if (!r.ok) return new Set();
  const hay = await r.json(); const s = new Set();
  for (const f of filas) if (hay.some(h => /^(placsp_main|platforms_aggregated)\|/.test(h.business_key) && h.business_key.endsWith('|' + f.expediente) && norm(h.organo) === norm(f.organo))) s.add(f.url);
  return s;
}

(async () => {
  const st = leerEstado(); st.hechos = st.hechos || {};
  const max = Number(arg('max', 120));
  // 09-12-2026 · la nube (GitHub) es la principal; la oficina solo actúa de respaldo si GitHub no ha pasado bien en las últimas 5 h
  if (tiene('vigilante') && !process.env.GITHUB_ACTIONS) {
    try {
      const g = await (await fetch(SB + '/rest/v1/radar_trabajos?select=estado,updated_at&clave=eq.planb:github', { headers: cab() })).json();
      if (g[0] && Date.now() - Date.parse(g[0].updated_at) < 5 * 36e5 && g[0].estado && g[0].estado.codigo === 0) { log('El plan B lo hace GitHub (sin depender de este PC): la oficina queda de respaldo.'); return; }
    } catch (e) {}
  }
  // 1 · ¿hace falta?
  let lm = null; try { lm = await cabeceraOficial(); } catch (e) { log('No se ha podido mirar el fichero oficial: ' + e.message); }
  const horas = lm ? (Date.now() - lm.getTime()) / 36e5 : null;
  log('Fichero oficial (643): última actualización ' + (lm ? lm.toLocaleString('es-ES') : '¿?') + (horas != null ? ' · hace ' + Math.round(horas) + ' h' : ''));
  if (tiene('vigilante') && horas != null && horas < 30) {
    log('El fichero oficial va bien: el plan B no hace falta.');
    await apuntar({ activo: false, cabecera: lm.toISOString(), comprobado: new Date().toISOString() }); return;
  }
  const verificar = tiene('verificar');
  // desde: el día que se paró el fichero (o lo que diga --desde)
  const d0 = lm ? new Date(lm.getTime() - 864e5) : new Date(Date.now() - 3 * 864e5);
  const desde = arg('desde', String(d0.getDate()).padStart(2, '0') + '-' + String(d0.getMonth() + 1).padStart(2, '0') + '-' + d0.getFullYear());
  const tipos = arg('tipos', '3').split(','), estados = arg('estados', 'PUB,PRE').split(',');
  log((verificar ? 'VERIFICAR (no sube nada)' : 'Plan B activo') + ' · publicadas desde ' + desde + ' · tipos ' + tipos.join(',') + ' · estados ' + estados.join(',') + ' · máximo ' + max + ' fichas');
  const resumen = { activo: !verificar, desde, cabecera: lm && lm.toISOString(), inicio: new Date().toISOString(), listadas: 0, ya_estaban: 0, leidas: 0, subidas: 0, errores: 0, rechazo: false };
  if (!verificar) await apuntar(resumen);

  if (tiene('depurar')) process.env.DEBUG = 'pw:browser';
  const { chromium } = require('playwright');
  const nav = await chromium.launch({ channel: 'chrome', headless: false, args: ['--disable-blink-features=AutomationControlled', '--window-position=40,40', '--window-size=1280,900', '--no-first-run', '--no-default-browser-check'] });
  const ctx = await nav.newContext({ locale: 'es-ES', viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
  const pg = await ctx.newPage();
  nav.on('disconnected', () => log('  (Chrome se ha cerrado)'));
  pg.on('crash', () => log('  (la página se ha caído)'));
  const rechazada = async () => RECHAZO.test((await pg.content()).slice(0, 5000));
  const pendientes = []; let entradas = [];
  try {
    // 2 · lista de licitaciones (buscador de la web)
    let filas = [];
    if (verificar) filas = [
      { url: 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=1hGgfKhRcwGsNfRW6APEDw%3D%3D', expediente: '49/2026', organo: 'Pleno del Ayuntamiento de Puebla de Azaba', estado: 'Publicada', titulo: '(prueba: ya en el fichero oficial)', espera: 'placsp_main|L01372587|49/2026' },
      { url: 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=p0Ne2ZnOc5GFlFRHfEzEaw%3D%3D', expediente: '278/2026', organo: '', estado: 'Publicada', titulo: '(prueba: solo en la web)' }];
    // la lista se reaprovecha 6 horas (no se vuelve a recorrer el buscador en cada pasada)
    const claveLista = tipos.join(',') + '|' + estados.join(',') + '|' + desde;
    if (!verificar && st.lista && st.lista.clave === claveLista && Date.now() - Date.parse(st.lista.cuando) < 6 * 36e5) { filas = st.lista.filas; log('  lista reaprovechada de ' + new Date(st.lista.cuando).toLocaleTimeString('es-ES') + ': ' + filas.length); }
    else if (!verificar) for (const tipo of tipos) for (const estado of estados) {
      await pg.goto('https://contrataciondelestado.es/wps/portal/licitaciones', { waitUntil: 'domcontentloaded', timeout: 90000 }); await azar(4000, 7000);
      if (await rechazada()) { resumen.rechazo = true; throw new Error('la Plataforma rechaza la entrada al buscador'); }
      await pg.locator('a:has-text("Búsqueda de licitaciones por formulario")').first().click(); await pg.waitForSelector('select[name$=":combo1MAQ"]', { timeout: 60000 }); await azar(3000, 6000);
      await pg.selectOption('select[name$=":combo1MAQ"]', tipo); await azar(800, 1600);
      await pg.selectOption('select[name$=":estadoLici"]', estado); await azar(800, 1600);
      await pg.fill('input[name$=":textMinFecAnuncioMAQ2"]', desde); await azar(800, 1600);
      await pg.locator('input[type=submit][value="Buscar"]').first().click();
      await pg.waitForSelector('#myTablaBusquedaCustom, .noResultados, text=No se han encontrado', { timeout: 90000 }).catch(() => {});
      for (let pag = 1; pag <= Number(arg('paginas', 80)); pag++) {
        await azar(2500, 4000);
        if (await rechazada()) { resumen.rechazo = true; throw new Error('rechazo en la lista (página ' + pag + ')'); }
        const trozo = await pg.$$eval('#myTablaBusquedaCustom tbody tr', trs => trs.map(tr => { const td = [...tr.children].map(x => x.innerText.replace(/\s+/g, ' ').trim()); const a = tr.querySelector('a[href*="detalle_licitacion"]');
          const e1 = tr.children[0] ? tr.children[0].innerText.split('\n').map(s => s.trim()).filter(Boolean) : [];
          return { url: a ? a.href : null, expediente: e1[0] || '', titulo: e1.slice(1).join(' ') || td[0], tipo: td[1], estado: td[2], importe: td[3], presentacion: td[4], organo: td[5] }; }).filter(f => f.url));
        filas.push(...trozo);
        const tot = await pg.evaluate(() => (document.body.innerText.match(/Total:\s*(\d+)/) || [])[1]);
        if (pag === 1) log('  lista ' + tipo + '/' + estado + ': ' + (tot || '?') + ' en total');
        const sig = pg.locator('input[type=submit][value="Siguiente >>"]');
        if (!(await sig.count()) || await sig.first().isDisabled()) break;
        await azar(7000, 12000); await sig.first().click(); await pg.waitForLoadState('domcontentloaded').catch(() => {});
      }
    }
    resumen.listadas = filas.length;
    if (!verificar && !(st.lista && st.lista.clave === claveLista && st.lista.filas === filas)) { st.lista = { clave: claveLista, cuando: new Date().toISOString(), filas }; guardarEstado(st); }
    // 3 · fuera las que ya están (por el fichero oficial) y las ya leídas en pasadas anteriores
    const ya = new Set();
    if (!verificar) for (let i = 0; i < filas.length; i += 20) { for (const u of await yaEstan(filas.slice(i, i + 20))) ya.add(u); }
    for (const f of filas) { if (ya.has(f.url)) resumen.ya_estaban++; else if (!st.hechos[f.url]) pendientes.push(f); }
    log('  listadas ' + filas.length + ' · ya las teníamos ' + resumen.ya_estaban + ' · por leer ' + pendientes.length + ' (en esta pasada, hasta ' + max + ')');
    // 4 · ficha + XML del anuncio de cada una, con pausas
    for (const f of pendientes.slice(0, max)) {
      await azar(9000, 15000);
      await pg.goto(f.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      if (await rechazada()) { resumen.rechazo = true; log('  RECHAZO en una ficha: se para y se reintenta en la próxima pasada'); break; }
      const docs = await pg.$$eval('a[href*="GetDocumentByIdServlet"]', as => as.map(a => { const tr = a.closest('tr'); const img = a.querySelector('img');
        const c = tr ? [...tr.children].map(td => td.innerText.replace(/\s+/g, ' ').trim()) : [];
        const f = /(\d{2})\/(\d{2})\/(\d{4})/.exec(c[0] || '');
        return { fecha: f ? f[3] + '-' + f[2] + '-' + f[1] : '', tipoDoc: c[1] || (a.title || ''), formato: img ? (img.alt || img.title || '') : '', url: a.href }; }));
      const anuncio = docs.find(d => /^Anuncio (de Licitaci|Previo)/i.test(d.tipoDoc) && /xml/i.test(d.formato)) || docs.find(d => /^Anuncio/i.test(d.tipoDoc) && /xml/i.test(d.formato));
      if (!anuncio) { resumen.errores++; log('  sin XML de anuncio: ' + f.expediente + ' · ' + f.organo); st.hechos[f.url] = 'sin-xml'; continue; }
      await azar(3000, 5000);
      const rx = await pg.request.get(anuncio.url, { timeout: 90000 }); const notice = await rx.text();
      if (RECHAZO.test(notice.slice(0, 3000))) { resumen.rechazo = true; log('  RECHAZO en el XML: se para'); break; }
      // para la base: un documento por tipo (pdf del anuncio; «Ver» de los demás), sin repetir formatos
      const vistos = new Set(), docsUtiles = [];
      for (const d of docs) { if (/^Anuncio/i.test(d.tipoDoc) && !/pdf/i.test(d.formato)) continue; const k = d.tipoDoc + '|' + d.fecha; if (vistos.has(k)) continue; vistos.add(k); docsUtiles.push(d); }
      const e = entradaDesde(f, notice, docsUtiles);
      if (!e) { resumen.errores++; log('  no se entiende el XML de ' + f.expediente); continue; }
      resumen.leidas++;
      if (verificar) { log('  ' + f.titulo + ' → clave ' + e.clave + (f.espera ? (e.clave === f.espera ? '  ✓ IGUAL que la del fichero oficial' : '  ✗ DISTINTA (oficial: ' + f.espera + ')') : '')); fs.writeFileSync(path.join(AQUI, 'prueba-web-' + resumen.leidas + '.xml'), e.xml, 'utf8'); continue; }
      entradas.push(e); st.hechos[f.url] = new Date().toISOString();
      // el servidor procesa una página cada 10 minutos: páginas de 60 (unos 2 MB)
      if (entradas.length >= 60) { resumen.subidas += await subir(entradas); entradas = []; guardarEstado(st); await apuntar(resumen); log('  … ' + resumen.subidas + ' subidas'); }
    }
  } catch (e) { log('  PARADA: ' + e.message); resumen.errores++; }
  try { if (entradas.length) resumen.subidas += await subir(entradas); } catch (e) { log('  no se ha podido subir: ' + e.message); }
  await nav.close().catch(() => {});
  guardarEstado(st);
  resumen.fin = new Date().toISOString(); resumen.quedan = Math.max(0, pendientes.length - resumen.leidas - resumen.errores);
  if (!verificar) await apuntar(resumen);
  log('RESULTADO: ' + (resumen.rechazo ? 'PARADO POR RECHAZO · ' : '') + 'listadas ' + resumen.listadas + ' · ya estaban ' + resumen.ya_estaban + ' · leídas ' + resumen.leidas + ' · subidas ' + resumen.subidas + ' · errores ' + resumen.errores + ' · quedan ' + resumen.quedan);
  process.exit(resumen.rechazo ? 2 : 0);
})();
