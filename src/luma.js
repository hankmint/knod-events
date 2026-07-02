// Event Import engine (local scraping). Deterministic parsing of event pages —
// Luma, Eventbrite, Partiful, Meetup, Ticketmaster — via JSON-LD / __NEXT_DATA__ / OG.
// Runs on the user's machine, so sites that block cloud IPs (Meetup, Ticketmaster) work here.

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// ── API key gating ────────────────────────────────────────────────────────────
const GATE = (process.env.KNOD_API_URL || 'https://import.knod.ai').trim().replace(/\/$/, '');

export function getKey(explicit) { return (explicit || process.env.KNOD_API_KEY || '').trim(); }

export async function validateKey(key) {
  if (!key) return { ok: false, error: 'An API key is required. Set KNOD_API_KEY (or pass --key). Get one at https://import.knod.ai#pricing' };
  try {
    const r = await fetch(`${GATE}/api/me?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(12000) });
    const d = await r.json();
    if (d.error) return { ok: false, error: `${d.error} Manage your key at https://import.knod.ai/dashboard` };
    if (d.active === false) return { ok: false, error: 'API key is inactive. Check your subscription at https://import.knod.ai/dashboard' };
    // Free plan (overage 0) is hard-capped: stop before scraping once the monthly allotment is used.
    if ((d.overage ?? 0) === 0 && (d.monthUsage ?? 0) >= (d.included ?? 100)) {
      return { ok: false, error: `Free plan limit reached (${d.included ?? 100} imports/mo). Upgrade to Pro at https://import.knod.ai/dashboard` };
    }
    return { ok: true, plan: d.plan };
  } catch {
    return { ok: false, error: 'Could not reach the license server (import.knod.ai).' };
  }
}

export async function reportUsage(key, n) {
  try { await fetch(`${GATE}/api/cli-usage?key=${encodeURIComponent(key)}&n=${n}`, { signal: AbortSignal.timeout(8000) }); } catch { /* best-effort */ }
}

export function validateUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new Error('Invalid URL.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http/https URLs are supported.');
  return u;
}

export async function fetchHtml(url, attempt = 0) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (e) {
    if (attempt < 1) return fetchHtml(url, attempt + 1);
    throw new Error(`Couldn't fetch ${url} (${e.message})`);
  }
}

