/* Card Scanner — scans Pokémon / One Piece cards and lists TCGplayer prices, set and PSA 9/10 pop. */
(() => {
  'use strict';
  const M = window.Matcher;
  const $ = (s) => document.querySelector(s);

  // ---------- pop-up sheets ----------
  // Sheets are shown with a plain overlay the app controls, not the browser's modal dialog:
  // iPhone home-screen apps can leave a modal's lock on the page after it closes, which froze the screen.
  const overlay = document.createElement('div');
  overlay.className = 'sheet-overlay';
  document.body.appendChild(overlay);
  function openSheet(d) {
    document.querySelectorAll('dialog.sheet[open]').forEach((x) => { if (x !== d) x.removeAttribute('open'); });
    d.setAttribute('open', '');
    overlay.classList.add('on');
    document.body.classList.add('sheet-open');
  }
  // Remove anything that could leave the screen locked (older versions used the browser's modal dialog).
  function unlockScreen() {
    document.querySelectorAll('[inert]').forEach((el) => el.removeAttribute('inert'));
    document.querySelectorAll('dialog').forEach((dl) => { if (dl.open && !dl.classList.contains('sheet')) { try { dl.close(); } catch { /* ignore */ } } });
  }
  function closeSheet(d) {
    if (d) { d.removeAttribute('open'); try { if (d.open) d.close(); } catch { /* ignore */ } }
    unlockScreen();
    if (!document.querySelector('dialog.sheet[open]')) {
      overlay.classList.remove('on');
      document.body.classList.remove('sheet-open');
    }
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }
  function closeAllSheets() { document.querySelectorAll('dialog.sheet[open]').forEach((d) => d.removeAttribute('open')); closeSheet(null); }
  overlay.addEventListener('click', closeAllSheets);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllSheets(); });
  const GAME_LABEL = { pokemon: 'Pokémon', 'pokemon-jp': 'Pokémon (JP)', onepiece: 'One Piece' };
  const DEFAULT_MODEL = 'claude-sonnet-5-5';
  const APP_VERSION = 14;

  // ---------- storage ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } },
  };
  const settings = Object.assign({ key: '', model: DEFAULT_MODEL, ghToken: '', ghRepo: guessRepo() }, store.get('cs.settings', {}));
  if (!settings.ghRepo) settings.ghRepo = guessRepo();
  let list = store.get('cs.list', []);   // [{uid, game, pid, printing, added, detected, candidates, check}]
  const saveList = () => store.set('cs.list', list);

  function guessRepo() {
    const h = location.hostname;
    if (!h.endsWith('.github.io')) return '';
    const owner = h.split('.')[0];
    const first = location.pathname.split('/').filter(Boolean)[0];
    return first ? `${owner}/${first}` : `${owner}/${h}`;
  }

  // ---------- data ----------
  const games = {};        // game -> decoded data
  const loading = {};
  let meta = null;
  let psa = {};

  async function fetchJSON(path) {
    const r = await fetch(path, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
  async function loadMeta() {
    try {
      meta = await fetchJSON('data/meta.json');
      const built = new Date(meta.built);
      $('#data-status').textContent = `Prices updated ${built.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${built.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
    } catch (e) {
      $('#data-status').textContent = 'Price data not found yet. Run the GitHub workflow (see setup guide).';
    }
  }
  async function loadPsa() {
    try { psa = (await fetchJSON('data/psa.json')).cards || {}; } catch { psa = {}; }
  }
  function loadGame(game) {
    if (games[game]) return Promise.resolve(games[game]);
    if (!loading[game]) {
      const file = meta && meta.games && meta.games[game] ? meta.games[game].file : `${game}.json`;
      loading[game] = fetchJSON(`data/${file}`).then((j) => (games[game] = M.decodeGame(j)))
        .catch((e) => { delete loading[game]; throw e; });
    }
    return loading[game];
  }

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v) => (v == null ? '—' : '$' + Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const num = (v) => (v == null ? '—' : Number(v).toLocaleString());
  const img = (pid) => `https://tcgplayer-cdn.tcgplayer.com/product/${pid}_200w.jpg`;
  const tcgUrl = (pid) => `https://www.tcgplayer.com/product/${pid}?Condition=Near+Mint`;
  const uid = () => Math.random().toString(36).slice(2, 10);
  const released = (d) => {
    if (!d) return '';
    const dt = new Date(d + 'T12:00:00');
    return isNaN(dt) ? d : dt.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  };
  function cardOf(it) { const g = games[it.game]; return g ? g.byId.get(it.pid) : null; }
  function marketOf(it, card) {
    card = card || cardOf(it);
    if (!card) return null;
    const p = card.prices[it.printing] || card.prices[Object.keys(card.prices)[0]];
    return p ? p[0] : null;
  }
  function showError(msg) { const el = $('#error'); el.textContent = msg; el.hidden = !msg; }
  function busy(text) { $('#busy').hidden = !text; if (text) $('#busy-text').textContent = text; }

  // ---------- rendering ----------
  function render() {
    const el = $('#list');
    $('#empty').hidden = list.length > 0;
    let total = 0;
    el.innerHTML = list.map((it) => {
      const c = cardOf(it);
      if (!c) {
        return `<article class="item" data-uid="${it.uid}"><div class="thumb"></div><div class="meta"><h3>${esc(it.detected?.name || 'Card')}</h3><div class="sub">Loading ${esc(GAME_LABEL[it.game] || '')} prices…</div></div></article>`;
      }
      const m = marketOf(it, c);
      if (m) total += m;
      const printings = Object.keys(c.prices);
      const chips = printings.length > 1
        ? `<div class="chips">${printings.map((p) => `<button class="chip ${p === it.printing ? 'on' : ''}" data-act="printing" data-p="${esc(p)}">${esc(p)} ${money(c.prices[p][0])}</button>`).join('')}</div>`
        : '';
      return `
      <article class="item ${it.check ? 'check' : ''}" data-uid="${it.uid}">
        <img class="thumb" src="${img(c.id)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
        <div class="meta">
          <h3>${esc(c.name)}</h3>
          <div class="sub">${esc(c.set.name)}${c.set.date ? ` · released ${esc(released(c.set.date))}` : ''}</div>
          <div class="sub">${c.num ? '#' + esc(c.num) + ' · ' : ''}${esc(c.rarity)} · ${esc(GAME_LABEL[it.game])}</div>
          ${it.check ? `<div class="flag">⚠︎ Not 100% sure this is the right version. ${it.photoBest && it.photoBest !== c.id ? 'The ★ version in the list below looks closest to your photo.' : 'Check the Version list below.'}</div>` : ''}
          <div class="price"><span class="amt">${money(m)}</span><span class="lbl">market${it.printing && printings.length > 1 ? ' · ' + esc(it.printing) : ''}</span></div>
          ${chips}
          ${psaHtml(it)}
          <div class="actions">
            <a class="btn secondary" href="${tcgUrl(c.id)}" target="_blank" rel="noopener">TCGplayer ↗</a>
            <button class="btn ghost" data-act="remove">Remove</button>
          </div>
          ${versionsHtml(it, c)}
        </div>
      </article>`;
    }).join('');
    $('#sum-count').textContent = list.length;
    $('#sum-value').textContent = money(total);
  }

  function psaHtml(it) {
    const c = cardOf(it);
    if (!c) return '';
    const row = (inner) => `<div class="psa"><span class="tag">PSA</span>${inner}</div>`;
    const key = setKey(it.game, c);
    const link = setLinks[key];
    if (link && link.url) {
      return row(`<a class="btn secondary pop-btn" href="${esc(link.url)}" target="_blank" rel="noopener">Pop report: ${esc(c.set.name)} ↗</a><button class="linkish" data-act="setlink">change link</button>`);
    }
    if (setSearching.has(key)) return row(`<span class="muted">Finding this set’s PSA pop report…</span>`);
    return row(`<a class="btn secondary pop-btn" href="${esc(fallbackSearch(it.game, c))}" target="_blank" rel="noopener">Find PSA pop report ↗</a><button class="linkish" data-act="setlink">paste link</button>`);
  }

  // ---------- PSA population report links (one per set) ----------
  // PSA's set reports live at https://www.psacard.com/pop/tcg-cards/<year>/<set-name>/<id>.
  // The id can't be worked out from the set name, so the app finds each set's page once
  // (web search limited to psacard.com), checks it, and remembers it in psa-sets.json in your repo.
  const SET_FILE = 'psa-sets.json';
  const setLinks = store.get('cs.setLinks', {});      // "<game>:<TCGplayer set id>" -> {url, title, by}
  const setTried = store.get('cs.setTried', {});      // when a set was last searched for
  const setSearching = new Set();
  const SET_RETRY_MS = 7 * 24 * 3600 * 1000;
  const POP_URL_RE = /^https?:\/\/(?:www\.)?psacard\.com\/pop\/tcg-cards\/(\d{4})\/([a-z0-9-]+)\/(\d+)\/?(?:[?#].*)?$/i;
  const GENERIC = new Set(['pokemon', 'one', 'piece', 'the', 'and', 'of', 'card', 'cards', 'game', 'tcg', 'sv', 'sm', 'swsh', 'xy', 'bw', 'dp', 'hgss', 'set', 'series', 'en', 'english', 'collection', 'promo', 'promos', 'booster', 'pack', 'extra']);

  function setKey(game, c) { return `${game}:${c.set.id}`; }
  function cleanSetName(name) { return String(name || '').replace(/^[A-Z0-9]+\s*[:\-]\s*/i, '').trim() || String(name || ''); }
  function fallbackSearch(game, c) {
    const year = (c.set.date || '').slice(0, 4);
    const q = `site:psacard.com/pop ${year} ${game === 'onepiece' ? 'one piece' : 'pokemon'}${game === 'pokemon-jp' ? ' japanese' : ''} ${cleanSetName(c.set.name)}`;
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }
  function normalizePopUrl(url) {
    const m = String(url || '').trim().match(POP_URL_RE);
    return m ? { url: `https://www.psacard.com/pop/tcg-cards/${m[1]}/${m[2].toLowerCase()}/${m[3]}`, year: +m[1], slug: m[2].toLowerCase() } : null;
  }
  // Is this PSA set page plausibly the right set? (year, game, language, set name)
  function plausibleSet(n, game, c) {
    const year = +(c.set.date || '').slice(0, 4);
    if (year && Math.abs(n.year - year) > 1) return false;
    if (game === 'onepiece' ? !n.slug.includes('one-piece') : !n.slug.includes('pokemon')) return false;
    if (n.slug.includes('japanese') !== (game === 'pokemon-jp')) return false;
    const words = M.normText(c.set.name).split(' ').filter((w) => w.length >= 3 && !GENERIC.has(w));
    const slugWords = new Set(n.slug.split('-'));
    return !words.length || words.some((w) => slugWords.has(w) || n.slug.includes(w));
  }

  async function loadSetLinks() {
    if (!settings.ghRepo) return;
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${settings.ghRepo}/main/${SET_FILE}?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return;
      const remote = await r.json();
      for (const [k, v] of Object.entries(remote || {})) if (v && v.url && !(setLinks[k] && setLinks[k].by === 'you' && !v.by)) setLinks[k] = v;
      store.set('cs.setLinks', setLinks);
    } catch { /* offline or no file yet */ }
  }
  async function saveSetLink(key, link) {
    setLinks[key] = link;
    store.set('cs.setLinks', setLinks);
    render();
    if (settings.ghToken && settings.ghRepo) {
      try { await updateRepoFile(SET_FILE, (d) => { d[key] = link; }, 'Remember PSA pop report link'); }
      catch (e) { showError('Saved the PSA link on this phone, but not to GitHub: ' + e.message); }
    }
  }

  async function findSetPage(game, c, sample) {
    const year = (c.set.date || '').slice(0, 4);
    const gameText = game === 'onepiece' ? 'One Piece Card Game (English)'
      : game === 'pokemon-jp' ? 'Pokémon (Japanese; PSA puts "japanese" in the set name)' : 'Pokémon (English)';
    const prompt = `Find the PSA population report page for this trading card set on psacard.com.
Its address looks like https://www.psacard.com/pop/tcg-cards/2019/pokemon-sun-moon-cosmic-eclipse/171151 (year / set name / number).
- Game: ${gameText}
- Set: ${c.set.name}${c.set.abbr ? ` (set code ${c.set.abbr})` : ''}
- Released: ${c.set.date || 'unknown'}
- A card in this set: ${sample.name} #${sample.num}
Search, for example: psacard pop tcg-cards ${year} ${game === 'onepiece' ? 'one piece' : 'pokemon'} ${cleanSetName(c.set.name)}
Only give an address you actually saw. Never make one up.
Reply with ONLY this JSON: {"url":"https://www.psacard.com/pop/tcg-cards/...","title":"..."} or {"url":""} if you didn't find it.`;
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': settings.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: 'claude-haiku-5-5',
        max_tokens: 600,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3, allowed_domains: ['psacard.com'] }],
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { msg = (await r.json()).error.message || msg; } catch { /* keep */ }
      throw new Error(msg);
    }
    const j = await r.json();
    const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const o = extractJson(text, 'url');
    const n = o && normalizePopUrl(o.url);
    if (n && plausibleSet(n, game, c)) return { url: n.url, title: String(o.title || '').slice(0, 120), by: 'search' };
    // Also accept a matching pop-report address mentioned anywhere in the reply.
    for (const m of text.match(/https?:\/\/(?:www\.)?psacard\.com\/pop\/tcg-cards\/\d{4}\/[a-z0-9-]+\/\d+/gi) || []) {
      const n2 = normalizePopUrl(m);
      if (n2 && plausibleSet(n2, game, c)) return { url: n2.url, title: '', by: 'search' };
    }
    return null;
  }

  let setTimer = null;
  function queuePsa() {
    clearTimeout(setTimer);
    setTimer = setTimeout(findMissingSets, 800);
  }
  let findingSets = false;
  async function findMissingSets() {
    if (findingSets || !settings.key) return;
    const todo = new Map();
    for (const it of list) {
      const c = cardOf(it);
      if (!c) continue;
      const key = setKey(it.game, c);
      if (setLinks[key] || todo.has(key)) continue;
      if (Date.now() - (setTried[key] || 0) < SET_RETRY_MS) continue;
      todo.set(key, { game: it.game, c });
    }
    if (!todo.size) return;
    findingSets = true;
    try {
      for (const [key, { game, c }] of todo) {
        setSearching.add(key); render();
        try {
          const link = await findSetPage(game, c, c);
          setTried[key] = Date.now(); store.set('cs.setTried', setTried);
          if (link) await saveSetLink(key, link);
        } catch (e) {
          showError('Couldn’t look up the PSA pop report: ' + e.message);
          break;
        } finally {
          setSearching.delete(key); render();
        }
      }
    } finally { findingSets = false; }
  }

  function pasteSetLink(it) {
    const c = cardOf(it);
    if (!c) return;
    const key = setKey(it.game, c);
    const current = setLinks[key] ? setLinks[key].url : '';
    const v = prompt(`Paste the PSA pop report link for “${c.set.name}”.\nIt looks like: https://www.psacard.com/pop/tcg-cards/2019/pokemon-sun-moon-cosmic-eclipse/171151\n(Leave empty to search again.)`, current);
    if (v === null) return;
    if (!v.trim()) {
      delete setLinks[key]; delete setTried[key];
      store.set('cs.setLinks', setLinks); store.set('cs.setTried', setTried);
      if (settings.ghToken && settings.ghRepo) updateRepoFile(SET_FILE, (d) => { delete d[key]; }, 'Forget PSA pop report link').catch(() => {});
      render(); queuePsa();
      return;
    }
    const n = normalizePopUrl(v);
    if (!n) { alert('That doesn’t look like a PSA pop report link. It should start with https://www.psacard.com/pop/tcg-cards/'); return; }
    saveSetLink(key, { url: n.url, title: '', by: 'you' });
  }

  // ---------- automatic PSA lookups ----------
  // Each card+printing gets a key: "<pid>", "<pid>-rev" (reverse holo) or "<pid>-1st" (1st edition).
  function psaKey(it) {
    const p = String(it.printing || '').toLowerCase();
    if (p.includes('reverse')) return `${it.pid}-rev`;
    if (p.includes('1st')) return `${it.pid}-1st`;
    return String(it.pid);
  }
  const requested = new Set(store.get('cs.requested', []));
  let requestTimer = null;
  let lastRequestAt = 0;

  // (Per-card PSA count lookups are paused; queuePsa() above now finds set pop-report links.)
  // When each card was last searched for on PSA's site (so "not found" cards retry every ~10 days).
  const searched = store.get('cs.searched2', {});
  const RETRY_MS = 10 * 24 * 3600 * 1000;
  const searching = new Set();
  const found = store.get('cs.found2', {});   // searches done but not yet delivered to GitHub
  let sending = false;

  /* Find this card's page on PSA's own website (psacard.com / psacard.co.jp) using the Claude AI API's
     web search, limited to PSA's sites. From each matching PSA page we keep:
       - the number at the end of its link (PSA's ID for the card), and
       - cert numbers from that page's recent-sales list.
     The GitHub job confirms these with PSA's official API before using them, so a wrong page is harmless. */
  function extractJson(text, field) {
    const at = text.lastIndexOf(`"${field}"`);
    if (at < 0) return null;
    // Walk outward through each "{" before the field. (lastIndexOf with -1 means "from 0", so the
    // loop must stop explicitly at the start of the text, or it would repeat forever.)
    for (let start = text.lastIndexOf('{', at); start >= 0; start = start > 0 ? text.lastIndexOf('{', start - 1) : -1) {
      let depth = 0, inStr = false, esc = false;
      for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) {
          try { const o = JSON.parse(text.slice(start, i + 1)); if (o && typeof o === 'object' && field in o) return o; } catch { /* try an outer brace */ }
          break;
        }
      }
    }
    return null;
  }

  async function findOnPsa(it) {
    const c = cardOf(it);
    if (!c || !settings.key) return { certs: [], specs: [] };
    const key = psaKey(it);
    const jp = it.game === 'pokemon-jp';
    const printing = key.endsWith('-rev') ? 'Reverse Holo' : key.endsWith('-1st') ? '1st Edition'
      : 'regular (not reverse holo, not 1st edition)';
    const year = (c.set.date || '').slice(0, 4);
    const short = M.baseName(c.name);
    const variant = (c.name.match(/\(([^)]*)\)/) || [])[1] || '';
    const setShort = c.set.name.replace(/^[A-Z0-9]+:\s*/, '');
    const prompt = `Find this exact trading card's page on PSA's website (psacard.com or psacard.co.jp). PSA's "auction prices" pages show a card's population by grade and recent sales.
- Card: ${c.name} (${c.rarity})
- Card number: ${c.num}
- Set: ${c.set.name}${year ? ` (${year})` : ''}
- Language: ${jp ? 'Japanese (PSA puts JAPANESE in the set name)' : 'English (PSA set name does NOT say JAPANESE)'}
- Printing: ${printing}${variant ? `\n- Variant: ${variant} (PSA usually writes this after a | in the title, e.g. "| ALTERNATE ART")` : ''}

Search, for example: psacard auction prices ${year} ${setShort} ${short} ${c.num.split('/')[0]}
Only use PSA pages for this same card: same card, same number, same language and same printing/variant.
For each matching page give its exact URL, its title, the card number it shows (if any), and up to 5 cert numbers from its sales list.
Never guess or make anything up.
Reply with ONLY this JSON:
{"pages":[{"url":"https://www.psacard.com/auctionprices/...","title":"...","card_number":"...","certs":["12345678"]}]}
or {"pages":[]} if you found no matching PSA page.`;
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': settings.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: 'claude-haiku-5-5',
        max_tokens: 1500,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3, allowed_domains: ['psacard.com', 'psacard.co.jp'] }],
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { msg = (await r.json()).error.message || msg; } catch { /* keep */ }
      throw new Error(msg);
    }
    const j = await r.json();
    const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const o = extractJson(text, 'pages');
    const certs = [], specs = [];
    for (const pg of (o && Array.isArray(o.pages) ? o.pages : [])) {
      const url = String(pg.url || '');
      if (!/^https:\/\/(www\.)?psacard\.(com|co\.jp)\//i.test(url)) continue;
      const m = url.split(/[?#]/)[0].match(/\/(\d{4,10})\/?$/);
      if (m && !specs.some((x) => x.id === m[1])) {
        specs.push({ id: m[1], title: String(pg.title || '').slice(0, 200), number: String(pg.card_number || '').slice(0, 20), url: url.slice(0, 300) });
      }
      for (const x of (Array.isArray(pg.certs) ? pg.certs : [])) {
        const d = String(x).replace(/\D/g, '');
        if (d.length >= 7 && d.length <= 10 && !certs.includes(d)) certs.push(d);
      }
    }
    return { certs: certs.slice(0, 6), specs: specs.slice(0, 3) };
  }

  async function sendPsaRequests() {
    if (sending) { queuePsa(); return; }
    // Cards that are new, or were "not found" and haven't been searched in ~10 days.
    const todo = [];
    const seen = new Set();
    for (const it of list) {
      if (!it.pid) continue;
      const key = psaKey(it);
      if (seen.has(key)) continue;
      seen.add(key);
      const p = psa[key];
      const isNew = !requested.has(key) && !p;
      const retry = p && p.status === 'notfound' && Date.now() - (searched[key] || 0) > RETRY_MS;
      if (isNew || retry) todo.push(it);
    }
    if (!todo.length) return;
    sending = true;
    const want = {};
    let searchError = '';
    try {
      for (const it of todo) {
        const key = psaKey(it);
        let res = found[key];
        if (Array.isArray(res)) res = { certs: res, specs: [] };   // saved by an older version
        // Re-use a recent search if sending it to GitHub failed last time (saves search costs).
        if (!res || Date.now() - (searched[key] || 0) > RETRY_MS) {
          searching.add(key); render();
          try { res = await findOnPsa(it); searched[key] = Date.now(); found[key] = res; } catch (e) { searchError = e.message; res = { certs: [], specs: [] }; }
          searching.delete(key);
          store.set('cs.searched2', searched); store.set('cs.found2', found);
        }
        want[key] = { pid: it.pid, game: it.game, certs: res.certs, specs: res.specs };
      }
      await updateRepoFile('psa-requests.json', (data) => Object.assign(data, want), 'Look up PSA population');
      Object.keys(want).forEach((k) => delete found[k]);
      store.set('cs.found2', found);
      Object.keys(want).forEach((k) => requested.add(k));
      store.set('cs.requested', [...requested]);
      lastRequestAt = Date.now();
      startPolling();
      if (searchError) showError('PSA web search problem: ' + searchError + ' (If it mentions web search, turn it on at console.anthropic.com.)');
    } catch (e) {
      showError('Could not request PSA counts: ' + e.message);
    } finally {
      sending = false;
      searching.clear();
      render();
    }
  }

  // While lookups are running on GitHub, check for new numbers every minute (for up to 20 minutes).
  let pollTimer = null;
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      const waiting = list.some((it) => requested.has(psaKey(it)) && !(psa[psaKey(it)] && psa[psaKey(it)].status && psa[psaKey(it)].status !== 'pending'));
      if (!waiting || Date.now() - lastRequestAt > 20 * 60 * 1000) { clearInterval(pollTimer); pollTimer = null; return; }
      if (document.visibilityState !== 'visible') return;
      await loadPsa();
      render();
    }, 20 * 1000);
  }

  // ---------- versions of the same artwork ----------
  // TCGplayer's data has no artwork field, and names/numbers aren't reliable (reprints can get new
  // numbers; different art can share one). So: gather every printing with the same card name, then
  // have the Claude AI API compare the actual pictures (TCGplayer's image of each, plus your photo)
  // and keep only the same illustration. Results are remembered here and in art-versions.json in
  // your GitHub repository, so each artwork is checked once.
  const ART_FILE = 'art-versions.json';
  const art = store.get('cs.art', {});          // "<game>:<pid>" -> {same:[ids], seen:[ids], best, at}
  const artChecking = new Set();
  const artFailed = {};                          // key -> error message (this session)
  const photos = store.get('cs.photos', {});     // item uid -> small JPEG (base64) of your scan
  const artKey = (game, id) => `${game}:${id}`;
  const cdnImg = (id) => `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`;

  function savePhoto(uid, b64) {
    photos[uid] = b64;
    const keys = Object.keys(photos);
    while (keys.length > 60) delete photos[keys.shift()];   // keep the newest 60
    store.set('cs.photos', photos);
  }

  function versionsOf(it, c) {
    const data = games[it.game];
    const rec = art[artKey(it.game, c.id)];
    let vs;
    if (rec) vs = [c, ...rec.same.map((id) => data.byId.get(id)).filter(Boolean)];
    else vs = M.versions(c, data);                 // before the check: strict name + number + set size
    const seen = new Set();
    vs = vs.filter((v) => !seen.has(v.id) && seen.add(v.id));
    return rankVersions(it, vs);
  }
  // Closest match first: the version that looks most like your photo, then the best fit to what was
  // read off the card (number, set, copyright year, printing), then newest.
  function rankVersions(it, vs) {
    const d = it.detected;
    const best = it.photoBest;
    const score = new Map(vs.map((v) => [v.id, d ? M.scoreFor(d, v) : 0]));
    return vs.slice().sort((a, b) =>
      ((b.id === best) - (a.id === best)) ||
      (score.get(b.id) - score.get(a.id)) ||
      String(b.set.date || '').localeCompare(String(a.set.date || '')) || a.id - b.id);
  }
  function versionLabel(v, current, best) {
    const p = Object.values(v.prices)[0];
    const year = (v.set.date || '').slice(0, 4);
    const name = v.name !== current.name ? `${v.name.replace(/\s+-\s+[A-Za-z]*\d[\w/-]*\s*$/, '')} · ` : '';
    return `${best ? '★ ' : ''}${name}${v.set.name}${year ? ` (${year})` : ''} · #${v.num} · ${v.rarity}${p && p[0] != null ? ` · ${money(p[0])}` : ''}`;
  }
  function versionsHtml(it, c) {
    const key = artKey(it.game, c.id);
    const rec = art[key];
    const vs = versionsOf(it, c);
    const best = it.photoBest;
    const opts = vs.map((v) => `<option value="${v.id}"${v.id === c.id ? ' selected' : ''}>${v.id === c.id ? '✓ ' : ''}${esc(versionLabel(v, c, v.id === best && v.id !== c.id))}</option>`);
    opts.push('<option value="search">Search all cards…</option>');
    let note = '';
    if (artChecking.has(key)) note = '<span class="vnote">Comparing artwork…</span>';
    else if (rec) note = `<span class="vnote ok">Same artwork ✓${it.autoSwitched && best === c.id ? ' · switched to the version closest to your photo' : best && best !== c.id ? ' · ★ = closest to your photo' : ''}</span>`;
    else if (artFailed[key]) note = `<span class="vnote">Artwork check failed: ${esc(artFailed[key])}</span>`;
    return `<div class="versions-wrap"><label class="versions"><span>Version${vs.length > 1 ? ` (${vs.length})` : ''}</span><select data-act="version" aria-label="Choose version">${opts.join('')}</select></label>${note}</div>`;
  }

  /* Ask the Claude AI API which candidates show the same artwork as card c. */
  async function compareArtwork(it, c, cands) {
    const photo = photos[it.uid];
    const content = [{ type: 'text', text:
`You are comparing trading card artwork. Below is a REFERENCE card${photo ? ', then a PHOTO the collector took of their copy (it may show several cards; theirs is the ' + c.name + ')' : ''}, then numbered CANDIDATES from other sets and printings.

Decide which candidates have the SAME ARTWORK as the reference: the same illustration (same drawing, pose, composition and background), even if the card around it differs.
Count as the SAME artwork:
- different holo pattern or finish: cracked ice, cosmos, reverse holo, non-holo, mirror, etched, gold
- stamps or logos added: prerelease, staff, league, set or anniversary logos (e.g. 30th Celebration), "Pokémon Center" stamps
- different border, frame, card text, set symbol, card number, language, jumbo/oversized size
- the same drawing slightly cropped or extended (near-identical)
Count as DIFFERENT artwork: any different illustration of the same Pokémon or character (different pose, scene, angle, style or artist), even with the same name and number. Placeholder or missing images are different.
${photo ? 'Also say which candidate (or "ref") looks most like the exact card in the PHOTO (stamps, holo pattern, border); null if you can\'t tell.' : ''}
Reply with ONLY JSON: {"same":[candidate numbers],"best":${photo ? 'candidate number, "ref" or null' : 'null'}}` },
      { type: 'text', text: `REFERENCE: ${c.name} · ${c.set.name} · #${c.num} · ${c.rarity}` },
      { type: 'image', source: { type: 'url', url: cdnImg(c.id) } },
    ];
    if (photo) {
      content.push({ type: 'text', text: 'PHOTO:' });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: photo } });
    }
    cands.forEach((v, i) => {
      content.push({ type: 'text', text: `CANDIDATE ${i + 1}: ${v.name} · ${v.set.name} · #${v.num} · ${v.rarity}` });
      content.push({ type: 'image', source: { type: 'url', url: cdnImg(v.id) } });
    });
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': settings.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model: settings.model || DEFAULT_MODEL, max_tokens: 400, messages: [{ role: 'user', content }] }),
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { msg = (await r.json()).error.message || msg; } catch { /* keep */ }
      const e = new Error(msg); e.status = r.status; throw e;
    }
    const j = await r.json();
    const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const o = extractJson(text, 'same');
    if (!o || !Array.isArray(o.same)) throw new Error('unexpected reply');
    const same = [...new Set(o.same.map(Number).filter((n) => n >= 1 && n <= cands.length))].map((n) => cands[n - 1].id);
    let best = null;
    if (o.best === 'ref') best = c.id;
    else if (Number(o.best) >= 1 && Number(o.best) <= cands.length && same.includes(cands[Number(o.best) - 1].id)) best = cands[Number(o.best) - 1].id;
    return { same, best };
  }

  // Images that don't load are left out before asking (a broken image would fail the whole request).
  function imageLoads(url) {
    return new Promise((res) => {
      const im = new Image();
      const t = setTimeout(() => res(false), 8000);
      im.onload = () => { clearTimeout(t); res(im.naturalWidth > 20); };
      im.onerror = () => { clearTimeout(t); res(false); };
      im.src = url;
    });
  }

  async function checkArtwork(it) {
    const c = cardOf(it);
    const data = games[it.game];
    if (!c || !data || !settings.key) return;
    const key = artKey(it.game, c.id);
    let cands = M.artCandidates(c, data, 40);
    const prev = art[key];
    if (prev && cands.every((v) => prev.seen.includes(v.id))) return;   // nothing new since last check
    artChecking.add(key); render();
    try {
      if (!cands.length) { art[key] = { same: [], seen: [], best: null, at: Date.now() }; return; }
      const ok = await Promise.all(cands.map((v) => imageLoads(cdnImg(v.id))));
      const shown = cands.filter((_, i) => ok[i]);
      let result = { same: [], best: null };
      if (shown.length) {
        try { result = await compareArtwork(it, c, shown); }
        catch (e) {
          // If the server couldn't fetch an image, try once more with half the candidates at a time.
          if (e.status === 400 && /image|url|fetch/i.test(e.message) && shown.length > 1) {
            const half = Math.ceil(shown.length / 2);
            const a = await compareArtwork(it, c, shown.slice(0, half)).catch(() => ({ same: [], best: null }));
            const b = await compareArtwork(it, c, shown.slice(half)).catch(() => ({ same: [], best: null }));
            result = { same: [...a.same, ...b.same], best: a.best || b.best };
          } else throw e;
        }
      }
      const rec = { same: result.same, seen: cands.map((v) => v.id), best: result.best, at: Date.now() };
      art[key] = rec;
      // Same artwork works both ways: record the group for every member too.
      const group = [c.id, ...rec.same];
      for (const id of rec.same) {
        art[artKey(it.game, id)] = { same: group.filter((x) => x !== id), seen: rec.seen.filter((x) => x !== id).concat(c.id), best: null, at: rec.at };
      }
      store.set('cs.art', art);
      delete artFailed[key];
      if (result.best && photos[it.uid]) {
        it.photoBest = result.best;
        const nb = data.byId.get(result.best);
        if (nb && result.best !== c.id && !it.userPicked) {
          it.pid = nb.id;
          it.printing = M.pickPrinting(nb.prices, it.detected?.finish, it.detected?.variant);
          it.check = false;
          it.autoSwitched = true;
        }
        saveList();
      }
      saveArtToRepo(group.map((id) => artKey(it.game, id)));
    } catch (e) {
      artFailed[key] = e.message;
    } finally {
      artChecking.delete(key);
      render();
    }
  }

  let artSaveKeys = new Set(), artSaveTimer = null;
  function saveArtToRepo(keys) {
    if (!settings.ghToken || !settings.ghRepo) return;
    keys.forEach((k) => artSaveKeys.add(k));
    clearTimeout(artSaveTimer);
    artSaveTimer = setTimeout(async () => {
      const ks = [...artSaveKeys]; artSaveKeys = new Set();
      try {
        await updateRepoFile(ART_FILE, (d) => { for (const k of ks) if (art[k]) d[k] = { same: art[k].same, seen: art[k].seen, at: art[k].at }; }, 'Remember same-artwork versions');
      } catch { ks.forEach((k) => artSaveKeys.add(k)); }
    }, 2000);
  }
  async function loadArt() {
    if (!settings.ghRepo) return;
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${settings.ghRepo}/main/${ART_FILE}?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return;
      const remote = await r.json();
      for (const [k, v] of Object.entries(remote || {})) {
        if (v && Array.isArray(v.same) && (!art[k] || (v.at || 0) > (art[k].at || 0))) art[k] = { ...v, best: art[k] ? art[k].best : null };
      }
      store.set('cs.art', art);
    } catch { /* offline or no file yet */ }
  }

  let artQueueTimer = null, artRunning = false;
  function queueArtChecks() {
    clearTimeout(artQueueTimer);
    artQueueTimer = setTimeout(runArtChecks, 600);
  }
  async function runArtChecks() {
    if (artRunning || !settings.key) return;
    artRunning = true;
    try {
      const seen = new Set();
      for (const it of [...list]) {
        const c = cardOf(it);
        if (!c) continue;
        const key = artKey(it.game, c.id);
        if (seen.has(key) || artFailed[key]) continue;
        seen.add(key);
        await checkArtwork(it);
      }
    } finally { artRunning = false; }
  }

  $('#list').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-act="version"]');
    if (!sel) return;
    sel.blur();
    const it = list.find((x) => x.uid === sel.closest('.item').dataset.uid);
    if (!it) return;
    if (sel.value === 'search') { render(); openPicker(it); return; }
    const c = games[it.game] && games[it.game].byId.get(Number(sel.value));
    if (!c || c.id === it.pid) return;
    it.pid = c.id;
    it.check = false;
    it.userPicked = true;
    it.autoSwitched = false;
    it.printing = M.pickPrinting(c.prices, it.detected?.finish, it.detected?.variant);
    saveList(); render(); queuePsa(); queueArtChecks();
  });

  $('#list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const it = list.find((x) => x.uid === btn.closest('.item').dataset.uid);
    if (!it) return;
    const act = btn.dataset.act;
    if (act === 'remove') { list = list.filter((x) => x !== it); delete photos[it.uid]; store.set('cs.photos', photos); saveList(); render(); }
    if (act === 'printing') { it.printing = btn.dataset.p; saveList(); render(); queuePsa(); }
    if (act === 'change') openPicker(it);
    if (act === 'psa') openPsa(it);
    if (act === 'setlink') pasteSetLink(it);
  });

  // ---------- scanning ----------
  async function resizeImage(file, max = 1400, quality = 0.85) {
    const url = URL.createObjectURL(file);
    try {
      const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not open that photo.')); i.src = url; });
      const scale = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(im.naturalWidth * scale);
      cv.height = Math.round(im.naturalHeight * scale);
      cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/jpeg', quality).split(',')[1];
    } finally { URL.revokeObjectURL(url); }
  }

  const PROMPT = `You are identifying trading cards so their prices can be looked up on TCGplayer.
Identify every Pokémon TCG or One Piece Card Game card that is fully or mostly visible in the photo. Read the printed text carefully, especially the collector number (bottom corner), the set code or set symbol, and the copyright year along the bottom edge: reprints often have the same name and number as the original, and the copyright year and any anniversary logo are how to tell them apart.
Reply with ONLY a JSON object, no other text, in this shape:
{"cards":[{
 "game": "pokemon" | "onepiece" | "other",
 "language": "en" | "ja" | "other",
 "name": "card name as printed; for Japanese cards give the English name",
 "number": "collector number exactly as printed, e.g. 025/165, 4/102, SWSH050, SVP 044, TG05/TG30, OP05-119, ST01-012, P-001",
 "set_name": "set name if you can tell, else empty",
 "set_code": "set code printed on the card if visible (e.g. SVI, PAL, MEW, sv2a, OP05), else empty",
 "finish": "holo" | "reverse holo" | "non-holo" | "unknown",
 "variant": "short notes such as: alternate art, parallel, manga, full art, special illustration rare, gold, 1st edition, shadowless, promo stamp, or empty",
 "copyright_year": "the copyright line printed along the bottom edge, e.g. ©2010 Pokémon, or ©2026 for a new reprint; copy the years you can read, else empty",
 "reprint_mark": "describe any anniversary / celebration logo, stamp or reprint marking on the card (e.g. 30th Celebration logo), else empty",
 "confidence": 0.0
}]}
If no card is visible, reply {"cards":[]}.`;

  async function identify(b64) {
    if (!settings.key) throw new Error('Add your Claude AI API key in Settings first.');
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': settings.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: settings.model || DEFAULT_MODEL,
        max_tokens: 1500,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
          { type: 'text', text: PROMPT },
        ] }],
      }),
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { msg = (await r.json()).error.message || msg; } catch { /* keep */ }
      if (r.status === 401) msg = 'Your Claude AI API key was rejected. Check it in Settings.';
      throw new Error('Card reading failed: ' + msg);
    }
    const j = await r.json();
    const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b < 0) throw new Error('Could not read the card. Try a closer, sharper photo.');
    return (JSON.parse(text.slice(a, b + 1)).cards || []);
  }

  function datasetFor(d) {
    if (d.game === 'onepiece') return 'onepiece';
    if (d.game === 'pokemon') return d.language === 'ja' ? 'pokemon-jp' : 'pokemon';
    return null;
  }

  async function addDetected(d) {
    let game = datasetFor(d);
    if (!game) return null;
    let data = await loadGame(game);
    let results = M.match(d, data);
    // Japanese/English guess can be wrong: try the other Pokémon list if the match is weak.
    if (game.startsWith('pokemon') && (!results.length || results[0].score < 60)) {
      const other = game === 'pokemon' ? 'pokemon-jp' : 'pokemon';
      try {
        const od = await loadGame(other);
        const or = M.match(d, od);
        if (or.length && (!results.length || or[0].score > results[0].score)) { game = other; data = od; results = or; }
      } catch { /* other list missing */ }
    }
    const item = {
      uid: uid(), game, added: Date.now(), detected: d,
      pid: results.length ? results[0].card.id : null,
      candidates: results.map((r) => r.card.id),
      check: !M.isConfident(results),
    };
    if (!item.pid) return { item, unmatched: true };
    item.printing = M.pickPrinting(results[0].card.prices, d.finish, d.variant);
    return { item };
  }

  async function handleFiles(files) {
    showError('');
    if (!files || !files.length) return;
    if (!settings.key) { showError('Add your Claude AI API key in Settings to scan cards.'); openSettings(); return; }
    const misses = [];
    let added = 0;
    for (let i = 0; i < files.length; i++) {
      try {
        busy(files.length > 1 ? `Reading photo ${i + 1} of ${files.length}…` : 'Reading card…');
        const b64 = await resizeImage(files[i]);
        const small = await resizeImage(files[i], 520, 0.6).catch(() => null);
        const found = await identify(b64);
        if (!found.length) { misses.push('No card found in the photo.'); continue; }
        busy('Matching to TCGplayer…');
        for (const d of found) {
          const res = await addDetected(d);
          if (!res) { misses.push(`${d.name || 'A card'} isn't Pokémon or One Piece.`); continue; }
          if (res.unmatched) { misses.push(`Couldn't match “${d.name} ${d.number || ''}”. Use Search to add it.`); continue; }
          list.unshift(res.item); added++;
          if (small) savePhoto(res.item.uid, small);
        }
        saveList(); render();
      } catch (e) {
        misses.push(e.message || String(e));
      }
    }
    busy('');
    if (added) { queuePsa(); queueArtChecks(); }
    if (misses.length) showError(misses.join(' '));
    if (added) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $('#in-camera').addEventListener('change', (e) => { handleFiles([...e.target.files]); e.target.value = ''; });
  $('#in-library').addEventListener('change', (e) => { handleFiles([...e.target.files]); e.target.value = ''; });

  // ---------- pick / change / search ----------
  let pickTarget = null; // item being changed, or null when adding by search
  const dlgPick = $('#dlg-pick');

  function pickRow(c, current) {
    const p = Object.values(c.prices)[0];
    return `<button class="pick ${current ? 'current' : ''}" data-pid="${c.id}">
      <img src="${img(c.id)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <span><span class="p-name">${esc(c.name)}</span><br><span class="p-sub">${esc(c.set.name)} · #${esc(c.num)} · ${esc(c.rarity)}</span></span>
      <span class="p-price">${money(p ? p[0] : null)}</span></button>`;
  }

  async function showPickResults() {
    const game = $('#pick-game').value;
    const box = $('#pick-results');
    let data;
    try { data = await loadGame(game); } catch { box.innerHTML = '<p class="muted">Price data for this game isn’t available yet.</p>'; return; }
    const q = $('#pick-query').value.trim();
    let cards;
    if (q) cards = M.search(q, data).map((r) => r.card);
    else if (pickTarget && pickTarget.game === game && cardOf(pickTarget)) cards = versionsOf(pickTarget, cardOf(pickTarget));
    else cards = [];
    box.innerHTML = cards.length
      ? cards.map((c) => pickRow(c, pickTarget && c.id === pickTarget.pid)).join('')
      : `<p class="muted small">${q ? 'No matches. Try fewer words, or just the number.' : 'Type a card name, number or set.'}</p>`;
    if (!q && cards.length && pickTarget) box.insertAdjacentHTML('afterbegin', `<p class="muted small">${art[artKey(pickTarget.game, pickTarget.pid)] ? 'Versions with the same artwork. Type to search all cards.' : 'Likely versions (artwork not checked yet). Type to search all cards.'}</p>`);
  }

  function openPicker(item) {
    pickTarget = item || null;
    $('#pick-title').textContent = item ? 'Choose the right card' : 'Add a card by search';
    const d = item && item.detected;
    $('#pick-detected').textContent = d ? `Read from photo: ${d.name || '?'} ${d.number ? '#' + d.number : ''}${d.variant ? ' · ' + d.variant : ''}` : '';
    $('#pick-game').value = item ? item.game : ($('#pick-game').value || 'pokemon');
    $('#pick-query').value = '';
    showPickResults();
    openSheet(dlgPick);
    if (!item) setTimeout(() => $('#pick-query').focus(), 50);
  }

  let qTimer;
  $('#pick-query').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(showPickResults, 200); });
  $('#pick-game').addEventListener('change', showPickResults);
  $('#pick-results').addEventListener('click', (e) => {
    const b = e.target.closest('.pick');
    if (!b) return;
    const game = $('#pick-game').value;
    const c = games[game].byId.get(Number(b.dataset.pid));
    if (pickTarget) {
      pickTarget.game = game;
      pickTarget.pid = c.id;
      pickTarget.check = false;
      pickTarget.userPicked = true;
      pickTarget.autoSwitched = false;
      pickTarget.printing = M.pickPrinting(c.prices, pickTarget.detected?.finish, pickTarget.detected?.variant);
    } else {
      list.unshift({ uid: uid(), game, pid: c.id, added: Date.now(), detected: null, candidates: [c.id], check: false,
        printing: M.pickPrinting(c.prices, '', '') });
    }
    saveList(); render(); closeSheet(dlgPick); queuePsa(); queueArtChecks();
  });
  $('#btn-search').addEventListener('click', () => openPicker(null));

  // ---------- PSA linking ----------
  const dlgPsa = $('#dlg-psa');
  let psaTarget = null;

  function b64encode(str) { return btoa(unescape(encodeURIComponent(str))); }
  function b64decode(b64) { return decodeURIComponent(escape(atob(b64.replace(/\s/g, '')))); }

  // Read-modify-write a JSON file in your GitHub repository (retries once if two saves collide).
  async function updateRepoFile(path, mutate, message, attempt = 0) {
    if (!settings.ghToken || !settings.ghRepo) throw new Error('Add your GitHub token and repository in Settings first.');
    const url = `https://api.github.com/repos/${settings.ghRepo}/contents/${path}`;
    const headers = { Authorization: `Bearer ${settings.ghToken}`, Accept: 'application/vnd.github+json' };
    let sha, data = {};
    const r = await fetch(url, { headers, cache: 'no-store' });
    if (r.ok) { const j = await r.json(); sha = j.sha; data = JSON.parse(b64decode(j.content) || '{}'); }
    else if (r.status === 401) throw new Error('GitHub rejected the token. Open Settings and tap “Test GitHub connection” to see why.');
    else if (r.status !== 404) throw new Error(`GitHub said ${r.status}. Check the token and repository name.`);
    mutate(data);
    const put = await fetch(url, {
      method: 'PUT', headers,
      body: JSON.stringify({ message, content: b64encode(JSON.stringify(data, null, 2) + '\n'), sha }),
    });
    if ((put.status === 409 || put.status === 422) && attempt < 2) return updateRepoFile(path, mutate, message, attempt + 1);
    if (!put.ok) {
      let m = `GitHub said ${put.status}.`;
      try { m += ' ' + (await put.json()).message; } catch { /* keep */ }
      throw new Error(m);
    }
  }

  function openPsa(item) {
    psaTarget = item;
    const c = cardOf(item);
    $('#psa-card').textContent = c ? `${c.name} · ${c.set.name} · #${c.num}${item.printing ? ' · ' + item.printing : ''}` : '';
    const linked = psa[psaKey(item)];
    $('#psa-cert').value = linked && linked.cert ? linked.cert : '';
    $('#psa-unlink').hidden = !(linked && linked.source === 'manual');
    $('#psa-msg').textContent = linked && linked.certDesc
      ? `Matched to PSA: ${linked.certDesc}${linked.source !== 'manual' ? ' (found automatically). If that’s the wrong card, enter the right cert below.' : ''}`
      : 'Normally found automatically. Only enter a cert if it can’t find one or picked the wrong card.';
    const q = c ? `PSA ${M.baseName(c.name)} ${c.num.split('/')[0]} ${c.set.name}` : 'PSA';
    $('#psa-find').href = `https://www.psacard.com/auctionprices/search?q=${encodeURIComponent(q.replace(/^PSA\s+/, ''))}`;
    openSheet(dlgPsa);
  }

  async function savePsa(cert) {
    const it = psaTarget;
    $('#psa-msg').textContent = 'Saving…';
    try {
      const key = psaKey(it);
      await updateRepoFile('psa-links.json', (links) => { if (cert) links[key] = cert; else delete links[key]; }, 'Update PSA cert link');
      delete psa[key];
      requested.add(key); store.set('cs.requested', [...requested]);
      lastRequestAt = Date.now(); startPolling();
      render(); closeSheet(dlgPsa);
    } catch (e) {
      $('#psa-msg').textContent = e.message;
    }
  }
  $('#psa-save').addEventListener('click', () => {
    const cert = $('#psa-cert').value.replace(/\D/g, '');
    if (cert.length < 6) { $('#psa-msg').textContent = 'That doesn’t look like a PSA cert number.'; return; }
    savePsa(cert);
  });
  $('#psa-unlink').addEventListener('click', () => savePsa(''));

  // ---------- settings ----------
  const dlgSet = $('#dlg-settings');
  function openSettings() {
    $('#set-test-out').textContent = '';
    $('#set-key').value = settings.key;
    $('#set-model').value = settings.model || DEFAULT_MODEL;
    $('#set-gh').value = settings.ghToken;
    $('#set-repo').value = settings.ghRepo;
    const g = meta && meta.games ? Object.entries(meta.games).map(([k, v]) => `${GAME_LABEL[k] || k}: ${v.cards.toLocaleString()} cards`).join(' · ') : 'No price data loaded.';
    $('#set-data').textContent = `${g} · App version ${APP_VERSION}`;
    openSheet(dlgSet);
  }
  $('#btn-settings').addEventListener('click', openSettings);

  // Keys only ever contain letters, numbers, "_" and "-": drop anything else a paste might carry along
  // (spaces, line breaks, invisible characters).
  function cleanKey(v) { return String(v || '').replace(/[^A-Za-z0-9_-]/g, ''); }
  function cleanRepo(v) {
    return String(v || '').trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/, '')
      .replace(/\/+$/, '').replace(/\s+/g, '');
  }
  $('#set-show').addEventListener('click', () => {
    const on = !$('#set-gh').classList.contains('shown');
    ['#set-key', '#set-gh'].forEach((id) => $(id).classList.toggle('shown', on));
    $('#set-show').textContent = on ? 'Hide keys' : 'Show keys';
  });

  async function testGitHub() {
    const out = $('#set-test-out');
    const token = cleanKey($('#set-gh').value);
    const repo = cleanRepo($('#set-repo').value);
    const lines = [];
    const say = (t) => { lines.push(t); out.textContent = lines.join('\n'); };
    out.textContent = 'Testing…';
    if (!token) { out.textContent = '✗ The GitHub token field is empty.'; return; }
    say(`Token starts with “${token.slice(0, 12)}…” and is ${token.length} characters long.`);
    if (!/^(github_pat_|ghp_)/.test(token)) say('✗ GitHub tokens start with “github_pat_”. This looks like something else was pasted.');
    else if (token.startsWith('github_pat_') && token.length < 80) say('✗ That’s shorter than a full token (usually about 93 characters). Part of it may be missing.');
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
    try {
      const u = await fetch('https://api.github.com/user', { headers, cache: 'no-store' });
      if (u.status === 401) {
        say('✗ GitHub says this token is not valid (“Bad credentials”). It was probably regenerated or deleted after it was copied, or has expired. Create a fresh token, copy it, and paste it here.');
        return;
      }
      if (u.ok) say(`✓ GitHub accepts the token (account: ${(await u.json()).login}).`);
      if (!repo) { say('✗ The repository field is empty. It should be: yourname/card-scanner'); return; }
      const r = await fetch(`https://api.github.com/repos/${repo}`, { headers, cache: 'no-store' });
      if (r.status === 404) { say(`✗ The token can’t see “${repo}”. Check the repository name, and that the token’s Repository access includes it.`); return; }
      if (!r.ok) { say(`✗ GitHub answered ${r.status} for “${repo}”.`); return; }
      say(`✓ Repository “${repo}” found.`);
      const c = await fetch(`https://api.github.com/repos/${repo}/contents/psa-requests.json`, { headers, cache: 'no-store' });
      if (c.ok || c.status === 404) say('✓ The token can read your files. If saving still fails, give the token “Contents: Read and write” permission.');
      else say(`✗ Reading files failed (${c.status}). Give the token “Contents: Read and write” permission.`);
      say('Tap Save to use these settings.');
    } catch (e) {
      say('✗ Couldn’t reach GitHub: ' + e.message);
    }
  }
  $('#set-test').addEventListener('click', testGitHub);
  $('#set-save').addEventListener('click', () => {
    settings.key = cleanKey($('#set-key').value);
    settings.model = $('#set-model').value;
    settings.ghToken = cleanKey($('#set-gh').value);
    settings.ghRepo = cleanRepo($('#set-repo').value);
    store.set('cs.settings', settings);
    closeSheet(dlgSet);
    showError('');
    render();
    queuePsa();
  });
  $('#btn-clear').addEventListener('click', () => {
    if (!list.length || !confirm(`Remove all ${list.length} cards from the list?`)) return;
    list = []; saveList(); render(); closeSheet(dlgSet);
  });
  $('#btn-export').addEventListener('click', async () => {
    const rows = [['Name', 'Game', 'Set', 'Released', 'Number', 'Rarity', 'Printing', 'Market Price', 'PSA pop report', 'TCGplayer']];
    for (const it of list) {
      const c = cardOf(it); if (!c) continue;
      rows.push([c.name, GAME_LABEL[it.game], c.set.name, c.set.date, c.num, c.rarity, it.printing || '', marketOf(it, c) ?? '', (setLinks[setKey(it.game, c)] || {}).url || '', `https://www.tcgplayer.com/product/${c.id}`]);
    }
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const name = `cards-${new Date().toISOString().slice(0, 10)}.csv`;
    const file = new File([csv], name, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Card list' }); return; } catch { /* cancelled */ }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // ---------- closing sheets ----------
  // The ✕ button closes its sheet; tapping the dimmed area is handled by the overlay above.
  document.querySelectorAll('dialog.sheet').forEach((d) => {
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { e.preventDefault(); closeSheet(d); }
    });
  });

  // ---------- start ----------
  async function start() {
    document.querySelectorAll('dialog').forEach((dl) => dl.removeAttribute('open'));
    unlockScreen();
    render();
    await Promise.all([loadMeta(), loadSetLinks(), loadArt()]);
    const needed = [...new Set(list.map((i) => i.game))];
    await Promise.allSettled(needed.map(loadGame));
    render();
    queuePsa();
    queueArtChecks();
    if (!settings.key) showError('Welcome! Open Settings (gear icon) and add your Claude AI API key to start scanning.');
    // Warm up the rest in the background so the first scan is quick.
    setTimeout(() => ['pokemon', 'onepiece', 'pokemon-jp'].forEach((g) => loadGame(g).catch(() => {})), 1500);
  }
  // Pick up fresh PSA numbers when the app comes back to the foreground.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadPsa().then(render);
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  start();
})();
