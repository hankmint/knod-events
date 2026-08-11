#!/usr/bin/env node
import { scrape, toCsv, getKey, validateKey, reportUsage } from './luma.js';

function parse(argv) {
  const a = { _: [], expand: false, csv: false };
  for (const t of argv) {
    if (t === '--expand') a.expand = true;
    else if (t === '--csv') a.csv = true;
    else if (t === '--help' || t === '-h') a.help = true;
    else a._.push(t);
  }
  return a;
}

const HELP = `event-scraper — import event data from a link (Luma, Eventbrite, Partiful, Meetup, Ticketmaster)

Usage:
  event-scraper <event-or-topic-url> [--expand] [--csv]

  <url>       a single event link, or a Luma topic/city page (lu.ma/sf, lu.ma/crypto)
  --expand    on a topic page, pull every event from its series
  --csv       output CSV instead of JSON

Requires an API key. Set it once:
  export KNOD_API_KEY=knod_live_...    (get one at https://import.knod.ai#pricing)

Examples:
  event-scraper https://luma.com/breakpoint2026
  event-scraper https://lu.ma/sf --csv
  event-scraper https://lu.ma/crypto --expand

Runs locally, so it works for sites that block cloud scrapers (Meetup, Ticketmaster).`;

async function main() {
  const a = parse(process.argv.slice(2));
  if (a.help || !a._[0]) { process.stdout.write(HELP + '\n'); return; }

  const key = getKey(a.key);
  const v = await validateKey(key);
  if (!v.ok) { process.stderr.write(v.error + '\n'); process.exit(1); }

  const result = await scrape(a._[0], a.expand);
  const count = result.mode === 'list' ? (result.items.length || 1) : 1;
  await reportUsage(key, count);

  if (a.csv) process.stdout.write(toCsv(result) + '\n');
  else process.stdout.write(JSON.stringify(result.mode === 'list' ? result.items : result.event, null, 2) + '\n');
}

main().catch((e) => { process.stderr.write(JSON.stringify({ error: e.message }) + '\n'); process.exit(1); });
