/**
 * Pixel art, drawn from text grids: "#" = ink (currentColor), "r" = signal red, "." = empty.
 * Crisp at any size because every pixel is a whole SVG rect. Red pixels carry data-accent, so a parent that
 * turns the icon red can recolour them (the logo's red eye goes black on a red menu item).
 */
import type { CSSProperties } from "react";
import { BrandMark } from "./BrandMark.tsx";

export function PixelArt({
  rows,
  size = 3,
  className,
  style,
  label,
}: {
  rows: readonly string[];
  size?: number;
  className?: string;
  style?: CSSProperties;
  label?: string;
}) {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const rects: Array<{ x: number; y: number; red: boolean }> = [];
  rows.forEach((row, y) => [...row].forEach((ch, x) => (ch === "#" || ch === "r") && rects.push({ x, y, red: ch === "r" })));
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width={w * size}
      height={h * size}
      shapeRendering="crispEdges"
      className={className}
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {rects.map((r) => (
        <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={1} height={1} fill={r.red ? "var(--red)" : "currentColor"} data-accent={r.red || undefined} />
      ))}
    </svg>
  );
}

// ── Icon set (7×7 unless noted) ──
export const ICONS = {
  plus: ["...#...", "...#...", "...#...", "#######", "...#...", "...#...", "...#..."],
  arrow: [".......", "....#..", ".....#.", "######.", ".....#.", "....#..", "......."],
  /** Two speech bubbles (9×8), the small one in front: the Chat workspace. */
  chats: ["######...", "#....#...", "#....#...", "#..######", "####....#", ".#.#....#", "...######", ".......#."],
  /** A ghost with red eyes: incognito chats. */
  ghost: ["..###..", ".#####.", "##r#r##", "#######", "#######", "#######", "#.#.#.#"],
  /** An envelope (7×6). */
  mail: ["#######", "##...##", "#.#.#.#", "#..#..#", "#.....#", "#######"],
  /** "</>" (11×7): the Code workspace. */
  code: ["......#....", "..#...#.#..", ".#...#...#.", "#....#....#", ".#...#...#.", "..#.#...#..", "....#......"],
  arrowLeft: [".......", "..#....", ".#.....", ".######", ".#.....", "..#....", "......."],
  lock: ["..###..", ".#...#.", ".#...#.", "#######", "###.###", "###.###", "#######"],
  heart: [".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."],
  menu: ["#######", ".......", ".......", "#######", ".......", ".......", "#######"],
  close: ["#.....#", ".#...#.", "..#.#..", "...#...", "..#.#..", ".#...#.", "#.....#"],
  copy: ["####...", "#..#...", "#..####", "####..#", "...#..#", "...#..#", "...####"],
  // Bin with a separate lid + handle and two grooves; pencil with eraser, ferrule gap and a sharp tip (8×8).
  trash: ["..####..", "########", "........", ".######.", ".#.##.#.", ".#.##.#.", ".#.##.#.", "..####.."],
  pencil: ["......##", ".....###", "....#.#.", "...###..", "..###...", ".###....", ".##.....", "#......."],
  // Show / hide password (11×7): an open eye with a square pupil, and a closed eye with lashes.
  eye: ["...#####...", ".##.....##.", "#...###...#", "#...###...#", "#...###...#", ".##.....##.", "...#####..."],
  eyeClosed: ["...........", "...........", "#.........#", ".##.....##.", "...#####...", "..#..#..#..", ".#...#...#."],
  stop: [".......", ".#####.", ".#####.", ".#####.", ".#####.", ".#####.", "......."],
  check: [".......", "......#", ".....#.", "#...#..", ".#.#...", "..#....", "......."],
  bolt: ["....##.", "...##..", "..##...", ".######", "...##..", "..##...", ".##...."],
  crown: ["#..#..#", "##.#.##", "#######", "#######", ".#####."],
  user: ["..###..", "..###..", "..###..", "...#...", ".#####.", "#######", "#######"],
  gear: ["..#.#..", ".#####.", "###.###", ".#...#.", "###.###", ".#####.", "..#.#.."],
  chevron: ["#.....#", ".#...#.", "..#.#..", "...#..."],
  alert: ["...#...", "..###..", "..#.#..", ".##.##.", ".#####.", "###.###", "#######"],
  sun: ["#..#..#", ".#####.", ".#...#.", "##...##", ".#...#.", ".#####.", "#..#..#"],
  moon: ["..####.", ".##....", "##.....", "##.....", "##.....", ".##....", "..####."],
  wallet: ["######.", "#......", "#######", "#....##", "#....##", "#######"],
  chat: ["#######", "#.....#", "#.#.#.#", "#.....#", "#######", ".#.....", "#......"],
  // A framed picture: sun top-left, a mountain bottom-right.
  image: ["#######", "#.....#", "#.#...#", "#...#.#", "#..####", "#.#####", "#######"],
  // A paperclip (7×9): two nested loops, the wire ending on the right.
  clip: ["..###..", ".#...#.", ".#.#.#.", ".#.#.#.", ".#.#.#.", ".#.#.#.", ".#.#...", ".#...#.", "..###.."],
  // A page with a folded corner.
  // "+" menu
  camera: ["..###..", "#######", "#..#..#", "#.###.#", "#..#..#", "#######"],
  screen: ["#######", "#.....#", "#.....#", "#######", "...#...", "..###.."],
  /** A phone and a tablet: the kinds of signed-in device (the screen above is a computer). */
  phone: [".#####.", ".#...#.", ".#...#.", ".#...#.", ".#####.", ".##.##.", ".#####."],
  tablet: ["#######", "#.....#", "#.....#", "#.....#", "#######", "###.###", "#######"],
  /** A light bulb: Learn. */
  bulb: ["..###..", ".#...#.", ".#...#.", ".#...#.", "..#.#..", "..###..", "..###.."],
  clock: ["..###..", ".#...#.", "#..#..#", "#..##.#", "#.....#", ".#...#.", "..###.."],
  /** A pushpin: pin a chat to the top. */
  pin: ["..###..", "..###..", "..###..", ".#####.", "...#...", "...#...", "...#..."],
  /** Three dots: more options. */
  more: ["##..##..##", "##..##..##"],
  /** A magnifier: Search chats. */
  search: [".###...", "#...#..", "#...#..", "#...#..", ".###...", "....##.", ".....##"],
  globe: ["..###..", ".#.#.#.", "#..#..#", "#######", "#..#..#", ".#.#.#.", "..###.."],
  spark: ["...#...", "...#...", "..###..", "#######", "..###..", "...#...", "...#..."],
  next: ["#...", ".#..", "..#.", ".#..", "#..."],
  prev: ["...#", "..#.", ".#..", "..#.", "...#"],
  file: ["####...", "#..##..", "#...##.", "#....#.", "#....#.", "#....#.", "######."],
  /** 👍 / 👎 on a reply (9×9): the cuff, then a solid fist with its thumb (solid reads better than outlines this small). */
  thumbUp: ["....#....", "...##....", "...##....", "##.#####.", "##.######", "##.#####.", "##.######", "##.#####.", "##.####.."],
  thumbDown: ["##.####..", "##.#####.", "##.######", "##.#####.", "##.######", "##.#####.", "...##....", "...##....", "....#...."],
  /** Report a bug: a flag on its pole. */
  flag: ["######.", "#....#.", "#....#.", "######.", "#......", "#......", "#......"],
} as const;

