// Webbläsartester för Slowlane. Kör: node tests/serve.mjs och öppna http://localhost:5173/tests/run.html
// Varje test startar appen på nytt i en ram med tests/stub.js, som låtsas vara Supabase, Stadia, GPS och skärmlås.
// Resultatet syns på sidan, och sidans titel blir "OK n/n" eller "FEL x av n".
(() => {
  const frame = document.getElementById('app'), out = document.getElementById('out'), sum = document.getElementById('sum');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let w, d;   // appens fönster och dokument
  const $ = id => d.getElementById(id);
  const on = id => $(id).classList.contains('on');
  const expect = (ok, what) => { if (!ok) throw new Error(what); };
  async function until(fn, what, ms = 10000) {
    const t0 = Date.now();
    for (;;) {
      let v; try { v = fn(); } catch {}
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error('väntade förgäves på ' + what);
      await sleep(25);
    }
  }

  // Startar appen med de sparade värden testet behöver: inloggad, EPA, svenska. Allt från förra testet tas bort.
  // welcome: vänta på välkomstrutan i stället för startsidan (för ett värde som är undefined sparas inget).
  async function boot(saved = {}, rpc = {}, welcome = false) {
    Object.keys(localStorage).filter(k => k.startsWith('atp.') || k.startsWith('__')).forEach(k => localStorage.removeItem(k));
    const base = { theme: 'epa', speed: 30, lang: 'sv', nick: 'Testare',
      supa: { token: 't', refresh: 'r', exp: Date.now() / 1000 + 3600, anon: false, email: 'test@example.invalid' } };
    Object.entries({ ...base, ...saved }).forEach(([k, v]) => { if (v !== undefined) localStorage.setItem('atp.' + k, JSON.stringify(v)); });
    localStorage.setItem('__rpc', JSON.stringify(rpc));
    frame.src = '/index.html?test=1&n=' + Math.random();
    await new Promise(r => { frame.onload = r; });
    w = frame.contentWindow; d = w.document;
    await until(() => welcome ? $('welcome').open : on('v-plan') && !$('welcome').open, welcome ? 'välkomstrutan' : 'startsidan');
    w.__seen = [];
  }

  // Låtsad Stadia-sökning. Alla adresser som appen hämtar sparas i w.__seen.
  const PLACE = { lat: 59.3406, lng: 18.0812, name: 'Testgatan 1', area: 'Stockholm' };
  function fakeSearch(status = 200) {
    w.__intercept = url => {
      w.__seen.push(url);
      if (!url.includes('/geocoding/')) return undefined;
      if (status !== 200) return w.__json({}, status);
      return w.__json({ features: [{ geometry: { coordinates: [PLACE.lng, PLACE.lat] },
        properties: { gid: 'test:1', name: PLACE.name, label: PLACE.name + ', ' + PLACE.area, locality: PLACE.area } }] });
    };
  }
  async function typeTo(text = 'Testg') {
    $('to').click();
    await until(() => !$('search').hidden, 'sökvyn');
    $('sIn').value = text;
    $('sIn').dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  async function chooseTo() {
    await typeTo();
    const b = await until(() => [...$('sugg').querySelectorAll('button')].find(x => x.textContent.includes(PLACE.name)), 'sökförslaget');
    b.click();
    await until(() => $('search').hidden && $('to').value, 'valt mål');
  }
  // Ett valt mål räknas direkt när Från är ifyllt
  async function toResult() {
    fakeSearch(); await chooseTo();
    await until(() => on('v-res'), 'resultatvyn');
  }
  const dockShown = () => w.getComputedStyle(d.querySelector('#v-plan .dock')).display !== 'none';

  const tests = [];
  const test = (name, fn) => tests.push({ name, fn });

  test('Startsidan: Från är Min position, och positionen hämtas först när rutten räknas', async () => {
    await boot();
    expect($('from').value === 'Min position', 'Från är "' + $('from').value + '"');
    expect(!w.__geoCalls, 'positionen hämtades när appen startade');
    expect($('spVal').textContent === '30' && $('speedBox').tagName === 'BUTTON', 'skylten visar ' + $('spVal').textContent);
    expect($('profName').textContent === 'EPA/A-traktor' && $('profMax').textContent === 'max 30 km/h', 'fordonsraden är "' + $('profName').parentNode.textContent + '"');
  });

  test('Startsidan: Beräkna rutt syns först när det finns ett mål, och Ändra öppnar Från', async () => {
    await boot();
    expect(!dockShown(), 'Beräkna rutt syns utan mål');
    $('fromEdit').click();
    await until(() => !$('search').hidden && $('sLbl').textContent === 'Från', 'sökningen för Från');
    expect([...$('sugg').querySelectorAll('button')].some(b => b.textContent.includes('Min position')), 'Min position saknas i listan');
    $('sBack').click();
    fakeSearch(); await typeTo('Storg');
    $('sBack').click();   // det man skrev blir kvar som mål
    await until(() => $('to').value === 'Storg' && dockShown(), 'Beräkna rutt när det finns ett mål');
    expect(!on('v-res'), 'rutten räknades utan att man valde ett förslag');
  });

  test('Engelska: rubrik och knapp är översatta', async () => {
    await boot({ lang: 'en' });
    expect(d.querySelector('#v-plan h1').textContent === 'Where to?', 'rubriken är "' + d.querySelector('#v-plan h1').textContent + '"');
    expect($('go').textContent === 'Calculate route', 'knappen är "' + $('go').textContent + '"');
  });

  test('Sök: Till hämtar gröna vägar i förväg och visar förslag', async () => {
    await boot(); fakeSearch(); await typeTo();
    expect(w.__seen.some(u => u.includes('grona-vagar.json')), 'gröna vägar hämtades inte när Till öppnades');
    await until(() => $('sugg').textContent.includes(PLACE.name), 'sökförslaget');
  });

  test('Sök: gränsen hos Stadia (429) ger en egen text', async () => {
    await boot(); fakeSearch(429); await typeTo();
    await until(() => $('sugg').textContent.includes('Kartjänsten tar inte emot fler sökningar'), 'texten om gränsen');
  });

  test('Rutt: ett valt mål räknas direkt, knappen visar stegen och fokus flyttas', async () => {
    await boot(); fakeSearch();
    const texts = [];
    const mo = new w.MutationObserver(() => texts.push($('go').textContent));
    mo.observe($('go'), { childList: true, subtree: true, characterData: true });
    await chooseTo();
    await until(() => on('v-res'), 'resultatvyn');
    mo.disconnect();
    ['Hämtar position', 'Söker vägar', 'Kontrollerar motorvägar', 'Väger säkerhet'].forEach(s =>
      expect(texts.some(t => t.includes(s)), `steget "${s}" visades inte (${texts.join(' | ')})`));
    expect(w.__geoCalls === 1, 'positionen hämtades ' + w.__geoCalls + ' gånger');
    expect($('rName').textContent.includes(PLACE.name), 'ruttens namn är "' + $('rName').textContent + '"');
    await until(() => d.activeElement === $('rName'), 'fokus på ruttens namn');
    $('back').click();
    await until(() => on('v-plan') && d.activeElement === d.querySelector('#v-plan h1'), 'fokus på rubriken efter Tillbaka');
  });

  test('Rutt: ett tidigare mål räknas med ett tryck', async () => {
    await boot({ recent: [{ label: PLACE.name + ', ' + PLACE.area, short: PLACE.name, loc: { lat: PLACE.lat, lng: PLACE.lng } }] });
    const row = await until(() => $('recent').querySelector('button'), 'det senaste målet');
    expect(!$('recentSec').hidden, 'rubriken Senaste syns inte');
    expect(row.querySelector('.m').textContent === PLACE.name && row.querySelector('.s').textContent === PLACE.area, 'raden visar "' + row.textContent + '"');
    row.click();
    await until(() => on('v-res'), 'resultatvyn');
  });

  const legal = () => ({ kind: $('rLegal').dataset.kind, t: $('rLegalT').textContent, s: $('rLegalS').textContent });

  test('Rutt: en kontrollerad bilväg ger raden Laglig väg, och Säkrast står först', async () => {
    await boot(); await toResult();
    const l = legal();
    expect(l.kind === 'checked' && l.t === 'Laglig väg för EPA/A-traktor', 'raden är ' + JSON.stringify(l));
    expect(l.s.startsWith('Kontrollerad mot motorväg och motortrafikled') && !l.s.includes('mopedförbud'), 'under raden står "' + l.s + '"');
    expect($('rWarn').hidden, 'varningsrutan syns utan färja');
    const opts = [...$('rOpts').querySelectorAll('.opt .o1')].map(o => o.textContent);
    expect(opts.join(',') === 'Säkrast,Snabbast', 'alternativen är ' + opts.join(','));
  });

  test('Rutt: utan kontrollerad bilväg står Mopedprofil, aldrig Kontrollerad', async () => {
    await boot(); fakeSearch();
    w.__route = body => body.costing === 'auto' ? w.__json({ error: 'ingen väg' }, 400) : w.__json(w.__tripFor(body));
    await chooseTo();
    await until(() => on('v-res'), 'resultatvyn');
    const l = legal();
    expect(l.kind === 'moped' && l.t === 'Mopedprofil · undviker större vägar', 'raden är ' + JSON.stringify(l));
    expect(!l.s.includes('Kontrollerad'), 'under raden står "' + l.s + '"');
    // bilprofilen svarar inte, så mopedrutten kan inte heller köras om med bil: vägtyperna är okända
    const safe = $('rOpts').querySelector('.opt');
    expect(safe.disabled && safe.querySelector('.o3').textContent === 'Vägtyperna gick inte att jämföra' && $('rSafety').hidden,
      'Säkrast säger "' + safe.querySelector('.o3').textContent + '"');
  });

  test('Rutt: vägtyperna kommer från bilens fart, och Säkrast väljer mopedrutten med mindre 80-väg', async () => {
    await boot(); fakeSearch();
    // bilvägen är rak och går i 90 km/h. Moped- och cykelrutten svänger av via en punkt vid sidan,
    // och när appen kör om den med bilprofil går den i 40 km/h.
    const A = [w.__geo.lat, w.__geo.lng], B = [PLACE.lat, PLACE.lng], M = [(A[0] + B[0]) / 2 + 0.002, (A[1] + B[1]) / 2 - 0.004];
    const side = [...w.__line(A, M), ...w.__line(M, B).slice(1)];
    const probes = [];
    w.__route = body => {
      if (body.costing !== 'auto') return w.__json(w.__trip(side, 30));
      if (body.locations.length > 2) { probes.push(body.locations); return w.__json(w.__trip(side, 40)); }
      return w.__json(w.__trip(w.__line(A, B), 90));
    };
    await chooseTo();
    await until(() => on('v-res'), 'resultatvyn');
    expect(probes.length === 1 && probes[0].slice(1, -1).every(p => p.type === 'through' && p.heading != null), 'mopedrutten kördes inte om med bilprofil: ' + JSON.stringify(probes));
    const [safe, fast] = $('rOpts').querySelectorAll('.opt');
    expect(fast.getAttribute('aria-pressed') === 'true' && fast.querySelector('.o3').textContent.endsWith('på 80-väg'), 'Snabbast säger "' + fast.textContent + '"');
    expect(!safe.disabled && safe.querySelector('.o3').textContent === 'ingen 80-väg', 'Säkrast säger "' + safe.textContent + '"');
    expect(!$('rSafety').hidden && $('rLegend').textContent.includes('80-vägar och snabbare'), 'vägtyperna för bilvägen: "' + $('rLegend').textContent + '"');
    safe.click();   // knapparna ritas om
    expect($('rOpts').querySelector('.opt').getAttribute('aria-pressed') === 'true' && $('rLegend').textContent.includes('Lugna vägar') && !$('rLegend').textContent.includes('80-vägar'),
      'vägtyperna för Säkrast: "' + $('rLegend').textContent + '"');
  });

  test('Rutt: moped klass I kontrolleras också mot mopedförbud', async () => {
    await boot({ theme: 'moped1', speed: 45 }); await toResult();
    const l = legal();
    expect(l.kind === 'checked' && l.t === 'Laglig väg för moped klass I', 'raden är ' + JSON.stringify(l));
    expect(l.s.includes('mopedförbud'), 'under raden står "' + l.s + '"');
  });

  test('Rutt: gränsen hos Stadia (429) ger en egen text', async () => {
    await boot(); fakeSearch();
    w.__route = () => w.__json({}, 429);
    await chooseTo();
    await until(() => $('msg').textContent.includes('Kartjänsten tar inte emot fler sökningar'), 'texten om gränsen');
    expect(!on('v-res'), 'resultatvyn visades');
  });

  test('Avbryt: anropen stoppas, knappen blir som vanligt och inget visas efteråt', async () => {
    await boot(); fakeSearch();
    const signals = [];
    w.__route = (body, opt) => { signals.push(opt.signal); return new Promise((ok, no) => opt.signal.addEventListener('abort', () => no(new w.DOMException('avbruten', 'AbortError')))); };
    await chooseTo();
    await until(() => signals.length && !$('goCancel').hidden && dockShown(), 'en pågående beräkning');
    $('goCancel').click();
    expect(!$('go').disabled && $('go').textContent === 'Beräkna rutt' && $('goCancel').hidden, 'knappen blev inte som vanligt');
    expect(signals.every(s => s.aborted), 'alla anrop stoppades inte');
    await sleep(400);
    expect(!on('v-res') && !$('msg').textContent, 'något visades efter Avbryt: "' + $('msg').textContent + '"');
    w.__route = null;
    $('go').click();
    await until(() => on('v-res'), 'en ny beräkning efter Avbryt');
  });

  test('Navigering: instruktionen syns och får fokus, framme vid målet, Avsluta stänger GPS:en', async () => {
    await boot(); await toResult();
    $('startNav').click();
    await until(() => on('v-nav'), 'navigeringen');
    expect($('nText').textContent.length > 2, 'ingen instruktion');
    await until(() => d.activeElement === $('nText'), 'fokus på instruktionen');
    // kör längs rutten i 30 km/h: en position var 25:e meter, 3 s emellan (appen bortser från orimliga hopp)
    const pts = w.__line([w.__geo.lat, w.__geo.lng], [PLACE.lat, PLACE.lng]), t0 = Date.now(), seen = new Set();
    for (const [i, [lat, lng]] of pts.entries()) {
      w.__fix({ lat, lng, acc: 5, speed: 8.3, t: t0 + i * 3000 });
      seen.add($('nText').textContent);
      await sleep(5);
    }
    expect(seen.has('Sväng höger in på Provvägen.'), 'svängen visades inte (' + [...seen].join(' | ') + ')');
    await until(() => $('nText').textContent === 'Du är framme.', '"Du är framme."');
    $('nEnd').click();
    await until(() => on('v-res'), 'resultatvyn efter Avsluta');
    expect(w.__activeWatchers() === 0, 'GPS-bevakningen är kvar');
  });

  test('Navigering: Sedan visar svängen efter när den kommer strax efter, och farten står vid skylten', async () => {
    await boot(); fakeSearch();
    // en rutt med två svängar 200 m från varandra
    let pts, i1, i2;
    w.__route = body => {
      const [a, b] = body.locations, r = w.__tripFor(body);
      pts = w.__line([a.lat, a.lon], [b.lat, b.lon]);
      const n = pts.length - 1; i1 = Math.round(n * 0.4); i2 = i1 + 8;
      const mk = (type, instruction, idx) => ({ type, instruction, verbal_pre_transition_instruction: instruction, begin_shape_index: idx, length: 0.2, time: 24, street_names: [] });
      r.trip.legs[0].maneuvers = [mk(1, 'Kör norrut på Testgatan.', 0), mk(10, 'Sväng höger in på Provvägen.', i1), mk(15, 'Sväng vänster in på Prövogatan.', i2), mk(4, 'Du är framme.', n)];
      return w.__json(r);
    };
    await chooseTo();
    await until(() => on('v-res'), 'resultatvyn');
    $('startNav').click();
    await until(() => on('v-nav'), 'navigeringen');
    expect($('nMax').textContent === '30' && !$('nMax').hidden, 'skylten visar "' + $('nMax').textContent + '"');
    expect($('nText').textContent === 'Sväng höger in på Provvägen.', 'instruktionen är "' + $('nText').textContent + '"');
    await until(() => !$('nThen').hidden, 'Sedan');
    expect($('nThenTx').textContent === 'Sväng vänster in på Prövogatan.' && $('nThenIco').querySelector('svg'), 'Sedan visar "' + $('nThenTx').textContent + '"');
    // förbi första svängen i 36 km/h: nästa är vänster, och efter den är det mer än 400 m till målet
    const t0 = Date.now();
    for (let i = 0; i <= i1 + 2; i++) { w.__fix({ lat: pts[i][0], lng: pts[i][1], acc: 5, speed: 10, t: t0 + i * 2500 }); await sleep(5); }
    await until(() => $('nText').textContent === 'Sväng vänster in på Prövogatan.', 'nästa sväng efter den första');
    expect($('nThen').hidden, 'Sedan syns fast nästa sväng är långt bort');
    expect($('nSpd').querySelector('b').textContent === '36' && $('nSpd').classList.contains('over'), 'farten är ' + $('nSpd').textContent + ' och över maxhastigheten: ' + $('nSpd').classList.contains('over'));
    $('nEnd').click();
    await until(() => on('v-res'), 'resultatvyn efter Avsluta');
  });

  test('Träff: nästa träff syns på startsidan och Kör hit räknar rutten', async () => {
    const starts = new Date(Date.now() + 2 * 36e5).toISOString();
    await boot({}, { meetup_list: [{ id: 'm1', title: 'Fika vid macken', group_id: 'g1', group_name: 'Testgruppen', starts_at: starts, coming: 3, my_answer: null, god: false, lat: PLACE.lat, lng: PLACE.lng }],
      group_list: [{ id: 'g1', name: 'Testgruppen', members: 4, owner: false }] });
    const card = await until(() => $('meetCards').querySelector('.meet-card'), 'träffkortet');
    expect(!$('meetSec').hidden, 'rubriken Träffar syns inte');
    expect(card.textContent.includes('Fika vid macken') && card.textContent.includes('Testgruppen · 3 kommer'), 'kortet visar "' + card.textContent + '"');
    // om kvällen är två timmar fram i morgon
    const day = new Date(starts).toDateString() === new Date().toDateString() ? 'idag' : 'imorgon';
    expect(card.querySelector('.mc-day').textContent.toLowerCase().startsWith(day), 'dagen är "' + card.querySelector('.mc-day').textContent + '", väntade ' + day);
    const go = [...card.querySelectorAll('button')].find(b => b.textContent === 'Kör hit');
    expect(go, 'ingen Kör hit-knapp');
    go.click();
    await until(() => on('v-res'), 'resultatvyn');
  });

  test('Träff i God mode: raden säger vanlig bil och att hastighetsgränserna gäller', async () => {
    const starts = new Date(Date.now() + 2 * 36e5).toISOString();
    await boot({}, { meetup_list: [{ id: 'm2', title: 'Storträff', group_id: 'g1', group_name: 'Testgruppen', starts_at: starts, coming: 9, my_answer: true, god: true, lat: PLACE.lat, lng: PLACE.lng }],
      group_list: [{ id: 'g1', name: 'Testgruppen', members: 4, owner: false }] });
    const card = await until(() => $('meetCards').querySelector('.meet-card'), 'träffkortet');
    expect(card.querySelector('.god-tag'), 'God mode syns inte på kortet');
    card.querySelector('.mc-go').click();
    await until(() => on('v-res'), 'resultatvyn');
    const l = legal();
    expect(l.kind === 'god' && l.t === 'God mode · vanlig bil' && l.s.includes('hastighetsgränserna'), 'raden är ' + JSON.stringify(l));
    expect(!$('rGod').hidden && $('rOpts').hidden, 'God mode-märket eller alternativen stämmer inte');
    $('startNav').click();
    await until(() => on('v-nav'), 'navigeringen');
    expect($('nMax').hidden, 'skylten med fordonets maxhastighet syns i God mode');
    w.__confirm = true; $('nEnd').click();
    await until(() => on('v-res'), 'resultatvyn efter Avsluta');
  });

  const tabBtn = id => d.querySelector(`#tabbar button[data-tab="${id}"]`);
  const current = () => d.querySelector('#tabbar button[aria-current="page"]')?.dataset.tab;
  const change = (id, value) => { const e = $(id); if (e.type === 'checkbox') e.checked = value; else e.value = value; e.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const saved = k => JSON.parse(localStorage.getItem('atp.' + k));

  test('Flikar: Kör, Grupp och Jag byter vy, och flikraden syns bara på flikarna', async () => {
    await boot();
    expect(!$('tabbar').hidden && current() === 'v-plan', 'flikraden på startsidan: ' + current());
    tabBtn('v-grp').click();
    await until(() => on('v-grp') && current() === 'v-grp', 'Grupp');
    await until(() => d.activeElement === d.querySelector('#v-grp h1'), 'fokus på rubriken i Grupp');
    tabBtn('v-me').click();
    await until(() => on('v-me') && current() === 'v-me', 'Jag');
    expect($('meName').textContent === 'Testare' && $('meAv').textContent === 'T', 'Jag visar "' + $('meName').textContent + '"');
    expect(d.querySelector('#v-me .ver').textContent.startsWith('Slowlane · version'), 'versionen saknas under Jag');
    tabBtn('v-plan').click();
    await until(() => on('v-plan'), 'Kör');
    $('speedBox').click();
    await until(() => on('v-me'), 'Jag från skylten');
    tabBtn('v-plan').click();
    await toResult();
    expect($('tabbar').hidden, 'flikraden syns under rutten');
  });

  test('Tillbaka på telefonen: från en flik till Kör', async () => {
    await boot();
    tabBtn('v-me').click();
    await until(() => on('v-me'), 'Jag');
    await sleep(50);
    w.history.back();
    await until(() => on('v-plan'), 'Kör efter Tillbaka');
  });

  test('Jag: fordon, maxhastighet och språk gäller direkt', async () => {
    await boot();
    tabBtn('v-me').click();
    await until(() => on('v-me'), 'Jag');
    change('themeIn', 'moped1');
    expect(d.documentElement.dataset.theme === 'moped1' && saved('theme') === 'moped1', 'temat byttes inte');
    expect($('spVal').textContent === '45' && $('speedIn').value === '45' && saved('speed') === 45, 'maxhastigheten är ' + $('spVal').textContent);
    change('speedIn', '50');
    await until(() => $('ajabaja').open, 'Aja baja-rutan');
    expect($('ajaTitle').textContent === 'Full gas – men inte mer!', 'rubriken är "' + $('ajaTitle').textContent + '"');
    expect($('ajaSign').textContent === '45', 'skylten visar ' + $('ajaSign').textContent);
    expect(saved('speed') === 50, 'den högre farten gällde inte medan rutan visades');
    $('ajaOk').click();
    expect(!$('ajabaja').open && saved('speed') === 45 && $('spVal').textContent === '45' && $('speedIn').value === '45', 'Okej satte inte 45 km/h');
    change('langIn', 'en');
    expect(saved('lang') === 'en' && tabBtn('v-grp').textContent.trim() === 'Group' && d.querySelector('#v-grp h1').textContent === 'Group', 'språket byttes inte: ' + tabBtn('v-grp').textContent.trim());
  });

  test('Aja baja: skylten visar fordonets gräns, och den högre farten går att behålla', async () => {
    await boot();
    tabBtn('v-me').click();
    await until(() => on('v-me'), 'Jag');
    change('speedIn', '40');
    await until(() => $('ajabaja').open, 'Aja baja-rutan');
    expect($('ajaSign').textContent === '30' && $('ajaSign').getAttribute('aria-label') === 'Skylt: högst 30 km/h', 'skylten är "' + $('ajaSign').textContent + '"');
    expect($('ajaText').textContent.startsWith('Över 30 km/h') && $('ajabaja').getAttribute('aria-describedby') === 'ajaText', 'texten är "' + $('ajaText').textContent + '"');
    $('ajaKeep').click();
    expect(!$('ajabaja').open && saved('speed') === 40 && $('spVal').textContent === '40', 'Det är inte en A-traktor behöll inte 40 km/h');
  });

  test('Välkommen: fordonskort med bild, skylt och vägar, och Byt fordon visar det valda', async () => {
    await boot({ theme: undefined, speed: undefined, supa: undefined }, {}, true);
    const cards = [...$('welList').querySelectorAll('.veh-t')];
    const want = [['EPA/A-traktor', '30', 'motortrafikled'], ['Moped klass II', '30', 'cykelbana där'], ['Moped klass I', '45', 'ingen cykelbana'], ['Mopedbil', '45', 'ingen cykelbana']];
    expect(cards.length === 4, cards.length + ' fordonskort');
    cards.forEach((c, i) => {
      const [n, v, s] = want[i];
      expect(c.querySelector('img').getAttribute('src').endsWith('-hero.webp') && c.querySelector('.n').textContent === n
        && c.querySelector('.rs').textContent === v && c.querySelector('.mx').textContent === `max ${v} km/h` && c.querySelector('.s').textContent.includes(s),
        'kortet för ' + n + ' är "' + c.textContent + '"');
    });
    expect(!cards.some(c => c.hasAttribute('aria-current')), 'ett fordon var markerat innan något valts');
    cards[2].click();
    await until(() => !d.querySelector('#welcome [data-step="2"]').hidden, 'steg 2');
    expect(saved('theme') === 'moped1' && saved('speed') === 45 && d.documentElement.dataset.theme === 'moped1', 'moped klass I valdes inte');
    $('welBack').click();
    expect(!d.querySelector('#welcome [data-step="1"]').hidden, 'Byt fordon visade inte fordonen');
    expect(cards[2].getAttribute('aria-current') === 'true' && cards.filter(c => c.hasAttribute('aria-current')).length === 1, 'moped klass I är inte markerat');
  });

  test('Jag: smeknamn och Visa min position följer reglerna', async () => {
    await boot({ nick: '' });
    tabBtn('v-me').click();
    await until(() => on('v-me'), 'Jag');
    change('visIn', true);
    expect(!$('visIn').checked && !saved('visible') && $('visMsg').textContent.includes('smeknamn'), 'gick att synas utan smeknamn');
    change('nickIn', 'Al');
    expect(saved('nick') === '' && $('visMsg').textContent.includes('3–16'), 'ett för kort smeknamn sparades');
    change('nickIn', '  Lillen  ');
    expect(saved('nick') === 'Lillen' && $('nickIn').value === 'Lillen' && $('meName').textContent === 'Lillen' && !$('visMsg').textContent, 'smeknamnet sparades inte');
    change('visIn', true);
    expect(saved('visible') === true && $('visTab').checked, 'Visa min position sparades inte');
    change('nickIn', '');
    expect(saved('nick') === 'Lillen', 'smeknamnet togs bort fast man syns');
  });

  test('Grupp: alla träffar, grupperna, Visa min position och kartan med förare', async () => {
    const starts = new Date(Date.now() + 2 * 36e5).toISOString();
    await boot({}, {
      meetup_list: [
        { id: 'm1', title: 'Fika vid macken', group_id: 'g1', group_name: 'Testgruppen', starts_at: starts, coming: 3, my_answer: null, god: false, lat: PLACE.lat, lng: PLACE.lng },
        { id: 'm2', title: 'Tur till sjön', group_id: 'g1', group_name: 'Testgruppen', starts_at: starts, coming: 5, my_answer: false, god: false, lat: PLACE.lat, lng: PLACE.lng }],
      group_list: [{ id: 'g1', name: 'Testgruppen', members: 4, is_owner: true, code: 'ABCD12' }] });
    await until(() => $('meetCards').querySelectorAll('.meet-card').length === 1, 'en träff på startsidan (den andra har man tackat nej till)');
    tabBtn('v-grp').click();
    await until(() => on('v-grp') && $('tabMeets').querySelectorAll('.meet-card').length === 2, 'båda träffarna under Grupp');
    await until(() => $('grpList').textContent.includes('Testgruppen'), 'gruppen');
    expect(!$('meetNewTab').hidden, 'Skapa träff saknas under Grupp');
    expect($('visTabSub').textContent.includes('Ingen ser'), 'texten när man inte syns: "' + $('visTabSub').textContent + '"');
    change('visTab', true);
    expect(saved('visible') === true && $('visTabSub').textContent.includes('Testare'), 'Visa min position under Grupp: "' + $('visTabSub').textContent + '"');
    $('nearBtn').click();
    await until(() => on('v-near'), 'kartan med förare');
    $('nearBack').click();
    await until(() => on('v-grp'), 'tillbaka till Grupp');
  });

  test('Inbjudningslänk: Grupp öppnas med Gå med och koden ifylld', async () => {
    await boot();
    w.location.hash = '#g=ABCD12';
    await until(() => on('v-grp') && $('grp').open && $('grpIn').value === 'ABCD12', 'Gå med med koden');
    $('grpClose').click();
  });

  async function run() {
    let fails = 0;
    for (const [i, t] of tests.entries()) {
      const li = document.createElement('li'); li.textContent = t.name + ' …'; out.appendChild(li);
      sum.textContent = `Kör ${i + 1} av ${tests.length}`;
      try { await t.fn(); li.className = 'ok'; li.textContent = 'OK   ' + t.name; }
      catch (e) { fails++; li.className = 'fel'; li.textContent = 'FEL  ' + t.name + ': ' + e.message; }
    }
    document.title = sum.textContent = fails ? `FEL ${fails} av ${tests.length}` : `OK ${tests.length}/${tests.length}`;
  }
  run();
})();
