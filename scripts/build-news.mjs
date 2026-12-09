// Raccoglie le notizie lato server (nessun limite CORS) e scrive news.json.
// Eseguito da GitHub Actions ogni 30 minuti. Nessuna dipendenza esterna (Node 20+).
import { readFile, writeFile } from 'node:fs/promises';

const TIMEOUT_MS = 15000;
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const GN = q => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=it&gl=IT&ceid=IT:it`;

const F = {
  parma: /parma.*(calcio|serie|gilardino|tardini|crociat|gol|partita|mercato|allenat|squadra|rosa)|(calcio|serie a|gilardino|tardini|crociat|mercato).*parma/i,
  rap: /rap|trap|hip[ -]?hop|dissing|fimi|album|freestyle/i,
  banche: /cr[ée]dit agricole|banc[ahe]|bce|tass[oi]|spread|btp|mutu|covered bond|bankitalia|banca d'italia/i,
  citta: /parma/i,
  ai: /anthropic|claude|intelligenza artificiale/i,
};

const CATS = [
  { id: 'calcio', name: 'Calcio generale', gq: '"Serie A" OR calciomercato OR "Champions League"', feeds: [
    { name: 'Google News', url: GN('"Serie A" OR calciomercato OR "Champions League"') },
    { name: 'TuttoMercatoWeb', url: 'https://www.tuttomercatoweb.com/rss/' },
    { name: 'ANSA Sport', url: 'https://www.ansa.it/sito/notizie/sport/sport_rss.xml', f: /calcio|serie a|champions|mercato|scudetto|allenatore/i },
    { name: 'Gazzetta dello Sport', url: 'https://www.gazzetta.it/rss/home.xml', f: /calcio|serie a|champions|mercato|scudetto|allenatore/i },
  ]},
  { id: 'parma', name: 'Parma Calcio', gq: '"Parma Calcio" OR "Parma" serie A', feeds: [
    { name: 'Google News', url: GN('"Parma Calcio" OR "Parma" serie A'), f: F.parma },
    { name: 'ParmaLive', url: 'https://www.parmalive.com/rss' },
    { name: 'ParmaLive Mercato', url: 'https://www.parmalive.com/rss/?section=33' },
    { name: 'TuttoMercatoWeb', url: 'https://www.tuttomercatoweb.com/rss/', f: /parma/i },
    { name: 'ANSA Sport', url: 'https://www.ansa.it/sito/notizie/sport/sport_rss.xml', f: /parma/i },
  ]},
  { id: 'rap', name: 'Rap Italia', gq: '"rap italiano" OR "hip hop italiano" OR "trap italiana"', feeds: [
    { name: 'Google News', url: GN('"rap italiano" OR "hip hop italiano" OR "trap italiana"'), f: F.rap },
    { name: 'Hano', url: 'https://www.hano.it/feed/' },
    { name: 'Rolling Stone Italia', url: 'https://www.rollingstone.it/feed/', f: /rap|trap|hip hop|album|dissing|fimi|classifica/i },
  ]},
  { id: 'banche', name: 'Banche & CA', gq: '"Crédit Agricole Italia" OR "Credit Agricole" OR "banche italiane" OR "BCE tassi"', feeds: [
    { name: 'Google News', url: GN('"Crédit Agricole Italia" OR "Credit Agricole" OR "banche italiane" OR "BCE tassi"'), f: F.banche },
    { name: 'BCE', url: 'https://www.ecb.europa.eu/rss/press.html' },
    { name: 'Banca d\'Italia', url: 'https://www.bancaditalia.it/util/index.rss.html?sezione=/media/notizia&lingua=it' },
    { name: 'ANSA Economia', url: 'https://www.ansa.it/sito/notizie/economia/economia_rss.xml', f: /banc|bce|tass|credit|agricole|mutu|spread|btp/i },
    { name: 'Il Sole 24 Ore Finanza', url: 'https://www.ilsole24ore.com/rss/finanza.xml', f: /banc|bce|tass|credit|agricole|mutu|spread|btp/i },
  ]},
  { id: 'citta', name: 'Parma & Industria', gq: 'Parma (economia OR industria OR imprese OR cronaca)', feeds: [
    { name: 'Google News', url: GN('Parma (economia OR industria OR imprese OR cronaca)'), f: F.citta },
    { name: 'ParmaToday', url: 'https://www.parmatoday.it/rss' },
    { name: 'ParmaLive', url: 'https://www.parmalive.com/rss' },
    { name: 'ANSA Emilia-Romagna', url: 'https://www.ansa.it/emiliaromagna/notizie/emiliaromagna_rss.xml', f: /parma/i },
  ]},
  { id: 'ai', name: 'AI & Anthropic', gq: 'Anthropic OR "Claude AI" OR "intelligenza artificiale"', feeds: [
    { name: 'Google News', url: GN('Anthropic OR "Claude AI" OR "intelligenza artificiale"'), f: F.ai },
    { name: 'Anthropic (mirror)', url: 'https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml' },
    { name: 'Claude News (mirror)', url: 'https://raw.githubusercontent.com/alan-turing-institute/ai-rss-feeds/main/feeds/claude-news.xml' },
    { name: 'OpenAI', url: 'https://openai.com/news/rss.xml' },
    { name: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml' },
    { name: 'Hacker News', kind: 'hn', url: 'https://hn.algolia.com/api/v1/search_by_date?query=anthropic%20OR%20claude&tags=story&hitsPerPage=30' },
  ]},
];

const get = async (url) => {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; BrigoDashboard/1.0)', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, application/json, */*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
};

const dec = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&amp;/g, '&').trim();

const tag = (x, n) => { const m = x.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i')); return m ? dec(m[1]) : ''; };

// Google News mette la testata alla fine del titolo: "Titolo - Testata"
const splitTitle = raw => { const m = String(raw).match(/^(.*\S)\s+-\s+([^-]+)$/); return m ? [m[1].trim(), m[2].trim()] : [String(raw).trim(), '']; };

function parseFeed(xml) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/(item|entry)>/gi) || [];
  return blocks.map(b => {
    let link = tag(b, 'link');
    if (!link) { const h = b.match(/<link[^>]*href="([^"]+)"/i); link = h ? dec(h[1]) : ''; }
    const [title, s] = splitTitle(tag(b, 'title'));
    return { title, source: tag(b, 'source') || s, link, date: Date.parse(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated')) };
  }).filter(x => x.title && /^https?:\/\//.test(x.link) && Number.isFinite(x.date));
}

async function fetchSource(s) {
  if (s.kind === 'hn') {
    const j = JSON.parse(await get(s.url));
    return (j.hits || []).map(h => ({ title: h.title || '', source: 'Hacker News',
      link: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, date: (h.created_at_i || 0) * 1000 }))
      .filter(x => x.title && x.date);
  }
  const items = parseFeed(await get(s.url));
  return s.f ? items.filter(x => s.f.test(x.title)) : items;
}

// Chiave GNews opzionale, letta dai Secrets del repository (mai nel codice)
if (process.env.GNEWS_KEY) {
  for (const c of CATS) c.feeds.push({ name: 'GNews', kind: 'gnews',
    url: `https://gnews.io/api/v4/search?q=${encodeURIComponent(c.gq)}&lang=it&country=it&max=10&sortby=publishedAt&apikey=${encodeURIComponent(process.env.GNEWS_KEY)}` });
}