function extractNextData(html) {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
function splitIso(iso) {
  if (typeof iso !== 'string') return {};
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/);
  return m ? { date: m[1], time: m[2] } : {};
}
function firstStr(v) {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (v && typeof v === 'object') return firstStr(v.url) || firstStr(v.cover_url) || firstStr(v.cover_image_url) || firstStr(v.image) || firstStr(v.text);
  return undefined;
}
function fullAddress(geo) {
  if (!geo || typeof geo !== 'object') return undefined;
  if (typeof geo.full_address === 'string' && geo.full_address.trim()) return geo.full_address.trim();
  if (geo.localized && typeof geo.localized === 'object') {
    for (const v of Object.values(geo.localized)) {
      if (v && typeof v === 'object' && typeof v.full_address === 'string' && v.full_address.trim()) return v.full_address.trim();
    }
  }
  return [geo.address, geo.city, geo.region, geo.country].filter((s) => typeof s === 'string' && s.trim()).join(', ') || undefined;
}
function deepFullAddress(data) {
  let best;
  const seen = new Set();
  const walk = (v, d = 0) => {
    if (d > 12 || !v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) { v.forEach((x) => walk(x, d + 1)); return; }
    if (typeof v.full_address === 'string' && v.full_address.trim() && (!best || v.full_address.trim().length > best.length)) best = v.full_address.trim();
    for (const c of Object.values(v)) if (c && typeof c === 'object') walk(c, d + 1);
  };
  walk(data);
  return best;
}
function og(html, prop) {
  const m = html.match(new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]+content=["']([^"']+)["']`, 'i'))
    || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:${prop}["']`, 'i'));
  return m ? m[1] : undefined;
}
function jsonLdEvents(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  const isEventType = (t) => typeof t === 'string' ? (t.includes('Event') || t === 'Festival') : Array.isArray(t) ? t.some(isEventType) : false;
  while ((m = re.exec(html))) {
    let parsed;
    try { parsed = JSON.parse(m[1]); } catch { continue; }
    const cands = Array.isArray(parsed) ? parsed : parsed && parsed['@graph'] ? parsed['@graph'] : [parsed];
    for (const c of cands) if (c && isEventType(c['@type'])) out.push(c);
  }
  return out;
}
function pickLongest(...c) {
  const v = c.filter((x) => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim());
  return v.length ? v.reduce((b, x) => (x.length > b.length ? x : b)) : undefined;
}
function cleanLocation(s) {
  if (!s) return undefined;
  const seen = new Set();
  const out = [];
  for (const p of s.split(',').map((x) => x.trim()).filter(Boolean)) {
    const k = p.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out.join(', ') || undefined;
}

function platformExtract(html, host) {
  const data = extractNextData(html);
  const pp = data && data.props && data.props.pageProps;
  const out = {};
  const setDates = (start, end) => {
    const s = splitIso(start), e = splitIso(end);
    if (s.date) { out.startDate = s.date; out.startTime = s.time; }
    if (e.date) { out.endDate = e.date; out.endTime = e.time; }
  };
  if (!pp) return out;
  try {
    if (host.includes('eventbrite')) {
      const ev = pp.context?.basicInfo || pp.event || pp.eventData?.event || pp.initialData?.event || pp.serverPayload?.event || pp.data?.event;
      if (ev) {
        out.name = ev.name?.text || (typeof ev.name === 'string' ? ev.name : undefined);
        out.description = ev.summary || ev.description?.text || undefined;
        const sd = ev.startDate || ev.start, ed = ev.endDate || ev.end;
        setDates(typeof sd === 'string' ? sd : sd?.local || sd?.utc, typeof ed === 'string' ? ed : ed?.local || ed?.utc);
        out.location = ev.venue?.address?.localized_address_display || ev.venue?.name || ev.venue?.address?.city || undefined;
      }
    } else if (host.includes('meetup')) {
      const cache = pp.apolloState;
      if (cache) {
        const k = Object.keys(cache).find((x) => x.startsWith('Event:'));
        const ev = k ? cache[k] : null;
        if (ev) { out.name = ev.title; out.description = ev.description; setDates(ev.dateTime, ev.endTime); out.location = ev.venue?.address || ev.venue?.city || undefined; }
      }
    } else if (host.includes('partiful')) {
      const ev = pp.event || pp.data;
      if (ev) { out.name = ev.name || ev.title; out.description = ev.description; setDates(ev.startDate || ev.start_date, ev.endDate || ev.end_date); out.location = (typeof ev.location === 'string' ? ev.location : undefined) || (typeof ev.venue === 'string' ? ev.venue : undefined); }
    } else if (host.includes('ticketmaster') || host.includes('ticketweb') || host.includes('livenation')) {
      const ev = pp.event || pp.eventDetails || pp.initialData?.event;
      if (ev) { out.name = ev.name || ev.title; out.description = ev.description || ev.info; setDates(ev.dates?.start?.dateTime || ev.startDate, ev.dates?.end?.dateTime || ev.endDate); out.location = ev._embedded?.venues?.[0]?.name || ev.venue?.name || ev._embedded?.venues?.[0]?.city?.name || undefined; }
    }
  } catch { /* fall back to JSON-LD/OG */ }
  return out;
}

export function parseSingle(html, sourceUrl) {
  let host = '';
  try { host = new URL(sourceUrl).hostname.toLowerCase(); } catch {}
  const plat = platformExtract(html, host);
  const data = extractNextData(html);
  const ld = jsonLdEvents(html)[0] || {};
  const ldLoc = ld.location || {};
  const ldAddr = (ldLoc && ldLoc.address) || {};
  const ldAddrStr = typeof ldLoc === 'string' ? ldLoc
    : [ldLoc.name, ldAddr.streetAddress, ldAddr.addressLocality, ldAddr.addressRegion, ldAddr.postalCode, ldAddr.addressCountry]
        .filter((s) => typeof s === 'string' && s.trim()).filter((s, i, a) => a.indexOf(s) === i).join(', ') || undefined;
  const s = splitIso(ld.startDate), e = splitIso(ld.endDate);

  const ev = {
    name: plat.name || ld.name || og(html, 'title') || (html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim()),
    description: plat.description || (typeof ld.description === 'string' ? ld.description : undefined) || og(html, 'description'),
    startDate: plat.startDate || s.date,
    startTime: plat.startTime || s.time,
    endDate: plat.endDate || e.date,
    endTime: plat.endTime || e.time,
    location: cleanLocation(pickLongest(plat.location, deepFullAddress(data), ldAddrStr)),
    imageUrl: (typeof ld.image === 'string' ? ld.image : firstStr(ld.image)) || og(html, 'image'),
    sourceUrl,
  };
  return Object.fromEntries(Object.entries(ev).filter(([, v]) => v != null && v !== ''));
}

function typeFromApiId(apiId) {
  if (typeof apiId !== 'string') return 'other';
  if (apiId.startsWith('cal-')) return 'calendar';
  if (apiId.startsWith('evt-')) return 'event';
  return 'other';
}
export function collectList(data) {
  const out = new Map();
  const seen = new Set();
  const walk = (v, d = 0) => {
    if (d > 14 || !v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) { v.forEach((x) => walk(x, d + 1)); return; }
    const name = typeof v.name === 'string' ? v.name.trim() : '';
    const slug = typeof v.slug === 'string' ? v.slug.trim() : typeof v.url === 'string' ? v.url.trim() : '';
    const type = typeFromApiId(v.api_id);
    if (name.length > 2 && slug && (type === 'calendar' || type === 'event' || v.start_at)) {
      const { date, time } = splitIso(v.start_at || v.start_at_utc);
      const geoBits = [v.geo_city || (v.city && v.city.name), v.geo_region, v.geo_country].filter((x) => typeof x === 'string' && x.trim()).join(', ');
      const prev = out.get(slug) || {};
      out.set(slug, {
        name: prev.name || name,
        type: prev.type || (v.start_at ? 'event' : type),
        description: prev.description || (typeof v.description_short === 'string' ? v.description_short.trim() : undefined),
        startDate: prev.startDate || date,
        startTime: prev.startTime || time,
        location: prev.location || cleanLocation(fullAddress(v.geo_address_info) || (typeof v.location === 'string' ? v.location : undefined) || geoBits) || undefined,
        imageUrl: prev.imageUrl || firstStr(v.cover_image_url) || firstStr(v.cover_url) || firstStr(v.social_image_url) || firstStr(v.hero_image_desktop_url),
        link: `https://lu.ma/${slug}`,
      });
    }
    for (const c of Object.values(v)) if (c && typeof c === 'object') walk(c, d + 1);
  };
  walk(data);
  return Array.from(out.values());
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx], idx); }
  }));
  return out;
}
async function enrichEvents(items, cap = 40) {
  const idx = new Set();
  let n = 0;
  items.forEach((it, i) => { if (it.type === 'event' && n < cap) { idx.add(i); n++; } });
  return pool(items, 8, async (it, i) => {
    if (!idx.has(i)) return it;
    try {
      const s = parseSingle(await fetchHtml(it.link), it.link);
      return { ...it, description: s.description || it.description, location: pickLongest(s.location, it.location) || it.location, startDate: it.startDate || s.startDate, startTime: it.startTime || s.startTime, imageUrl: it.imageUrl || s.imageUrl };
    } catch { return it; }
  });
}
async function expandCalendars(items) {
  const events = items.filter((i) => i.type === 'event');
  const cals = items.filter((i) => i.type === 'calendar').slice(0, 12);
  const batches = await pool(cals, 6, (c) => fetchHtml(c.link).then((h) => { const d = extractNextData(h); return d ? collectList(d).filter((i) => i.type === 'event') : []; }).catch(() => []));
  const byLink = new Map();
  for (const e of [...events, ...batches.flat()]) if (!byLink.has(e.link)) byLink.set(e.link, e);
  return Array.from(byLink.values());
}

