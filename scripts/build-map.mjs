// Works out where every film goes on the map, from the neighbours the model already learned.
// Films that the same people rate highly pull towards each other. Everything pushes everything
// else away a little. After enough rounds, near on the map means near in taste.
// Run it after exporting a new catalog: node scripts/build-map.mjs
import { readFileSync, writeFileSync } from "node:fs";

const FOLDER = new URL("../frontend/public/data/", import.meta.url);
const NEAR = 9;
const ROUNDS = 700;

const { movies } = JSON.parse(readFileSync(new URL("catalog.json", FOLDER)));
// Below twenty ratings a film's neighbours are mostly chance.
const films = movies.filter((m) => m.count >= 20);
const at = new Map(films.map((m, i) => [m.id, i]));
const n = films.length;

let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// Each film judges its neighbours against its own closest one, so that a cult film and a
// blockbuster pull equally hard.
const pull = new Map();
films.forEach((film, i) => {
  const near = film.neighbors.filter(([id]) => at.has(id)).slice(0, NEAR);
  if (!near.length) return;
  const best = near[0][1];
  const spread = Math.max(0.01, best - near.at(-1)[1]);
  for (const [id, like] of near) {
    const j = at.get(id);
    const key = i < j ? i * n + j : j * n + i;
    const w = Math.exp((-1.6 * (best - like)) / spread);
    const had = pull.get(key) ?? 0;
    pull.set(key, had + w - had * w);
  }
});
const pairs = [...pull].map(([key, w]) => [Math.floor(key / n), key % n, w]);

const p = Float64Array.from({ length: n * 3 }, () => (random() - 0.5) * 20);
const f = new Float64Array(n * 3);
for (let round = 0; round < ROUNDS; round++) {
  const heat = 1 - round / ROUNDS;
  f.fill(0);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const [x, y, z] = [p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]];
      const d = x * x + y * y + z * z;
      if (d > 90) continue;
      const away = 0.05 / (0.06 + d) / (1 + d * 0.12);
      f[i * 3] += x * away; f[i * 3 + 1] += y * away; f[i * 3 + 2] += z * away;
      f[j * 3] -= x * away; f[j * 3 + 1] -= y * away; f[j * 3 + 2] -= z * away;
    }
  for (const [i, j, w] of pairs) {
    const d = (p[i * 3] - p[j * 3]) ** 2 + (p[i * 3 + 1] - p[j * 3 + 1]) ** 2 + (p[i * 3 + 2] - p[j * 3 + 2]) ** 2;
    // Close pairs pull hardest and far ones let go, which is what makes clusters.
    const hold = (w * 0.16) / (1 + d * 0.22);
    for (let k = 0; k < 3; k++) {
      const by = (p[i * 3 + k] - p[j * 3 + k]) * hold;
      f[i * 3 + k] -= by;
      f[j * 3 + k] += by;
    }
  }
  for (let i = 0; i < n * 3; i++) p[i] += Math.max(-0.9, Math.min(0.9, f[i])) * (0.2 + heat * 0.8) - p[i] * 0.0012;
}

// Centred, and scaled so that nearly all of it fits in a ball of radius 1.
const middle = [0, 1, 2].map((k) => films.reduce((sum, _, i) => sum + p[i * 3 + k], 0) / n);
const reach = films.map((_, i) => Math.hypot(...middle.map((m, k) => p[i * 3 + k] - m))).sort((a, b) => a - b)[Math.floor(n * 0.97)];
const map = films.map((film, i) => [film.id, ...middle.map((m, k) => Math.round(((p[i * 3 + k] - m) / reach) * 1000))]);
writeFileSync(new URL("map.json", FOLDER), JSON.stringify(map));

// How well it worked: of each film's five nearest on the map, how many are among its neighbours in the model?
let kept = 0;
for (let i = 0; i < n; i++) {
  const here = films.map((_, j) => [j, (p[i * 3] - p[j * 3]) ** 2 + (p[i * 3 + 1] - p[j * 3 + 1]) ** 2 + (p[i * 3 + 2] - p[j * 3 + 2]) ** 2]).sort((a, b) => a[1] - b[1]).slice(1, 6);
  const known = new Set(films[i].neighbors.map(([id]) => at.get(id)));
  kept += here.filter(([j]) => known.has(j)).length;
}
console.log(`${n} films, ${pairs.length} pairs. ${Math.round((kept / n / 5) * 100)}% of the nearest five on the map are neighbours in the model.`);
