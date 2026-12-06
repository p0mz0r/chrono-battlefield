import logo from '../../docs/brand/final/logo-dark.png';
import mark from '../../docs/brand/final/mark.png';
import type { CellGrid } from '../battlefield/grid.js';
import type { PlacedObject } from '../battlefield/objects.js';
import type { CourseFile } from './course.js';
import { currentLap, type Shot } from './camera.js';
import { bow, SHIP_HULL, type Pose } from '../movement/hull.js';
import { LEPTONS_PER_CELL } from '../movement/index.js';
import { TOP_SPEED } from '../movement/route.js';
import { armed, BIG_EVENTS, commandList, eventChips, HYPE, hypeLive, commandBoard, playingEvent, secondsLeft, standings, type Race } from './race.js';

export type CameraMode = 'overview' | 'director';

/** Course command labels anchored just outside the intact deck and hut art, independent of bridge state. */
export function bridgeLabels(bridges: CourseFile['bridges'], field: { grid: CellGrid; objects: PlacedObject[]; images: { width: number }[] }, project: (x: number, y: number, z: number) => { x: number; y: number }) {
  const { grid, objects, images } = field;
  return bridges.map(([x, y], n) => {
    const id = grid.bridge[y * grid.width + x]!, bridge = grid.bridges[id]!;
    const deck = bridge.cells.map((i) => project(i % grid.width, Math.floor(i / grid.width), grid.level[i]! + (bridge.kind === 'high' ? 4 : 0)));
    const huts = bridge.huts ?? [];
    const art = objects.filter((o) => grid.bridge[o.cellY * grid.width + o.cellX] === id && o.kind === 'overlay' || huts.some((h) => h.x === o.cellX && h.y === o.cellY));
    const right = Math.max(...deck.map((p) => p.x + 30), ...huts.map((h) => project(h.x, h.y, grid.level[h.y * grid.width + h.x]!).x + 30), ...art.map((o) => o.x + images[o.image]!.width));
    return { id, text: `B${n + 1}`, x: right, y: (Math.min(...deck.map((p) => p.y)) + Math.max(...deck.map((p) => p.y + 30))) / 2 };
  });
}

const esc = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A house colour (0xRRGGBB), a dark one (black) lifted toward white so a name in it reads on near-black. */
export function readable(colour: number): number {
  const rgb = [colour >> 16, (colour >> 8) & 255, colour & 255];
  const lift = Math.max(0, 140 - (0.3 * rgb[0]! + 0.59 * rgb[1]! + 0.11 * rgb[2]!)) / 280;
  return rgb.reduce((out, v) => out << 8 | Math.round(v + (255 - v) * lift), 0);
}

/** House colour `colour` (an index into the course art's `colours`) as CSS, made `readable`. */
export const houseCss = (colours: number[], colour: number) => `#${readable(colours[colour]!).toString(16).padStart(6, '0')}`;

/** A ripple of a ship's wake (`WAKE1`), dropped at its stern (cells) at race frame `at`, playing out where it lies. */
export interface Ripple { x: number; y: number; at: number }

/** Race frames each of `WAKE1`'s 15 frames shows: `artmd [WAKE1] Rate=120`, 900 / Rate (docs/research/ship-wake-in-game.md). */
export const WAKE_FRAME = 900 / 120;
/** How long a ripple stays on the water, in race frames. */
export const RIPPLE_LIFE = 15 * WAKE_FRAME;
/**
 * Cells sailed between ripples: 0.745 in game at the Destroyer's top speed. ponytail: one speed can't tell a distance from
 * a time (8 frames) apart; a boosted ship's ripples would bunch less than the game's if it drops them by time.
 */
const WAKE_SPACING = 0.75;

/**
 * A ship's wake for one tick sailed from `from` to `to` (cells): a ripple at the stern whenever it has sailed `WAKE_SPACING`
 * on from the last, so the wake follows the path it sailed and bends through turns, as in game. None while it is stopped,
 * nor across a jump no ship sails in a tick (a swap or pull); ripples older than `RIPPLE_LIFE` drop off.
 */
