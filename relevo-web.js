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
     node relevo-web.js --verificar-cambios    → 1 página por estado y 2 cambios de prueba: NO sube nada (deja prueba-cambio-N.xml)
     node relevo-web.js --solo-cambios         → solo los cambios de estado · --sin-cambios → solo lo nuevo
   10-12-2026 · también servicios de DF y CSS (tipo 2) y CAMBIOS DE ESTADO: licitaciones que ya tenemos y que en la web salen
   adjudicadas, formalizadas o anuladas (--cambios-dias=60 · --max-cambios=60 · --cambios-tipos=3). Se activa mirando lo más
   reciente que TRAE el fichero oficial, no solo su fecha.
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
// 10-12-2026 · servicios: el radar solo guarda los de dirección facultativa y coordinación de seguridad y salud (las mismas
// frases que reglas.ts); de la lista de servicios solo se abren esos (el resto el servidor los tiraría igual)
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const DF_TXT = /direccion\s+(?:facultativa|de\s+(?:las?\s+)?obras?|de\s+(?:la\s+)?ejecucion(?:\s+de\s+(?:la\s+)?obras?)?|de\s+ejecucion\s+material)|director(?:a)?\s+de\s+(?:la\s+)?(?:obra|ejecucion)|asistencia\s+tecnica\s+(?:a\s+la\s+)?direccion\s+de\s+(?:la\s+)?obra|direccio\s+(?:facultativa|d'?obra|d'?execucio)|direccion\s+de\s+execucion/;
const CSS_TXT = /coordinaci(?:on|o)\s+(?:en\s+materia\s+)?de\s+segur(?:idad|idade|etat)\s+(?:y|i|e)\s+sa(?:lud|ude|lut)|coordinador(?:a|es)?\s+de\s+seguridad|\bcss\b.{0,20}obra/;
const esDfCss = t => { const x = fold(t); return (DF_TXT.test(x) && !/direccion\s+(?:de\s+obra\s+de\s+teatro|artistica|musical)/.test(x)) || (CSS_TXT.test(x) && !/prevencion\s+ajen|servicio\s+de\s+prevencion|vigilancia\s+de\s+la\s+salud/.test(x)); };
// orden de las fases: un cambio solo se sube si la web va MÁS ADELANTE que lo que ya tenemos
const RANGO = { PRE: 0, PUB: 1, EV: 2, ADJ: 3, RES: 4, ANUL: 5 };
const ESTADOS_LISTA = { ADJ: 'ADJ', RES: 'RES', ANUL: 'ANUL', DES: 'ANUL' };   // valor del buscador → fase