/** "logo" is the brand mark (drawn with lines, not pixels), as tall as a 7×7 icon. */
export type IconName = keyof typeof ICONS | "logo";

export function Icon({ name, size = 2, className, label }: { name: IconName; size?: number; className?: string; label?: string }) {
  if (name === "logo") return <BrandMark height={size * 7} className={className} label={label} />;
  return <PixelArt rows={ICONS[name]} size={size} className={className} label={label} />;
}

/** "</>" at the mascot's height (20×14, strokes two pixels thick), for the Code workspace's empty state. */
export const CODE_ART = [
  "...........##.......",
  "...........##.......",
  "....##.....##.##....",
  "...##.....##...##...",
  "..##......##....##..",
  ".##.......##.....##.",
  "##.......##.......##",
  "##.......##.......##",
  ".##.....##.......##.",
  "..##....##......##..",
  "...##...##.....##...",
  "....##.##.....##....",
  ".......##...........",
  ".......##...........",
];

/** A ghost with red eyes (14×14), for the incognito screen. */
export const GHOST_ART = [
  ".....####.....",
  "...########...",
  "..##########..",
  ".############.",
  ".##rr####rr##.",
  "###rr####rr###",
  "##############",
  "##############",
  "##############",
  "##############",
  "##############",
  "##############",
  "###..####..###",
  "##....##....##",
];

/** A person, after Kismet's pixel figures. */
export const PERSON = [
  "...####...",
  "..######..",
  "..#.##.#..",
  "..######..",
  "...####...",
  "....##....",
  ".########.",
  "##########",
  "##.####.##",
  "##.####.##",
  "...####...",
  "...#..#...",
  "...#..#...",
  "..##..##..",
];

/**
 * Usage as a row of pixel squares (■■■■□□□□□□). Turns red when 80% or more is used.
 */
export function PixelMeter({ used, limit, cells = 10, className }: { used: number; limit: number; cells?: number; className?: string }) {
  const ratio = limit > 0 ? Math.min(1, used / limit) : 0;
  const filled = used > 0 ? Math.max(1, Math.round(ratio * cells)) : 0;
  const hot = ratio >= 0.8;
  return (
    <div className={`flex gap-[3px] ${className ?? ""}`} role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
      {Array.from({ length: cells }, (_, i) => (
        <span key={i} className="size-2.5 shrink-0" style={{ background: i < filled ? (hot ? "var(--red)" : "var(--ink)") : "var(--meter-empty)" }} />
      ))}
    </div>
  );
}

/** Three pixel squares lighting up in turn: "working on it". */
export function PixelLoader({ className }: { className?: string }) {
  return (
    <span className={`inline-flex gap-1 ${className ?? ""}`} role="status" aria-label="Loading">
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 bg-ink" style={{ animation: `blink 0.9s steps(1) ${i * 0.3}s infinite` }} />
      ))}
    </span>
  );
}
