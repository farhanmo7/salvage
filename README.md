# Salvage Hour

A 3D extraction shooter that runs in the browser. Jump from the carrier, glide into Ashford, loot, and reach the green flare.

- `index.html` + `main.js`: the whole game (Three.js 0.187 from jsDelivr, no build step).
- `npm run dev`: serves it at http://localhost:5173
- `npm run assets`: downloads CC0 textures and a sunset sky from Poly Haven into `assets/` (needs Node 18+).

Controls: WASD, mouse, Space (drop, glider, jump), E (open, pick up, climb), 1–5 or wheel (slots), R reload, M map.

## Play online with friends
- Local: `npm install && npm start`, then open http://localhost:2567.
- Hosted (free): on render.com choose New > Blueprint, pick this repo, and it reads `render.yaml`. Share the onrender.com link. The free plan sleeps after ~15 idle minutes, so the first visit takes about a minute.

## Credits
Scanned props in `models/props/` are from [Poly Haven](https://polyhaven.com) (CC0), resized and simplified. The character is Quaternius' Universal Base Characters and Universal Animation Library (CC0).
