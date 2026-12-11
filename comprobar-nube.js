'use strict';
/* =====================================================================
   OFILIC · COMPROBACIÓN DESDE LA NUBE (GitHub Actions, 07-12-2026)
   Corre en GitHub cada mañana y después de cada publicación, AUNQUE EL ORDENADOR DE LA OFICINA ESTÉ APAGADO.
   Solo LEE. No usa la clave de servicio de la base: solo la clave pública de la web y el token de Cloudflare.
     1. Web principal (app.mandobra.es, en Cloudflare, con el token de servicio): version.json y TODAS las páginas responden.
        RadarObra en su dirección (app.radarobra.es) y la dirección antigua (…workers.dev) sirven esa misma versión.
     2. Copia de reserva (reserva.maestrobra.es): tiene la misma versión que la principal.
     3. Navegadores de verdad (Chrome, Firefox, Safari de iPhone, Chrome de Android): cada app abre sin errores.
     4. Sin cuenta no se ve nada privado en la base (como la fase 1 del aislamiento).
   Si algo falla, la ejecución sale en rojo y GitHub manda un correo. El resumen sale en la propia ejecución.
   ===================================================================== */
const fs = require('fs');
// 11-12-2026 · direcciones con nombre propio: la principal es app.mandobra.es (RadarObra en app.radarobra.es);
// la antigua (…workers.dev) sigue abierta y debe servir lo mismo.
const PRINCIPAL = 'https://app.mandobra.es';
const RADAR = 'https://app.radarobra.es';
const ANTIGUA = 'https://mandobra.salvador-4f1.workers.dev';
const RESERVA = 'https://reserva.maestrobra.es';
const BASE = 'https://bnuswxowodnlejkjanmt.supabase.co';
const PUBLICA = 'sb_publishable_Qq4YyiuAFXKxZ_pEUng9qQ_rJpMxK4c';   // la que lleva cualquier navegador: es pública
const APPS = ['index.html', 'radar/index.html', 'cert/index.html', 'contrato/index.html', 'panel/index.html', 'planificobra/index.html',
  'pm/index.html', 'suite/index.html', 'tools/index.html', 'agentes360/index.html'];
const ABIERTOS = /^parametros_norma$|^radar_(lista|lista_src|lista_hist|licitaciones|adjudicatarias|indice|empresa_(todas|adj|hist|base)|dir_(organos|adjudicatarios)|hist_meses|pmp|bajas_ofertas|mercado_publico|clasif_oficial|relevo_docs)$/;
// por si la base no deja ver la lista de tablas sin cuenta: las más delicadas
const PRIVADAS = ['empresas', 'perfiles', 'obras', 'licencias', 'radar_estudios', 'radar_feedback', 'radar_relevo_manual', 'radar_clasif_oficial_empresa',
  'soporte_hilos', 'soporte_mensajes', 'radar_trabajos', 'radar_alertas'];

let cid = (process.env.CF_ACCESS_CLIENT_ID || '').trim(); if (cid && !cid.endsWith('.access')) cid += '.access';
const CF = cid ? { 'CF-Access-Client-Id': cid, 'CF-Access-Client-Secret': (process.env.CF_ACCESS_CLIENT_SECRET || '').trim() } : null;
const graves = [], avisos = [], bien = [];
const R = { fecha: new Date().toISOString() };

async function pedir(url, cab = {}, metodo = 'GET', cuerpo) {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url, { method: metodo, headers: { 'User-Agent': 'OFILIC-comprobar', 'Cache-Control': 'no-cache', ...cab }, body: cuerpo, signal: AbortSignal.timeout(60000) }); return { status: r.status, texto: await r.text() }; }
    catch (e) { if (i === 2) return { status: 0, texto: e.message }; await new Promise(z => setTimeout(z, 3000 * (i + 1))); }
  }
}

async function web() {
  if (!CF) { graves.push('Faltan los secretos CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET del repositorio'); return; }
  const v = await pedir(PRINCIPAL + '/version.json?z=' + Date.now(), CF);
  try { R.version = JSON.parse(v.texto).version; } catch (e) { graves.push('Web principal: version.json no contesta bien (' + v.status + ')'); return; }
  bien.push('Web principal: versión ' + R.version);
  const lista = JSON.parse((await pedir(PRINCIPAL + '/espejo-lista.json?z=' + Date.now(), CF)).texto);
  const paginas = lista.files.filter(f => /\.html$/.test(f.p)).map(f => f.p);
  const malas = [];
  for (let i = 0; i < paginas.length; i += 8) {
    await Promise.all(paginas.slice(i, i + 8).map(async p => {
      const r = await pedir(PRINCIPAL + '/' + encodeURI(p), CF);
      const ini = r.texto.slice(0, 3000);   // algunas páginas (venta/) empiezan directamente por <title>, sin <!doctype>: valen igual
      if (r.status !== 200 || !/<(html|!doctype|head|title|meta|body)\b/i.test(ini) || /Cloudflare Access|cloudflareaccess\.com/i.test(ini)) malas.push(p + ' (' + r.status + ')');
    }));
  }
  if (malas.length) graves.push('Web principal: ' + malas.length + ' página(s) no abren: ' + malas.slice(0, 10).join(', '));
  else bien.push('Web principal: las ' + paginas.length + ' páginas abren');
  // RadarObra en su dirección y la dirección antigua: misma versión (van por la misma puerta de Cloudflare)
  for (const [nombre, dir, grave] of [['RadarObra (app.radarobra.es)', RADAR, true], ['Dirección antigua (workers.dev)', ANTIGUA, false]]) {
    const o = await pedir(dir + '/version.json?z=' + Date.now(), CF); let vo = null; try { vo = JSON.parse(o.texto).version; } catch (x) {}
    if (vo === R.version) bien.push(nombre + ': misma versión');
    else (grave ? graves : avisos).push(nombre + ': ' + (vo ? 'sirve otra versión (' + vo + ')' : 'no contesta bien (' + o.status + ')'));
  }
  const e = await pedir(RESERVA + '/version.json?z=' + Date.now());
  let ve = null; try { ve = JSON.parse(e.texto).version; } catch (x) {}
  if (!ve) graves.push('Copia de reserva (reserva.maestrobra.es): no contesta (' + e.status + ')');
  else if (ve !== R.version) avisos.push('Copia de reserva con otra versión (' + ve + ' frente a ' + R.version + '): se pondrá al día en la siguiente vuelta del Espejo');
  else bien.push('Copia de reserva: misma versión');
}