// Se una categoria non restituisce nulla, conserva le ultime notizie già salvate
let previous = {};
try { previous = JSON.parse(await readFile('news.json', 'utf8')).categories || {}; } catch {}

const now = Date.now();
const out = { updated: new Date(now).toISOString(), categories: {} };

for (const cat of CATS) {
  const res = await Promise.allSettled(cat.feeds.map(fetchSource));
  const ok = [], failed = [], seen = new Set(), items = [];
  res.forEach((r, i) => {
    const name = cat.feeds[i].name;
    if (r.status === 'fulfilled' && r.value.length) {
      ok.push(name);
      for (const a of r.value) {
        const key = a.link.split('?')[0];
        if (seen.has(key) || now - a.date > MAX_AGE_MS || a.date > now + 600000) continue;
        seen.add(key);
        items.push({ ...a, source: a.source || name });
      }
    } else failed.push(name);
  });
  items.sort((a, b) => b.date - a.date);
  const kept = items.length ? items.slice(0, 60) : (previous[cat.id]?.items || []).filter(a => now - a.date <= MAX_AGE_MS);
  out.categories[cat.id] = { name: cat.name, ok, failed, items: kept };
  console.log(`${cat.id}: fonti ok [${ok.join(', ') || '-'}] · fallite [${failed.join(', ') || '-'}] · notizie ${kept.length}`);
}

await writeFile('news.json', JSON.stringify(out, null, 1) + '\n');
console.log('news.json scritto');
