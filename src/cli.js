#!/usr/bin/env node
import { scrape, toCsv } from './luma.js';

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

const HELP = `knod-events — import event data from a link (Luma, Eventbrite, Partiful, Meetup, Ticketmaster)

Usage:
  knod-events <event-or-topic-url> [--expand] [--csv]

  <url>       a single event link, or a Luma topic/city page (lu.ma/sf, lu.ma/crypto)
  --expand    on a topic page, pull every event from its series
  --csv       output CSV instead of JSON

Examples:
  knod-events https://luma.com/breakpoint2026
  knod-events https://lu.ma/sf --csv
  knod-events https://lu.ma/crypto --expand

Runs locally — works for sites that block cloud scrapers (Meetup, Ticketmaster).`;

async function main() {
  const a = parse(process.argv.slice(2));
  if (a.help || !a._[0]) { process.stdout.write(HELP + '\n'); return; }
  const result = await scrape(a._[0], a.expand);
  if (a.csv) process.stdout.write(toCsv(result) + '\n');
  else process.stdout.write(JSON.stringify(result.mode === 'list' ? result.items : result.event, null, 2) + '\n');
}

main().catch((e) => { process.stderr.write(JSON.stringify({ error: e.message }) + '\n'); process.exit(1); });
