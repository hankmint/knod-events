# event-scraper

Import structured event data — **name, date, location, cover image** — from **Luma, Eventbrite, Partiful, Meetup, and Ticketmaster**. CLI + MCP server.

**It runs on your machine, not in the cloud.** That is the whole trick: Meetup and Ticketmaster block datacentre IPs, so hosted scrapers get nothing back. A request from your laptop looks like a person, and works.

Requires Node 18+ and a Knod API key.

## Setup

Get an API key at **https://import.knod.ai#pricing**, then:

```bash
export KNOD_API_KEY=knod_live_...
```

## CLI

```bash
# run without installing
npx event-scraper https://luma.com/breakpoint2026

# or install globally
npm i -g event-scraper
event-scraper https://lu.ma/sf --csv
event-scraper https://lu.ma/crypto --expand   # pull every event from a topic's series
```

Output is JSON by default (`--csv` for CSV). A single event link returns one object; a Luma topic/city page returns a list.

```jsonc
// single event
{
  "name": "Solana Breakpoint 2026",
  "description": "...",
  "startDate": "2026-11-15", "startTime": "16:00",
  "endDate": "2026-11-17",  "endTime": "19:00",
  "location": "Olympia, Hammersmith Rd, London W14 8UX, UK",
  "imageUrl": "https://images.lumacdn.com/…",
  "sourceUrl": "https://luma.com/breakpoint2026"
}
```

## MCP server (for AI assistants — Claude, Cursor, etc.)

Exposes one tool, `import_event(url, expand?)`. Point your MCP client's command at:

```json
{
  "mcpServers": {
    "event-scraper": { "command": "npx", "args": ["-y", "event-scraper-mcp"] }
  }
}
```

## Hosted version

No-code / web + REST API: **https://knod-import-service.vercel.app** (`GET /api/scrape?url=…`).
Note: the hosted API can't reach sites that block cloud IPs (Meetup, Ticketmaster) — use this CLI locally for those.