export function dropRipple(wake: Ripple[], from: { x: number; y: number }, to: Pose, frame: number): void {
  while (wake.length && frame - wake[0]!.at >= RIPPLE_LIFE) wake.shift();
  const speed = Math.hypot(to.x - from.x, to.y - from.y) / (TOP_SPEED / LEPTONS_PER_CELL); // of top speed
  // ponytail: a swap or pull is told by distance alone (over 3 ticks' sailing); read the race's knock and pull state if a
  // move that slow ever leaves stray ripples.
  if (speed <= 0 || speed > 3) return;
  const stern = bow(SHIP_HULL, { ...to, facing: to.facing + 32768 }), last = wake.at(-1);
  if (!last || Math.hypot(stern.x - last.x, stern.y - last.y) >= WAKE_SPACING - 1e-9) wake.push({ ...stern, at: frame });
}

/** Where a knocked-back tank is drawn `t` (0–1) through its throw along `path`, in cells: fast at first, then slowing (cubic ease-out). */
export function thrownAt(path: { x: number; y: number }[], t: number): { x: number; y: number } {
  const legs = path.slice(1).map((p, i) => Math.hypot(p.x - path[i]!.x, p.y - path[i]!.y));
  let left = (1 - (1 - Math.min(Math.max(t, 0), 1)) ** 3) * legs.reduce((a, b) => a + b, 0);
  for (const [i, leg] of legs.entries()) {
    if (left <= leg && leg > 0) {
      const a = path[i]!, b = path[i + 1]!;
      return { x: a.x + (b.x - a.x) * left / leg, y: a.y + (b.y - a.y) * left / leg };
    }
    left -= leg;
  }
  return { ...path.at(-1)! };
}