async function navegadores() {
  const { chromium, firefox, webkit, devices } = require('playwright');
  const equipos = [
    ['Chrome escritorio', chromium, { viewport: { width: 1366, height: 800 } }],
    ['Firefox escritorio', firefox, { viewport: { width: 1366, height: 800 } }],
    ['Safari iPhone', webkit, devices['iPhone 13']],
    ['Chrome Android', chromium, devices['Pixel 7']],
  ];
  for (const [nombre, motor, opciones] of equipos) {
    const nav = await motor.launch();
    const ctx = await nav.newContext({ ...opciones, locale: 'es-ES' });
    // el token de Cloudflare SOLO para la web principal (nunca a otras direcciones)
    await ctx.route(PRINCIPAL + '/**', ruta => ruta.continue({ headers: { ...ruta.request().headers(), ...CF } }));
    const fallos = [];
    for (const app of APPS) {
      const pg = await ctx.newPage(); const errores = [];
      pg.on('pageerror', e => errores.push(String(e.message || e).slice(0, 160)));
      try {
        const r = await pg.goto(PRINCIPAL + '/' + app, { waitUntil: 'load', timeout: 60000 });
        await pg.waitForTimeout(3000);
        const largo = (await pg.evaluate(() => (document.body && document.body.innerText || '').trim().length));
        if (!r || r.status() !== 200) fallos.push(app + ': responde ' + (r ? r.status() : 'nada'));
        else if (errores.length) fallos.push(app + ': error de programa · ' + errores[0]);
        else if (largo < 40) fallos.push(app + ': la pantalla sale en blanco');
      } catch (e) { fallos.push(app + ': ' + String(e.message).split('\n')[0].slice(0, 160)); }
      await pg.close();
    }
    await nav.close();
    if (fallos.length) graves.push(nombre + ': ' + fallos.join(' | ')); else bien.push(nombre + ': las ' + APPS.length + ' apps abren sin errores');
  }
}

async function aislamiento() {
  const cab = { apikey: PUBLICA, Accept: 'application/json' };
  let tablas = [];
  try { const api = JSON.parse((await pedir(BASE + '/rest/v1/', { apikey: PUBLICA, Accept: 'application/openapi+json' })).texto); tablas = Object.keys(api.definitions || (api.components && api.components.schemas) || {}).filter(t => !/^rpc\//.test(t)); } catch (e) {}
  if (!tablas.length) tablas = PRIVADAS;
  const fugas = [];
  for (const t of tablas) {
    if (ABIERTOS.test(t)) continue;
    const r = await pedir(BASE + '/rest/v1/' + encodeURIComponent(t) + '?select=*&limit=3', cab);
    let n = 0; try { const d = JSON.parse(r.texto); if (Array.isArray(d)) n = d.length; } catch (e) {}
    if (r.status === 200 && n > 0) fugas.push(t);
  }
  const al = await pedir(BASE + '/storage/v1/object/list/obra-adjuntos', { ...cab, 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ prefix: '', limit: 5 }));
  try { if (al.status === 200 && JSON.parse(al.texto).length > 0) fugas.push('almacén obra-adjuntos'); } catch (e) {}
  if (fugas.length) graves.push('Base: SIN CUENTA se ven datos privados en ' + fugas.join(', '));
  else bien.push('Base: sin cuenta no se ve nada privado (' + tablas.length + ' tablas miradas)');
}

(async () => {
  for (const [n, f] of [['web', web], ['navegadores', navegadores], ['aislamiento', aislamiento]]) {
    try { await f(); } catch (e) { graves.push('No se ha podido hacer «' + n + '»: ' + String(e.message).split('\n')[0]); }
  }
  const t = ['## ' + (graves.length ? '❌ HAY PROBLEMAS' : '✅ Todo bien') + ' · ' + new Date().toLocaleString('es-ES', { timeZone: 'Europe/Madrid' }), '',
    ...graves.map(g => '- ❌ ' + g), ...avisos.map(a => '- ⚠️ ' + a), ...bien.map(b => '- ✅ ' + b)].join('\n');
  console.log(t);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, t + '\n');
  fs.writeFileSync('comprobacion.json', JSON.stringify({ ...R, ok: !graves.length, graves, avisos, bien }, null, 1));
  process.exit(graves.length ? 1 : 0);
})();