async function apuntar(estado) {   // resumen en la base para el vigía y el Panel
  try { await fetch(SB + '/rest/v1/radar_trabajos?on_conflict=clave', { method: 'POST', headers: cab({ Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify({ clave: 'placsp:web', estado, updated_at: new Date().toISOString() }) }); } catch (e) {}
}

// ---- ¿Está congelado el fichero oficial? (una sola petición, la misma que hace el relevo de siempre)
async function cabeceraOficial() {
  // la Plataforma corta las peticiones HEAD: se pide el principio del fichero (2 KB) y se mira su fecha
  const r = await fetch(HEAD643, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', Range: 'bytes=0-2000' }, signal: AbortSignal.timeout(60000) });
  const lm = r.headers.get('last-modified'); try { await r.arrayBuffer(); } catch (e) {} return lm ? new Date(lm) : null;
}
// 10-12-2026 · el fichero puede «moverse» (fecha nueva) y seguir trayendo datos viejos (pasó el 09-12: fichero de las 21:14 con
// datos hasta el 07-12). Lo que manda es lo más reciente que TRAE, que apunta el relevo de la nube en «relevo:nube».
async function datosHasta() {
  try { const r = await (await fetch(SB + '/rest/v1/radar_trabajos?select=estado&clave=eq.relevo:nube', { headers: cab() })).json();
    const h = r[0] && r[0].estado && r[0].estado.placsp_main && r[0].estado.placsp_main.hasta; const d = h ? new Date(h) : null; return d && !isNaN(d) ? d : null; } catch (e) { return null; }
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
    if (/^(Anuncio|Adjudicaci|Formalizaci)/i.test(t)) {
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
  // 23-12-2026 (Salva: «no jugarnos los accesos forzando») · si la Plataforma nos cerró la puerta hace poco, NO se vuelve a
  // llamar hasta que pase la pausa (48 h). Vale para la nube y para la oficina: la pausa está en la base («planb:pausa»).
  // Ojo con las palabras de este aviso: el flujo de GitHub busca «RECHAZ» para salir en rojo; aquí no tiene que salir.
  // También frena las pruebas («--verificar», que es lo que lanza el vigía tres veces al día). Solo «--forzar» se la salta.
  if (!tiene('forzar')) {
    try {
      const p = await (await fetch(SB + '/rest/v1/radar_trabajos?select=estado&clave=eq.planb:pausa', { headers: cab() })).json();
      const h = p[0] && p[0].estado && p[0].estado.hasta ? Date.parse(p[0].estado.hasta) : 0;
      if (h > Date.now()) { log('EN PAUSA hasta el ' + new Date(h).toLocaleString('es-ES') + ': la Plataforma no nos dejó entrar el ' + new Date(p[0].estado.desde).toLocaleString('es-ES') + '. No se la llama; las licitaciones siguen entrando por el fichero oficial.'); return; }
    } catch (e) {}
  }
  // 1 · ¿hace falta?
  let lm = null; try { lm = await cabeceraOficial(); } catch (e) { log('No se ha podido mirar el fichero oficial: ' + e.message); }
  const horas = lm ? (Date.now() - lm.getTime()) / 36e5 : null;
  log('Fichero oficial (643): última actualización ' + (lm ? lm.toLocaleString('es-ES') : '¿?') + (horas != null ? ' · hace ' + Math.round(horas) + ' h' : ''));
  const hasta = await datosHasta();
  const horasDatos = hasta ? (Date.now() - hasta.getTime()) / 36e5 : null;
  if (hasta) log('Lo más reciente que trae el fichero: ' + hasta.toLocaleString('es-ES') + ' · hace ' + Math.round(horasDatos) + ' h');
  // 23-12-2026 · con el fichero VIVO (actualizado en las últimas 30 h) se espera aunque lo que trae vaya con un día de retraso:
  // el margen de lo que trae pasa de 36 a 72 h. Antes el plan B saltaba con 41 h de retraso estando el fichero al día.
  const ficheroBien = horas != null && horas < 30 && (horasDatos == null || horasDatos < 72);
  if (tiene('vigilante') && ficheroBien) {
    log('El fichero oficial va bien: el plan B no hace falta.');
    await apuntar({ activo: false, cabecera: lm.toISOString(), datos_hasta: hasta && hasta.toISOString(), comprobado: new Date().toISOString() }); return;
  }
  const verificar = tiene('verificar');
  const fmt = d => String(d.getDate()).padStart(2, '0') + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + d.getFullYear();
  // desde: un día antes de lo último que trae el fichero (o de su fecha, o lo que diga --desde)
  const ref = hasta && (!lm || hasta < lm) ? hasta : lm;
  const d0 = ref ? new Date(ref.getTime() - 864e5) : new Date(Date.now() - 3 * 864e5);
  const desde = arg('desde', fmt(d0));
  // tipos: 3 obras · 2 servicios (solo los de DF y CSS). Suministros (1) no: el radar no los guarda.
  const tipos = arg('tipos', '3,2').split(','), estados = arg('estados', 'PUB,PRE').split(',');
  log((verificar ? 'VERIFICAR (no sube nada)' : 'Plan B activo') + ' · publicadas desde ' + desde + ' · tipos ' + tipos.join(',') + ' · estados ' + estados.join(',') + ' · máximo ' + max + ' fichas');
  // «activo» solo si el fichero oficial va de verdad con retraso (una pasada a mano con el fichero bien no enciende el aviso)
  const resumen = { activo: !verificar && !ficheroBien, desde, cabecera: lm && lm.toISOString(), datos_hasta: hasta && hasta.toISOString(), inicio: new Date().toISOString(), listadas: 0, ya_estaban: 0, leidas: 0, subidas: 0, errores: 0, rechazo: false,
    cubre: ['obras nuevas', 'servicios de dirección facultativa y coordinación de seguridad y salud nuevos', 'adjudicaciones, formalizaciones y anulaciones de obras'] };
  if (!verificar && !tiene('verificar-cambios')) await apuntar(resumen);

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
  // buscador de la web: un tipo, un estado y una fecha mínima (de anuncio o de fin de plazo); devuelve las filas
  async function listar(tipo, estado, campo, fecha, maxPag) {
    const filas = [];
    await pg.goto('https://contrataciondelestado.es/wps/portal/licitaciones', { waitUntil: 'domcontentloaded', timeout: 90000 }); await azar(4000, 7000);
    if (await rechazada()) { resumen.rechazo = true; throw new Error('la Plataforma rechaza la entrada al buscador'); }
    await pg.locator('a:has-text("Búsqueda de licitaciones por formulario")').first().click(); await pg.waitForSelector('select[name$=":combo1MAQ"]', { timeout: 60000 }); await azar(3000, 6000);
    await pg.selectOption('select[name$=":combo1MAQ"]', tipo); await azar(800, 1600);
    await pg.selectOption('select[name$=":estadoLici"]', estado); await azar(800, 1600);
    await pg.fill('input[name$=":' + campo + '"]', fecha); await azar(800, 1600);
    await pg.locator('input[type=submit][value="Buscar"]').first().click();
    // 10-12-2026 · esperar de verdad a la tabla o al «no hay resultados» (antes el selector mezclaba CSS y texto y no esperaba nada)
    const hayRespuesta = () => pg.waitForFunction(() => !!document.querySelector('#myTablaBusquedaCustom tbody tr') || /No se han encontrado|no se han encontrado/.test(document.body.innerText), null, { timeout: 90000 });
    await pg.waitForLoadState('domcontentloaded').catch(() => {});
    try { await hayRespuesta(); } catch (e) { try { await pg.waitForLoadState('domcontentloaded'); await hayRespuesta(); } catch (e2) { log('  (la búsqueda ' + tipo + '/' + estado + ' no ha contestado: ' + ((await pg.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').match(/[^.]{0,80}(error|obligatori|formato|fecha)[^.]{0,80}/i) || [''])[0] + ')'); return filas; } }
    for (let pag = 1; pag <= maxPag; pag++) {
      if (pag > 1) await hayRespuesta().catch(() => {});
      await azar(2500, 4000);
      if (await rechazada()) { resumen.rechazo = true; throw new Error('rechazo en la lista (página ' + pag + ')'); }
      const trozo = await pg.$$eval('#myTablaBusquedaCustom tbody tr', trs => trs.map(tr => { const td = [...tr.children].map(x => x.innerText.replace(/\s+/g, ' ').trim()); const a = tr.querySelector('a[href*="detalle_licitacion"]');
        const e1 = tr.children[0] ? tr.children[0].innerText.split('\n').map(s => s.trim()).filter(Boolean) : [];
        return { url: a ? a.href : null, expediente: e1[0] || '', titulo: e1.slice(1).join(' ') || td[0], tipo: td[1], estado: td[2], importe: td[3], presentacion: td[4], organo: td[5] }; }).filter(f => f.url));
      filas.push(...(tipo === '2' ? trozo.filter(f => esDfCss(f.titulo)) : trozo));
      const tot = await pg.evaluate(() => (document.body.innerText.match(/Total:\s*(\d+)/) || [])[1]);
      if (pag === 1) log('  lista ' + tipo + '/' + estado + ' desde ' + fecha + ': ' + (tot || '?') + ' en total' + (tipo === '2' ? ' (de servicios solo se quedan los de DF y CSS)' : ''));
      const sig = pg.locator('input[type=submit][value="Siguiente >>"]');
      if (!(await sig.count()) || await sig.first().isDisabled()) break;
      await azar(7000, 12000); await sig.first().click(); await pg.waitForLoadState('domcontentloaded').catch(() => {});
    }
    return filas;
  }
  // documentos de la ficha abierta
  const leerDocs = () => pg.$$eval('a[href*="GetDocumentByIdServlet"]', as => as.map(a => { const tr = a.closest('tr'); const img = a.querySelector('img');
    const c = tr ? [...tr.children].map(td => td.innerText.replace(/\s+/g, ' ').trim()) : [];
    const f = /(\d{2})\/(\d{2})\/(\d{4})/.exec(c[0] || '');
    return { fecha: f ? f[3] + '-' + f[2] + '-' + f[1] : '', tipoDoc: c[1] || (a.title || ''), formato: img ? (img.alt || img.title || '') : '', url: a.href }; }));
  // para la base: un documento por tipo (pdf de los anuncios; «Ver» de los demás), sin repetir formatos
  const utiles = docs => { const vistos = new Set(), u = []; for (const d of docs) { if (/^(Anuncio|Adjudicaci|Formalizaci)/i.test(d.tipoDoc) && !/pdf/i.test(d.formato)) continue; const k = d.tipoDoc + '|' + d.fecha; if (vistos.has(k)) continue; vistos.add(k); u.push(d); } return u; };
  const bajarXml = async url => { await azar(3000, 5000); const t = await (await pg.request.get(url, { timeout: 90000 })).text(); if (RECHAZO.test(t.slice(0, 3000))) { resumen.rechazo = true; throw new Error('rechazo en un XML'); } return t; };

  // ---- 5 · CAMBIOS DE ESTADO (10-12-2026): licitaciones que YA tenemos y que en la web van más adelante
  // (adjudicada, formalizada, anulada/desistida). Se buscan por fin de plazo reciente; solo se abre la ficha de las que cambian.
  async function cambiosDeEstado(soloMirar) {
    const dias = Number(arg('cambios-dias', 60));
    const base = hasta || lm || new Date();
    const fmin = fmt(new Date(base.getTime() - dias * 864e5));
    // formalizadas: muchas más (unas 1.800 obras en 60 días) → ventana más corta para no cargar la web
    const fminRes = fmt(new Date(base.getTime() - Number(arg('cambios-dias-res', 25)) * 864e5));
    const ctipos = arg('cambios-tipos', '3').split(','), cest = arg('cambios-estados', 'ADJ,RES,ANUL,DES').split(',');
    const clave = ctipos.join(',') + '|' + cest.join(',') + '|' + fmin + '|' + fminRes;
    st.cambios = st.cambios || {};
    let filas = [];
    if (!soloMirar && st.cambiosLista && st.cambiosLista.clave === clave && Date.now() - Date.parse(st.cambiosLista.cuando) < 20 * 36e5) { filas = st.cambiosLista.filas; log('  cambios: lista reaprovechada de ' + new Date(st.cambiosLista.cuando).toLocaleString('es-ES') + ': ' + filas.length); }
    else {
      for (const tipo of ctipos) for (const est of cest) filas.push(...(await listar(tipo, est, 'textMinFecLimite', est === 'RES' ? fminRes : fmin,soloMirar ? 1 : Number(arg('cambios-paginas', 60)))).map(f => ({ url: f.url, expediente: f.expediente, organo: f.organo, estado: f.estado, titulo: f.titulo.slice(0, 200), fase: ESTADOS_TXT[f.estado] || ESTADOS_LISTA[est] })));
      if (!soloMirar) { st.cambiosLista = { clave, cuando: new Date().toISOString(), filas }; guardarEstado(st); }
    }
    resumen.cambios_listadas = filas.length;
    // ¿cuáles tenemos y en qué fase? (misma búsqueda que «ya están»: expediente + órgano)
    const cand = []; let fuera = 0, iguales = 0;
    for (let i = 0; i < filas.length; i += 20) {
      const tz = filas.slice(i, i + 20), exps = [...new Set(tz.map(f => f.expediente).filter(Boolean))]; if (!exps.length) continue;
      const q = 'radar_licitaciones?select=business_key,status_code,organo,updated_at&business_key=like.placsp_main%7C*&datos->>expediente=in.(' + exps.map(e => '"' + e.replace(/"/g, '') + '"').map(encodeURIComponent).join(',') + ')';
      const r = await fetch(SB + '/rest/v1/' + q, { headers: cab() }); if (!r.ok) { log('  cambios: la base no contesta (' + r.status + ')'); break; }
      const hay = await r.json();
      for (const f of tz) {
        const db = hay.find(h => h.business_key.endsWith('|' + f.expediente) && norm(h.organo) === norm(f.organo));
        if (!db) { fuera++; continue; }
        if (!(RANGO[f.fase] > (RANGO[db.status_code] ?? -1)) && !(soloMirar && tiene('forzar-cambio'))) { iguales++; continue; }
        if (st.cambios[f.url + '|' + f.fase]) continue;
        cand.push({ f, db });
      }
    }
    cand.sort((a, b) => (RANGO[a.db.status_code] ?? -1) - (RANGO[b.db.status_code] ?? -1));   // primero las que aún salen abiertas
    resumen.cambios_detectados = cand.length;
    const maxC = soloMirar ? 2 : Number(arg('max-cambios', 60));
    log('  cambios: ' + filas.length + ' en la web · no son del radar ' + fuera + ' · ya al día ' + iguales + ' · han cambiado ' + cand.length + ' (en esta pasada, hasta ' + maxC + ')');
    resumen.cambios_leidos = 0; resumen.cambios_subidos = resumen.cambios_subidos || 0;
    let lote = [];
    for (const { f, db } of cand.slice(0, maxC)) {
      await azar(9000, 15000);
      await pg.goto(f.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      if (await rechazada()) { resumen.rechazo = true; log('  RECHAZO en una ficha (cambios): se para'); break; }
      const docs = await leerDocs(), xml = d => /xml/i.test(d.formato);
      const cn = docs.find(d => /^Anuncio de Licitaci/i.test(d.tipoDoc) && xml(d)) || docs.find(d => /^Anuncio/i.test(d.tipoDoc) && !/Adjudicaci|Formalizaci|Anulaci/i.test(d.tipoDoc) && xml(d));
      if (!cn) { resumen.errores++; log('  cambios: sin XML del anuncio · ' + f.expediente); if (!soloMirar) st.cambios[f.url + '|' + f.fase] = 'sin-xml'; continue; }
      const notice = await bajarXml(cn.url);
      // el resultado (ganador, importe, ofertas) sale del XML de la adjudicación o de la formalización
      let tr = '', resDoc = null;
      if (f.fase === 'ADJ' || f.fase === 'RES') {
        const conRes = docs.filter(d => xml(d) && (f.fase === 'RES' ? /Formalizaci/i : /Adjudicaci/i).test(d.tipoDoc)).sort((a, b) => b.fecha.localeCompare(a.fecha));
        resDoc = conRes[0] || docs.filter(d => xml(d) && /Adjudicaci/i.test(d.tipoDoc)).sort((a, b) => b.fecha.localeCompare(a.fecha))[0] || null;
        if (resDoc) tr = ((await bajarXml(resDoc.url)).match(/<cac:TenderResult>[\s\S]*?<\/cac:TenderResult>/g) || []).join('');
      }
      const e = entradaDesde(f, notice, utiles(docs));
      if (!e) { resumen.errores++; log('  cambios: no se entiende el XML de ' + f.expediente); continue; }
      if (tr) e.xml = e.xml.replace('</cac-place-ext:ContractFolderStatus></entry>', tr + '</cac-place-ext:ContractFolderStatus></entry>');
      // misma clave que la fila que ya tenemos (la web a veces no trae el DIR3 que usa el fichero oficial)
      if (e.clave !== db.business_key) {
        const partes = db.business_key.split('|'), dbId = partes[1], exp = partes.slice(2).join('|');
        const folder = (/<cbc:ContractFolderID>([^<]+)<\/cbc:ContractFolderID>/.exec(e.xml) || [])[1];
        if (folder !== exp) { resumen.errores++; log('  cambios: el expediente no cuadra (' + folder + ' / ' + exp + ')'); continue; }
        e.xml = e.xml.replace(/(<cac:Party>)([\s\S]*?)(<\/cac:Party>)/, (m, a, b, c) => a + '<cac:PartyIdentification><cbc:ID schemeName="DIR3">' + esc(dbId) + '</cbc:ID></cac:PartyIdentification>' +
          b.replace(/<cac:PartyIdentification>\s*<cbc:ID[^>]*schemeName="DIR3"[^>]*>[^<]*<\/cbc:ID>\s*<\/cac:PartyIdentification>/g, '') + c);
        e.clave = claveDe(e.xml, folder);
        if (e.clave !== db.business_key) { resumen.errores++; log('  cambios: clave distinta, no se toca (' + e.clave + ' / ' + db.business_key + ')'); continue; }
      }
      // fecha del cambio: la del documento de resultado (o la del documento más reciente); siempre posterior a lo que ya hay
      const fd = (resDoc && resDoc.fecha) || docs.map(d => d.fecha).filter(Boolean).sort().pop() || '';
      let upd = fd ? fd + 'T12:00:00+01:00' : new Date().toISOString();
      if (!(Date.parse(upd) > Date.parse(db.updated_at || 0))) upd = new Date().toISOString();
      e.xml = e.xml.replace(/<updated>[^<]*<\/updated>/, '<updated>' + upd + '</updated>'); e.updated = upd;
      resumen.cambios_leidos++;
      const ganador = (/<cac:WinningParty>[\s\S]*?<cbc:Name>([^<]+)<\/cbc:Name>/.exec(tr) || [])[1];
      if (soloMirar) { log('  ' + f.expediente + ' · ' + db.status_code + ' → ' + f.fase + ' · clave ' + (e.clave === db.business_key ? '✓ igual' : '✗') + ' · resultados ' + (tr.match(/<cac:TenderResult>/g) || []).length + (ganador ? ' · gana ' + ganador : '')); fs.writeFileSync(path.join(AQUI, 'prueba-cambio-' + resumen.cambios_leidos + '.xml'), e.xml, 'utf8'); continue; }
      lote.push(e); st.cambios[f.url + '|' + f.fase] = new Date().toISOString();
      if (lote.length >= 30) { resumen.cambios_subidos += await subir(lote); lote = []; guardarEstado(st); await apuntar(resumen); log('  … ' + resumen.cambios_subidos + ' cambios subidos'); }
    }
    if (lote.length) resumen.cambios_subidos += await subir(lote);
    resumen.cambios_quedan = Math.max(0, cand.length - resumen.cambios_leidos);
  }

  const soloCambios = tiene('solo-cambios') || tiene('verificar-cambios');
  try {
   nuevas: {
    if (soloCambios) break nuevas;
    // 2 · lista de licitaciones (buscador de la web)
    let filas = [];
    if (verificar) filas = [
      { url: 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=1hGgfKhRcwGsNfRW6APEDw%3D%3D', expediente: '49/2026', organo: 'Pleno del Ayuntamiento de Puebla de Azaba', estado: 'Publicada', titulo: '(prueba: ya en el fichero oficial)', espera: 'placsp_main|L01372587|49/2026' },
      { url: 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=p0Ne2ZnOc5GFlFRHfEzEaw%3D%3D', expediente: '278/2026', organo: '', estado: 'Publicada', titulo: '(prueba: solo en la web)' }];
    // la lista se reaprovecha 6 horas (no se vuelve a recorrer el buscador en cada pasada)
    const claveLista = tipos.join(',') + '|' + estados.join(',') + '|' + desde;
    if (!verificar && st.lista && st.lista.clave === claveLista && Date.now() - Date.parse(st.lista.cuando) < 6 * 36e5) { filas = st.lista.filas; log('  lista reaprovechada de ' + new Date(st.lista.cuando).toLocaleTimeString('es-ES') + ': ' + filas.length); }
    else if (!verificar) for (const tipo of tipos) for (const estado of estados) filas.push(...await listar(tipo, estado, 'textMinFecAnuncioMAQ2', desde, Number(arg('paginas', 80))));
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
      const docs = await leerDocs();
      const anuncio = docs.find(d => /^Anuncio (de Licitaci|Previo)/i.test(d.tipoDoc) && /xml/i.test(d.formato)) || docs.find(d => /^Anuncio/i.test(d.tipoDoc) && /xml/i.test(d.formato));
      if (!anuncio) { resumen.errores++; log('  sin XML de anuncio: ' + f.expediente + ' · ' + f.organo); st.hechos[f.url] = 'sin-xml'; continue; }
      await azar(3000, 5000);
      const rx = await pg.request.get(anuncio.url, { timeout: 90000 }); const notice = await rx.text();
      if (RECHAZO.test(notice.slice(0, 3000))) { resumen.rechazo = true; log('  RECHAZO en el XML: se para'); break; }
      const e = entradaDesde(f, notice, utiles(docs));
      if (!e) { resumen.errores++; log('  no se entiende el XML de ' + f.expediente); continue; }
      resumen.leidas++;
      if (verificar) { log('  ' + f.titulo + ' → clave ' + e.clave + (f.espera ? (e.clave === f.espera ? '  ✓ IGUAL que la del fichero oficial' : '  ✗ DISTINTA (oficial: ' + f.espera + ')') : '')); fs.writeFileSync(path.join(AQUI, 'prueba-web-' + resumen.leidas + '.xml'), e.xml, 'utf8'); continue; }
      entradas.push(e); st.hechos[f.url] = new Date().toISOString();
      // el servidor procesa una página cada 10 minutos: páginas de 60 (unos 2 MB)
      if (entradas.length >= 60) { resumen.subidas += await subir(entradas); entradas = []; guardarEstado(st); await apuntar(resumen); log('  … ' + resumen.subidas + ' subidas'); }
    }
   }
    // lo nuevo se sube antes de mirar los cambios (si algo falla después, lo nuevo ya está)
    if (entradas.length) { resumen.subidas += await subir(entradas); entradas = []; guardarEstado(st); }
    if ((soloCambios || (!verificar && !tiene('sin-cambios'))) && !resumen.rechazo) await cambiosDeEstado(tiene('verificar-cambios'));
  } catch (e) { log('  PARADA: ' + e.message); resumen.errores++; }
  try { if (entradas.length) resumen.subidas += await subir(entradas); } catch (e) { log('  no se ha podido subir: ' + e.message); }
  await nav.close().catch(() => {});
  guardarEstado(st);
  resumen.fin = new Date().toISOString(); resumen.quedan = Math.max(0, pendientes.length - resumen.leidas - resumen.errores);
  if (!verificar && !tiene('verificar-cambios')) await apuntar(resumen);
  // 23-12-2026 · nos han cerrado la puerta: 48 h sin llamar (ni la nube ni la oficina)
  if (resumen.rechazo) { try { const ahora = new Date(), hasta = new Date(ahora.getTime() + 48 * 36e5);
    await fetch(SB + '/rest/v1/radar_trabajos?on_conflict=clave', { method: 'POST', headers: cab({ Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify({ clave: 'planb:pausa', estado: { desde: ahora.toISOString(), hasta: hasta.toISOString(), quien: process.env.GITHUB_ACTIONS ? 'nube' : 'oficina' }, updated_at: ahora.toISOString() }) });
    log('  Pausa de 48 h: no se vuelve a llamar a la Plataforma hasta el ' + hasta.toLocaleString('es-ES')); } catch (e) {} }
  log('RESULTADO: ' + (resumen.rechazo ? 'PARADO POR RECHAZO · ' : '') + 'listadas ' + resumen.listadas + ' · ya estaban ' + resumen.ya_estaban + ' · leídas ' + resumen.leidas + ' · subidas ' + resumen.subidas + ' · errores ' + resumen.errores + ' · quedan ' + resumen.quedan +
    (resumen.cambios_listadas != null ? ' · CAMBIOS: detectados ' + (resumen.cambios_detectados || 0) + ' · leídos ' + (resumen.cambios_leidos || 0) + ' · subidos ' + (resumen.cambios_subidos || 0) + ' · quedan ' + (resumen.cambios_quedan || 0) : ''));
  process.exit(resumen.rechazo ? 2 : 0);
})();
