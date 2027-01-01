# CardSlop

A free, open-source, cloud-first **3D multiplayer card game for 2 to 8 players** dressed in a **Comic Book / Pop-Brutalist Slam** aesthetic — built with React 19, TypeScript, Vite, Tailwind CSS, Three.js, and Cloudflare Durable Objects.

[**▶ Play Live on GitHub Pages**](https://snehashis365.github.io/CardSlop/)

![CardSlop 3D Tabletop — Daylight Sunburst](docs/screenshots/table-light.png)

## Screenshots

| 3D Tabletop (Deep Plum Dark) | Room Lobby & House Rules |
| :---: | :---: |
| ![3D Tabletop Dark](docs/screenshots/table-dark.png) | ![Room Lobby and House Rules](docs/screenshots/room-rules.png) |

| Daylight Landing | Deep Plum Dark Landing |
| :---: | :---: |
| ![Lobby Light](docs/screenshots/lobby-light.png) | ![Lobby Dark](docs/screenshots/lobby-dark.png) |

## Features

- **3D Comic Tabletop:** Rounded Three.js cards with crisp ink outlines & Ben-Day halftone dots, high-DPI comic opponent nameplates, fixed ergonomic camera, dynamic active-color lighting, rotating 2-arrow direction ring, and a **Halftone Sunburst Arena** backdrop.
- **Daylight & Deep Plum Themes:** Defaults to **Light (Daylight Issue)** with a **Dark (Deep Plum)** variant switched via a circular **iris reveal** transition (persisted in `localStorage`).
- **Tactile Animations & Audio:** True card-by-card round-robin opening shuffle & deal, toss-and-slide discard physics, reshuffle ribbon, optimistic local card play, escalating `+2`/`+4` stack VFX, pulsing **`DRAW!`** highlight when forced to draw, and synthesized crisp paper-flick card SFX.
- **Cloud-First Hidden Hands:** A Cloudflare Durable Object holds the authoritative deck & hands in SQLite and projects per-socket views so opponents can never peek.
- **2–8 Players & Bots:** Automatic semicircular seating across 2–8 players, up to 7 AI bots for solo practice, and shareable `#uno=<room-code>` invite links (supports pasting bare codes or full URLs).
- **Custom House Rules:**
  - Stacking (`+2` / `+4`) **ON** by default
  - Draw until playable (**OFF** by default; draw at least once)
  - Wild `+4` Challenge rule (**OFF** by default — auto-deals `+4` if no counter)
  - **UNO Call & `+2` Catch**
  - Optional **No power card finish (`+2` penalty)**
  - Even 5-stop **Power Card Frequency** slider (`0.5×`, `0.75×`, `1×`, `1.5×`, `2×`)
  - **Quick** (single round) vs **500 pts**, plus configurable turn timer
- **Meme Soundboard:** Built-in cooldown-gated soundboard with 7 configurable match-wide event SFX slots that scale volume, pitch & bass with `+2`/`+4` stack intensity.
- **Shared VibePoly Profile:** Reads the `vibepoly_profile_v1` `localStorage` key so your name, accent color, and uploaded avatar sync automatically on the same GitHub Pages origin.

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

## Legal & Open-Source Disclaimer

**CardSlop** is a **non-profit, free, open-source hobby project** created strictly for educational, technical demonstration, and casual entertainment purposes. It contains no advertisements, no monetization, no paid features, and no tracking.

- CardSlop is **not affiliated with, endorsed by, sponsored by, or connected to Mattel, Inc.** or any official card game publisher.
- All trademarks, service marks, and registered names (including **UNO®**) belong to their respective owners and are referenced solely in a descriptive, nominative context where applicable.
- The source code is provided **"as is"**, without warranty of any kind, express or implied. If any rights holder has concerns regarding this project, please open an issue on this repository for prompt review and resolution.