/** `text`, escaped, with every racer's name in its house colour. A name counts only as a whole word (`Kane`, not inside `Kane#2`). */
export function paintNames(text: string, names: Map<string, string>): string {
  if (!names.size) return esc(text);
  const words = [...names.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.split(new RegExp(`(?<=^|\\s)(${words.join('|')})(?=$|\\s|:)`)).map((part, i) => i % 2 ? `<span style="color:${names.get(part)}">${esc(part)}</span>` : esc(part)).join('');
}

/** Fixed screen overlay: standings, chat (unless `showChat` is off), the command board (pointing to the Twitch extension when `extension` is on), phase or event banner, hype meter and event queue, commands, feed, results, the director shot's lower third and the "chat offline" and "extension offline" markers. Tank labels stay in Pixi. */
export function mountStreamView(colours: number[], showChat = true, extension = false): (race: Race, shot?: Shot, chatOffline?: boolean, extensionOffline?: boolean) => void {
  const root = document.createElement('div');
  root.id = 'stream-view';
  document.body.append(root);
  // The logo, top centre: after the overlay so it stays above the results' shade, and kept out of its redraws.
  const brand = document.createElement('div');
  brand.className = 'brand';
  brand.innerHTML = `<img src="${logo}" alt="Rhino Race: Chrono Battlefield">`;
  document.body.append(brand);
  const icon = `<img class="mark" src="${mark}" alt="">`;
  let previous = '';
  const css = (colour: number) => houseCss(colours, colour);
  return (race, shot, chatOffline = false, extensionOffline = false) => {
    const focus = shot?.racer;
    const order = race.phase === 'results' ? race.results : standings(race);
    const byName = new Map(race.racers.map((r) => [r.name, r]));
    const colourOf = new Map(race.racers.map((r) => [r.name, css(r.colour)]));
    const lap = currentLap(race);
    const lapLabel = lap ? ` · LAP ${lap.lap}/${lap.count}` : '';
    const rows = order.map((s, i) => {
      const r = byName.get(s.name);
      return `<div class="standing${r && r === focus ? ' focused' : ''}"><strong>${i + 1}</strong><span class="standing-name" style="color:${css(s.colour)}">${esc(s.name)}${s.bot ? ' <small>BOT</small>' : ''}</span><b>${Math.floor(s.progress * 100)}%</b></div>`;
    }).join('');
    const commands = commandList(race), board = commandBoard(race);
    const headline = race.phase === 'join' ? `JOIN WINDOW · ${secondsLeft(race)} s` : race.phase === 'countdown' ? `${secondsLeft(race)}` : race.phase === 'racing' ? race.racers.some((r) => r.finishedAt !== undefined) ? `${race.trial ? 'TRIAL · ' : ''}FINISH TIMER · ${secondsLeft(race)} s` : race.trial ? 'TRIAL RACE' : 'RACE LIVE' : race.phase === 'results' ? 'RESULTS' : race.phase === 'cancelled' ? 'Race cancelled' : 'RHINO RACE';
    const resultRows = race.phase === 'results' ? `<section class="results"><header>${icon}<div><h1>${race.trial ? 'TRIAL RESULTS' : 'RESULTS'}</h1><h2>${esc(race.course.file.name)}</h2></div></header>${order.map((s, i) => `<div class="result"><strong>${i + 1}</strong><span style="color:${css(s.colour)}">${esc(s.name)}${s.bot ? ' <small>BOT</small>' : ''}</span><b>${s.finishTime === undefined ? 'DNF' : `${s.finishTime.toFixed(1)} s`}</b></div>`).join('')}<p class="next"><kbd>Enter</kbd> next race &nbsp; <kbd>S</kbd> race setup</p></section>` : '';
    // The event banner replaces the headline from a big event's turn until it lands.
    const playing = playingEvent(race);
    const hype = !hypeLive(race) ? '' : armed(race) ? `<span class="hype armed">NUKE ${race.hype.calls.size}/${HYPE.calls}</span>`
      : `<span class="hype" style="--fill:${Math.round(race.hype.points / HYPE.full * 100)}%">HYPE</span>`;
    const chips = eventChips(race);
    const timer = race.racers.some((r) => r.finishedAt !== undefined) ? `<small>FINISH TIMER · ${secondsLeft(race)} s</small>` : '';
    // A viewer racing now is named in their house colour.
    const house = new Map(race.racers.map((r) => [r.viewerId, css(r.colour)]));
    const chatLines = showChat ? race.chatLog.map((line) => `<div><b${house.has(line.viewerId) ? ` style="color:${house.get(line.viewerId)}"` : ''}>${esc(line.name)}</b> ${esc(line.text)}</div>`).join('') : '';
    const html = `<div class="left">${race.phase === 'results' ? '' : `<section class="standings"><header>${icon}<span>${esc(race.course.file.name)}${lapLabel}</span></header><div class="standings-head">POS <span>RACER</span><b>PROGRESS</b></div>${rows}</section>`}
      ${chatLines ? `<section class="chat">${chatLines}</section>` : ''}</div>
      ${playing ? `<div class="phase event-banner">${icon}<div>${esc(`${BIG_EVENTS[playing.event].label} · ${playing.by}`)}${playing.callers.length ? `<small>${esc(playing.callers.join(' · '))}</small>` : ''}${timer}</div></div>` : `<div class="phase">${headline}</div>`}
      ${race.paused ? '<div class="pause-banner">PAUSED</div>' : ''}
      ${race.phase === 'racing' && focus ? `<div class="lower-third" style="--house:${css(focus.colour)}"><strong>${order.findIndex((s) => s.name === focus.name) + 1}</strong><div>${esc(focus.name)}<small>${esc(shot!.reason)}</small></div></div>` : ''}
      ${race.phase === 'racing' || chips.length ? `<div class="queue">${race.phase === 'racing' ? hype : ''}${chips.map((c) => `<span${c.playing ? ' class="playing"' : ''}>${esc(c.label)}</span>`).join('')}</div>` : ''}
      ${board.length ? `<div class="commands command-board"><header>CHAT COMMANDS</header>${board.map((g) => `<div><b>${esc(g.heading)}</b><span>${g.commands.map((c) => `<i>${esc(c)}</i>`).join('')}</span></div>`).join('')}${extension ? '<p>No typing? Tap the buttons in the Twitch extension.</p>' : ''}</div>`
        : commands.length ? `<div class="commands">${commands.map(esc).join(' &nbsp; ')}</div>` : ''}
      ${race.phase === 'racing' && race.feed.length ? `<div class="feed">${race.feed.map((line) => `<div>${paintNames(line, colourOf)}</div>`).join('')}</div>` : ''}
      ${chatOffline || extensionOffline ? `<div class="offline">${extensionOffline ? '<span>EXTENSION OFFLINE</span>' : ''}${chatOffline ? '<span>CHAT OFFLINE</span>' : ''}</div>` : ''}
      ${resultRows}`;
    if (html !== previous) { root.innerHTML = html; previous = html; }
    brand.hidden = !!playing; // the event banner takes its place
  };
}
