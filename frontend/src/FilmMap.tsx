import { useEffect, useMemo, useRef, useState } from "react";
import { Catalog, Movie, Preferences, title, year } from "./engine";

/**
 * Every film with at least twenty ratings, placed by scripts/build-map.mjs so
 * that films the same people rate highly are close together. The lines go to the
 * films the model itself puts nearest, which is where recommendations come from.
 */

/** First match wins, so an animated comedy is an animation. */
const COLOURS: [string, string][] = [
  ["Animation", "#6ff08a"],
  ["Children", "#6ff08a"],
  ["Horror", "#ff4a5f"],
  ["Sci-Fi", "#35d4ff"],
  ["Romance", "#ff74c4"],
  ["Crime", "#9a83ff"],
  ["Comedy", "#ffd24a"],
  ["Action", "#ff8b3d"],
  ["Thriller", "#6c8fff"],
  ["Adventure", "#ff8b3d"],
  ["Drama", "#d2b0ff"],
];
const colourOf = (movie: Movie) =>
  COLOURS.find(([genre]) => movie.genres.includes(genre))?.[1] ?? "#9fb6d0";
/** "Matrix, The (a.k.a. ...)" is how a catalogue writes it, not how anybody says it. */
const spoken = (movie: Movie) =>
  title(movie)
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/^.*: Episode [IVX]+ - /, "")
    .replace(/^(.*), (The|A|An|Les|Le|La|Il|Das|Der|El)$/, "$2 $1");
const LINES = 6;
const STAY = 4200;

type Star = { movie: Movie; x: number; y: number; z: number; colour: string; size: number; near: number[] };
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => 1 - (1 - t) ** 3;

/** A soft light in one colour, painted once and stamped many times. */
function glow(colour: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const pen = c.getContext("2d");
  if (!pen) return c;
  const g = pen.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.11, "#ffffff");
  g.addColorStop(0.17, colour);
  g.addColorStop(0.3, `${colour}55`);
  g.addColorStop(1, `${colour}00`);
  pen.fillStyle = g;
  pen.fillRect(0, 0, 96, 96);
  return c;
}

