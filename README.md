# CardSlop

A cloud-first **3D multiplayer card game for 2 to 8 players** built with React 19, TypeScript, Vite, Tailwind CSS, Three.js, and Cloudflare Durable Objects (with server-side hidden hands, AI bots, custom house rules, and a 2D fallback).

## Features
- **3D Tabletop + 2D Fallback:** Rounded 3D cards, vibrant pigments, dynamic active-color ambient lighting, flat Y-axis direction arrow ring, opening riffle shuffle & deal, toss-and-slide card physics, reshuffle ribbon, and power-card VFX.
- **Cloud-First Hidden Hands:** Cloudflare Durable Object holds the real deck & hands in SQLite and projects per-socket views.
- **2–8 Players & Bots:** Automatic semicircular seating & camera framing across 2–8 players, plus up to 7 AI bots.
- **House Rules:** Stacking (`+2` / `+4`) ON by default, draw at least once, Wild `+4` Challenge OFF by default, optional **No power card finish (+2 penalty)**, UNO Call & Catch, and **Single Round** vs **First to 500**.
- **Shared Profile & Soundboard:** Shares the `vibepoly_profile_v1` `localStorage` key so your name, accent color, and uploaded avatar sync automatically on the same GitHub Pages origin.

## Local Development

```bash
npm install
npm run dev
```

### Verification

```bash
npm test
npm run lint
npm run build
```

### Cloudflare Worker

```bash
cd worker
npx wrangler deploy
```