export async function scrape(rawUrl, expand = false) {
  const url = validateUrl(rawUrl);
  const html = await fetchHtml(url.toString());
  const data = extractNextData(html);
  if (jsonLdEvents(html).length === 1) {
    const event = parseSingle(html, url.toString());
    if (event.name) return { mode: 'single', event };
  }
  let items = data ? collectList(data) : [];
  if (items.length >= 1) {
    if (expand) items = await expandCalendars(items);
    items = await enrichEvents(items);
    return { mode: 'list', items, sourceUrl: url.toString(), expanded: expand };
  }
  const event = parseSingle(html, url.toString());
  if (event.name) return { mode: 'single', event };
  throw new Error('Could not find event details on that page.');
}

function cell(v) { return `"${String(v ?? '').replace(/"/g, '""')}"`; }
export function toCsv(result) {
  if (result.mode === 'list') {
    const head = ['name', 'type', 'description', 'start_date', 'start_time', 'location', 'image_url', 'link'];
    const rows = result.items.map((e) => [e.name, e.type, e.description, e.startDate, e.startTime, e.location, e.imageUrl, e.link].map(cell).join(','));
    return [head.join(','), ...rows].join('\n');
  }
  const e = result.event;
  const head = ['name', 'description', 'start_date', 'start_time', 'end_date', 'end_time', 'location', 'image_url', 'source_url'];
  return [head.join(','), [e.name, e.description, e.startDate, e.startTime, e.endDate, e.endTime, e.location, e.imageUrl, e.sourceUrl].map(cell).join(',')].join('\n');
}