export default function FilmMap({ catalog, preferences, query }: { catalog: Catalog; preferences: Preferences; query: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<(HTMLButtonElement | null)[]>([]);
  const [places, setPlaces] = useState<[number, number, number, number][] | null>(null);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState(-1);
  /** Until somebody touches it, the map wanders from film to film by itself. */
  const alone = useRef(true);
  const visited = useRef<number[]>([]);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/map.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setPlaces)
      .catch(() => setFailed(true));
  }, []);

  const stars = useMemo(() => {
    if (!places) return [];
    const movies = new Map(catalog.movies.map((m) => [m.id, m]));
    const at = new Map(places.map(([id], i) => [id, i]));
    return places.flatMap(([id, x, y, z]): Star[] => {
      const movie = movies.get(id);
      if (!movie) return [];
      return [{
        movie, x: x / 1000, y: y / 1000, z: z / 1000, colour: colourOf(movie),
        size: 0.5 + Math.sqrt(movie.count) * 0.055,
        near: movie.neighbors.flatMap(([n]) => (at.has(n) ? [at.get(n)!] : [])).slice(0, LINES),
      }];
    });
  }, [catalog, places]);

  // It opens on whatever you rated highest.
  useEffect(() => {
    if (!stars.length || focus >= 0) return;
    const [best] = Object.entries(preferences.ratings).sort((a, b) => b[1] - a[1]);
    setFocus(Math.max(0, stars.findIndex((s) => String(s.movie.id) === best?.[0])));
  }, [stars, focus, preferences.ratings]);

  useEffect(() => {
    const wanted = query.trim().toLowerCase();
    if (wanted.length < 2) return;
    const found = stars
      .map((s, i) => ({ i, name: s.movie.title.toLowerCase(), count: s.movie.count }))
      .filter((s) => s.name.includes(wanted))
      .sort((a, b) => Number(b.name.startsWith(wanted)) - Number(a.name.startsWith(wanted)) || b.count - a.count);
    if (found[0]) {
      alone.current = false;
      setFocus(found[0].i);
    }
  }, [query, stars]);

  useEffect(() => {
    if (focus < 0 || !stars.length) return;
    visited.current = [...visited.current, focus].slice(-40);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setTimeout(() => {
      if (!alone.current) return;
      const fresh = stars[focus].near.filter((n) => !visited.current.includes(n));
      // Down the line if it can, otherwise somewhere new altogether.
      setFocus(fresh.at(-1) ?? Math.floor(Math.random() * stars.length));
    }, STAY);
    return () => clearTimeout(timer);
  }, [focus, stars]);

  const target = useRef(focus);
  target.current = focus;
  const choose = (i: number) => {
    alone.current = false;
    setFocus(i);
  };

  useEffect(() => {
    const el = canvas.current;
    const pen = el?.getContext("2d");
    if (!el || !pen || !stars.length) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lights = new Map([...new Set(stars.map((s) => s.colour))].map((c) => [c, glow(c)]));
    const eye = { x: 0, y: 0, z: 0, away: 2.6 };
    const hand = { turn: 0.4, tip: 0.24, zoom: 1, down: false, moved: 0, x: 0, y: 0 };
    let [shown, since, before, frame, travelled] = [-1, 0, performance.now(), 0, 0];
    const seen = stars.map(() => ({ X: 0, Y: 0, k: 0, deep: 0 }));

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dt = clamp((now - before) / 1000, 0, 0.05);
      before = now;
      const [w, h, ratio] = [el.clientWidth, el.clientHeight, Math.min(devicePixelRatio, 2)];
      if (!w || !h || target.current < 0) return;
      if (el.width !== Math.round(w * ratio)) el.width = Math.round(w * ratio);
      if (el.height !== Math.round(h * ratio)) el.height = Math.round(h * ratio);
      const here = stars[target.current];
      if (shown !== target.current) {
        travelled = Math.hypot(here.x - eye.x, here.y - eye.y, here.z - eye.z);
        shown = target.current;
        since = 0;
      }
      since += dt;
      const follow = still ? 1 : 1 - Math.exp(-dt * 2.6);
      const left = Math.hypot(here.x - eye.x, here.y - eye.y, here.z - eye.z);
      for (const k of ["x", "y", "z"] as const) eye[k] += (here[k] - eye[k]) * follow;
      // Pulls back on the way, so a long trip shows more of the sky.
      const lens = Math.min(w, h * 0.95) * 1.02 * hand.zoom;
      // Close enough that the films it points to are spread over the screen.
      const apart = here.near.map((n) => Math.hypot(stars[n].x - here.x, stars[n].y - here.y, stars[n].z - here.z)).sort((a, b) => a - b);
      const typical = apart.length ? apart[Math.floor(apart.length * 0.6)] : 0.2;
      const rest = clamp((typical * lens) / (Math.min(w, h) * 0.3 * hand.zoom), 0.1, 0.75);
      const want = rest + Math.sin(clamp(left / Math.max(0.01, travelled)) * Math.PI) * Math.min(0.5, travelled * 0.5);
      eye.away += (want - eye.away) * (still ? 1 : 1 - Math.exp(-dt * 2.2));
      if (!still && !hand.down) hand.turn += dt * 0.11;

      const [c, s, ct, st] = [Math.cos(hand.turn), Math.sin(hand.turn), Math.cos(hand.tip), Math.sin(hand.tip)];
      const [cx, cy] = [w / 2, h * 0.41];
      stars.forEach((star, i) => {
        const [x, y, z] = [star.x - eye.x, star.y - eye.y, star.z - eye.z];
        const back = x * s + z * c;
        const deep = y * st + back * ct + eye.away;
        const k = deep > 0.03 ? 1 / deep : 0;
        seen[i].X = cx + (x * c - z * s) * lens * k;
        seen[i].Y = cy + (y * ct - back * st) * lens * k;
        seen[i].k = k;
        seen[i].deep = deep;
      });

      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.globalCompositeOperation = "source-over";
      pen.fillStyle = "#070d1a";
      pen.fillRect(0, 0, w, h);
      pen.globalCompositeOperation = "lighter";

      // Films that sit together, joined up like constellations.
      pen.lineWidth = 1;
      stars.forEach((star, i) => {
        const p = seen[i];
        if (p.k < 1.05 || p.X < -60 || p.X > w + 60 || p.Y < -60 || p.Y > h + 60) return;
        for (const n of star.near.slice(0, 2)) {
          const q = seen[n];
          if (q.k < 0.6) continue;
          pen.globalAlpha = clamp((p.k - 1.05) * 0.16, 0, 0.17);
          pen.strokeStyle = star.colour;
          pen.beginPath();
          pen.moveTo(p.X, p.Y);
          pen.lineTo(q.X, q.Y);
          pen.stroke();
        }
      });

      stars.forEach((star, i) => {
        const { X, Y, k, deep } = seen[i];
        if (!k) return;
        const size = Math.min(110, 13 * star.size * k);
        if (X < -size || X > w + size || Y < -size || Y > h + size) return;
        // Ones that are about to hit the glass fade out instead.
        pen.globalAlpha = clamp(k * 0.75, 0.12, 1) * clamp((deep - 0.05) / 0.14);
        pen.drawImage(lights.get(star.colour)!, X - size / 2, Y - size / 2, size, size);
      });

      // Where the model would send you next, one line at a time.
      const middle = seen[target.current];
      const taken: { side: boolean; y: number }[] = [];
      const order = here.near.map((n, i) => ({ n, i })).sort((a, b) => seen[a.n].Y - seen[b.n].Y);
      order.forEach(({ n, i }) => {
        const t = still ? 1 : ease(clamp((since - 0.55 - i * 0.12) / 0.6));
        const end = seen[n];
        const label = labels.current[i];
        if (label) {
          const inside = end.X > 8 && end.X < w - 8 && end.Y > 8 && end.Y < h - 8;
          const width = label.offsetWidth;
          const side = end.X > middle.X;
          const x = clamp(side ? end.X + 12 : end.X - width - 12, 10, w - width - 10);
          // Titles on the same side keep a line apart.
          const above = Math.max(-99, ...taken.filter((o) => o.side === side).map((o) => o.y));
          const y = Math.max(end.Y - 12, above + 23);
          if (inside) taken.push({ side, y });
          label.style.transform = `translate(${x}px, ${y}px)`;
          label.style.opacity = String(inside && end.k ? clamp((t - 0.7) / 0.3) : 0);
        }
        if (!t || !end.k) return;
        const [mx, my] = [(middle.X + end.X) / 2 + (end.Y - middle.Y) * 0.13, (middle.Y + end.Y) / 2 - (end.X - middle.X) * 0.13];
        const on = (u: number) => [(1 - u) ** 2 * middle.X + 2 * u * (1 - u) * mx + u * u * end.X, (1 - u) ** 2 * middle.Y + 2 * u * (1 - u) * my + u * u * end.Y];
        pen.strokeStyle = stars[n].colour;
        pen.globalAlpha = 0.85;
        pen.lineWidth = 1.8;
        pen.beginPath();
        for (let u = 0; u <= t + 1e-6; u += t / 22) pen.lineTo(...(on(u) as [number, number]));
        pen.stroke();
        const run = still ? 1 : (since * 0.42 + i * 0.17) % 1;
        if (t === 1 && !still) {
          const [px, py] = on(run);
          pen.globalAlpha = Math.sin(run * Math.PI);
          pen.drawImage(lights.get(stars[n].colour)!, px - 13, py - 13, 26, 26);
        }
      });
      const wave = still ? 0 : clamp(since / 1.1);
      if (wave < 1) {
        pen.globalAlpha = (1 - wave) * 0.8;
        pen.strokeStyle = here.colour;
        pen.lineWidth = 2;
        pen.beginPath();
        pen.arc(middle.X, middle.Y, 12 + ease(wave) * 90, 0, 7);
        pen.stroke();
      }
      pen.globalAlpha = 1;
      pen.drawImage(lights.get(here.colour)!, middle.X - 62, middle.Y - 62, 124, 124);
    };
    frame = requestAnimationFrame(draw);

    const down = (e: PointerEvent) => {
      Object.assign(hand, { down: true, moved: 0, x: e.clientX, y: e.clientY });
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!hand.down) return;
      const [dx, dy] = [e.clientX - hand.x, e.clientY - hand.y];
      hand.moved += Math.hypot(dx, dy);
      hand.turn -= dx * 0.005;
      hand.tip = clamp(hand.tip + dy * 0.004, -1.3, 1.3);
      hand.x = e.clientX;
      hand.y = e.clientY;
      if (hand.moved > 6) alone.current = false;
    };
    const up = (e: PointerEvent) => {
      hand.down = false;
      if (hand.moved > 6) return;
      const box = el.getBoundingClientRect();
      const [x, y] = [e.clientX - box.left, e.clientY - box.top];
      let [best, far] = [-1, 26];
      seen.forEach((p, i) => {
        const d = Math.hypot(p.X - x, p.Y - y) - Math.min(16, p.k * 5);
        if (p.k > 0.4 && d < far) [best, far] = [i, d];
      });
      if (best >= 0) {
        alone.current = false;
        setFocus(best);
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      hand.zoom = clamp(hand.zoom * Math.exp(-e.deltaY * 0.0012), 0.45, 3);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("wheel", wheel);
    };
  }, [stars]);

  const here = stars[focus];
  return (
    <section className="film-map" aria-label="Map of films by taste">
      <canvas ref={canvas} aria-hidden="true" />
      {here?.near.map((n, i) => (
        <button key={`${focus}-${n}`} ref={(b) => { labels.current[i] = b; }} style={{ opacity: 0 }} onClick={() => choose(n)}>
          {spoken(stars[n].movie)}
        </button>
      ))}
      {here && (
        <div className="film-map-words" aria-live="polite">
          <h1 key={focus}>{spoken(here.movie)}</h1>
          <p style={{ color: here.colour }}>{year(here.movie)}, {here.movie.genres.slice(0, 3).join(", ").toLowerCase()}</p>
          <p>{here.near.length ? "The lines go to what the same people liked." : "Too few people rated this one to say what goes with it."}</p>
        </div>
      )}
      {failed && <p className="film-map-words">The map did not load. Please refresh the page.</p>}
    </section>
  );
}
