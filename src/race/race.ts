import { addTank, bow, createField, drivable, DRONE_SPEED, findLanding, findRoute, isDriving, LEPTONS_PER_CELL, moveTank, orderMove, poseOf, random, reaches, SHIP_HULL, spotSpeed, stepTo, STEPS, tick, TICK_HZ, type Cell, type CellGrid, type Field, type Spot, type Tank } from '../movement/index.js';
import type { LandType } from '../battlefield/grid.js';
import { courseProgress, factoryCentre, factoryDoor, forkProgress, foundationOf, startFacing, type Course } from './course.js';
import { bridgeInProgress, repairBridge, tickBridges, toggleBridge, type BridgeAction, type BridgeGrid } from './bridge.js';

// The headless race (#6 rules, #8 chat contract): plain data stepped by `tickRace`, no rendering.

/** Field limits (#6). */
export const MAX_TANKS = 10;
const BOT_FILL = 8;
/** Cells a homing missile flies on past its target before it is gone; it starts 6 behind the target. */
const MISSILE_FLY_ON = 12;
/** Waypoint reach radius in cells (rulesmd `CloseEnough=2.25`). */
export const REACH = 2.25;
const COMMANDS = {
  rhino: { hint: '', cooldown: 0, racers: false },
  boost: { hint: ' [name]', cooldown: 20, racers: false },
  shield: { hint: '', cooldown: 30, racers: true },
  missile: { hint: ' [name]', cooldown: 30, racers: false },
  v3: { hint: ' [back|fwd]', cooldown: 20, racers: true },
  bridge: { hint: ' B1', cooldown: 60, racers: false },
} as const;
/** The chat commands' interactions, and the Tesla strike: a channel-point reward or the extension's button, never typed (#249). */
type Interaction = Exclude<keyof typeof COMMANDS, 'rhino'> | 'tesla';
const verbs = Object.keys(COMMANDS).filter((verb): verb is Exclude<Interaction, 'tesla'> => verb !== 'rhino');
const interactions: Interaction[] = [...verbs, 'tesla'];
/** Seconds of a reward's global cooldown (#251), after a Tesla strike or a Magnetron is accepted. */
export const GLOBAL_COOLDOWN = 30;
const label = (verb: keyof typeof COMMANDS) => `!${verb}${COMMANDS[verb].hint}`;

export type Phase = 'idle' | 'join' | 'countdown' | 'racing' | 'results' | 'cancelled';

/** One raw chat line from any source (test-chat panel now, platform adapters later). */
export interface ChatLine {
  /** Opaque, set by the adapter, e.g. `twitch:123`. */
  viewerId: string;
  /** Display name as the stream shows it. */
  name: string;
  text: string;
  /** A Twitch extension button press: acts as the typed command, but never shows in the chat panel. */
  via?: 'extension';
}

/** What a chat line did. `reason: 'ignored'` = silent: nothing shows on stream. */
export interface ChatResult {
  ok: boolean;
  reason: string;
}

/**
 * Big events (#101): one plays at a time from the event queue; `buildUp` is seconds from its turn to landing (the
 * Kirov's is open-ended: it lands with its last bomb).
 */
// ponytail: the Kirov's Infinity build-up keeps it playing until `kirovRun` sets its real landing; a per-event phase if more events wait like this.
export const BIG_EVENTS = { chronosphere: { label: 'CHRONOSPHERE', buildUp: 3 }, nuke: { label: 'NUKE', buildUp: 3 }, kirov: { label: 'KIROV', buildUp: Infinity }, desolator: { label: 'DESOLATOR', buildUp: 2 }, magnetron: { label: 'MAGNETRON', buildUp: 2 } } as const;
export type BigEvent = keyof typeof BIG_EVENTS;
/** A big event one viewer pays for, with a cheer or a redemption: every big event but the nuke. */
export type PaidEvent = Exclude<BigEvent, 'nuke'>;
/** A paid event a cheer sets off: every one but the Magnetron, which takes channel points. */
export type CheerEvent = Exclude<PaidEvent, 'magnetron'>;
/** Each paid event's name, as viewers see it in the command list. */
export const PAID_TITLES: Record<PaidEvent, string> = { kirov: 'Kirov', desolator: 'Desolator', chronosphere: 'Chronosphere', magnetron: 'Magnetron' };
/**
 * The channel-point rewards and what each sets off: its title (ASCII, at most 45 characters, viewer-facing only), the
 * prompt viewers see (at most 200) and the cost the operator is offered when the game first asks (#226); setup changes it later (#284).
 */
export const REWARDS: Partial<Record<Reward, { title: string; prompt: string; cost: number }>> = {
  magnetron: { title: 'Magnetron', prompt: 'A Yuri Magnetron lifts a random tank from the front half of the race with its magnetic beam and pulls it about 5 cells back through the air. Waits its turn with the other big events.', cost: 5000 },
  tesla: { title: 'Tesla', prompt: 'A Soviet Tesla tank chronoshifts in beside a random tank still racing, charges for 2 seconds and stuns every tank within 3 cells.', cost: 250 },
};
/** What a channel-point reward sets off: the Magnetron, a big event, or a Tesla strike, an instant audience interaction. */
export type Reward = 'magnetron' | 'tesla';
export const isReward = (action: string): action is Reward => Object.hasOwn(REWARDS, action);
/** Whether race setup leaves `reward`'s event on: the Magnetron under Chaos, the Tesla strike under Audience interactions. */
export const rewardOn = (race: Race, reward: Reward) => reward === 'tesla' ? race.enabled.has('tesla') : race.chaos.has(reward);
/** Titles of the rewards paid events had before they became cheers only (#184): their redemptions are refunded. */
export const RETIRED_REWARDS = ['Kirov', 'Desolator', 'Chronosphere'];
/** The bits a chat cheer must be exactly to set off each paid event (#175); distinct, so each amount means one event. */
export const CHEER_PRICES: Record<CheerEvent, number> = { desolator: 10, kirov: 20, chronosphere: 50 };
/** The paid event a chat cheer of this many bits sets off, if any: an ordinary cheer sets off nothing. */
export function cheerEvent(bits: number): CheerEvent | undefined {
  return (Object.keys(CHEER_PRICES) as CheerEvent[]).find((event) => CHEER_PRICES[event] === bits);
}
/** What race setup can switch off: the hype meter (and with it the nuke), each paid event and the course's war factories. */
export type Chaos = 'hype' | PaidEvent | 'warFactory';
/** Every chaos option, all on by default. */
export const CHAOS: Chaos[] = ['hype', ...(Object.keys(BIG_EVENTS) as BigEvent[]).filter((event): event is PaidEvent => event !== 'nuke'), 'warFactory'];
/** Frames from one big event landing to the next one's turn. */
const EVENT_GAP = 10 * TICK_HZ;
/** Frames a cheer-paid Chronosphere with no valid pair waits before trying again. */
const CHEER_RETRY = 10 * TICK_HZ;
/** Seconds the nuke falls before impact, under the siren. */
export const NUKE_FALL = 2.1;
/**
 * Kirov tuning (#109): cells ahead of the leading tank it hovers (nearest, furthest) but never within `clear` of the
 * finish, seconds it waits for a tank to come within `range` cells before it leaves refunded, bombs, seconds between
 * them and each falls, blast radius and knockback in cells.
 */
export const KIROV = { ahead: [5, 10], clear: 3, wait: 20, range: 2.5, bombs: 7, every: 1, fall: 0.5, blast: 1.5, knockback: 4 } as const;
/**
 * Desolator tuning (#110): cells ahead of the leading tank its radiation is aimed at when its turn comes (the leading
 * tank drives about 6 of them in the build-up, so it lands just ahead), radius in cells (stock `CellSpread=10`, halved),
 * speed factor at the centre and seconds it lasts.
 */
export const DESOLATOR = { ahead: 12, radius: 5, centre: 0.25, lasts: 15 } as const;
/**
 * War factory tuning (#207): range in cells from the middle of its foundation (a bit wider than radiation, so a factory
 * beside the course reaches the ideal line), seconds between terror drones, seconds a drone stays latched on, seconds
 * of drone immunity after it lets go, and the speed factor it leaves its tank at.
 */
export const WAR_FACTORY = { range: 6, every: 5, latch: 5, immune: 30, speed: 0.2 } as const;
/** Seconds a giant squid holds its ship still (#292): the driving a drone's latch costs, so it always costs what a drone costs. */
export const SQUID_HOLD = WAR_FACTORY.latch * (1 - WAR_FACTORY.speed);

/**
 * The Tesla tank and the Desolator sink in place on a naval course (#291): seconds after the Tesla tank fires (its discharge) and after the
 * Desolator's radiation lands that it starts down, seconds it takes to go under, and seconds its foam takes to fade.
 */
export const SINK = { tesla: 0.6, desolator: 0.5, takes: 1.5, foam: 7 } as const;

/** A Tesla tank or Desolator going down where it stood (cells), from race frame `at`. */
export interface Sink { kind: 'tesla' | 'desolator'; x: number; y: number; at: number }

/** Starts `kind` sinking at (x, y) `SINK[kind]` s from now, on a naval course only. */
const sink = (race: Race, kind: Sink['kind'], x: number, y: number) => { if (race.field.hull) race.sinks.push({ kind, x, y, at: race.frame + Math.round(SINK[kind] * TICK_HZ) }); };

/** A terror drone driving from its war factory to its target tank, or on a naval course a giant squid swimming from its naval shipyard. */
export interface Drone {
  /** Index into `course.factories`. */
  factory: number;
  target: Racer;
  /** Position in cells. */
  x: number;
  y: number;
  /** The spot it is driving into (or stands in), as a tank's `headTo`; its route starts here. */
  at: Spot;
  /** The spot it drove out of into `at`, so a drone leaving a bridge deck is still on it until it reaches the next cell. */
  from: Spot;
  /** Facings (0-7) still to drive from `at`. */
  path: number[];
  /** The target's cell its route leads to; undefined until it has one. */
  goal: Spot | undefined;
  /** Facing (0-7) of its last step. */
  facing: number;
}

/**
 * Magnetron tuning (#226): cells back along the ideal line it pulls its target (about 5 tank lengths), cells further
 * back it stands behind that landing, and seconds the tank flies.
 */
export const MAGNETRON = { pull: 5, behind: 3, flight: 1 } as const;

/** Hype meter tuning (#107): points per accepted interaction, grace and drain in seconds, full, the armed spell, chat-wide events a race. */
export const HYPE = { command: 1, redemption: 2, cheer: 3, grace: 5, drain: 2, full: 30, armed: 30, calls: 5, perRace: 2 } as const;

/** The hype meter: `drainAt` is the race frame it next loses a point; `armedUntil` the frame its armed spell ends. */
export interface Hype {
  points: number;
  drainAt: number;
  /** EVA has warned at half during this filling. */
  warned: boolean;
  armedUntil: number | undefined;
  /** Viewers who typed `!nuke` during this armed spell: viewer ID to display name. */
  calls: Map<string, string>;
}

const emptyHype = (): Hype => ({ points: 0, drainAt: 0, warned: false, armedUntil: undefined, calls: new Map() });

/** A redemption or cheer from a chat source: the paid entry beside `chat`. */
export interface PaidLine {
  viewerId: string;
  name: string;
  event: BigEvent | 'tesla';
  via: 'redemption' | 'cheer';
  /** A cheer bought in the Twitch extension: it plays even with its event switched off (#170). */
  extension?: boolean;
  /** The source's opaque redemption reference, handed back in a settlement. */
  reference: string;
}

/** What the chat source tells the platform about a redemption. */
export interface Settlement {
  reference: string;
  outcome: 'fulfilled' | 'refunded';
}

/** A big event in the event queue; `lands` is set once its turn comes. */
export interface Turn {
  event: BigEvent;
  viewerId: string;
  by: string;
  /** Undefined for a chat-wide event or a cheer, or once settled: nothing (more) to settle. */
  reference: string | undefined;
  /** Set off by a cheer: never fails, tries again `CHEER_RETRY` later or carries over to the next race instead. */
  cheer: boolean;
  /** Bought in the Twitch extension: skips the race-setup switch, now and when carried. */
  extension?: boolean;
  /** Race frame a cheer whose swap had no valid pair may take its turn again; it keeps its place meanwhile. */
  retryAt: number;
  lands: number | undefined;
  /** Chronosphere: the front-half and back-half tanks; nuke: the leading tank. */
  picks: Racer[];
  /** Nuke: the viewers who called it. */
  callers: string[];
  /** Nuke: the stunned tank whose stun ends first. */
  firstAway: Racer | undefined;
  /**
   * Kirov: the spot it hovers over and bombs (cells), the race frame it leaves on if no tank has come in range, the
   * frame its first bomb drops, and every tank its bombs caught.
   */
  ship: { x: number; y: number; waitUntil: number; firstDrop: number | undefined; caught: Racer[] } | undefined;
  /** Desolator: the point (cells) its radiation lands on. */
  patch: { x: number; y: number } | undefined;
  /** Magnetron: the point (cells) it stands on, behind where its target will land. */
  stand: { x: number; y: number } | undefined;
}

/** A big event in the queue, its turn not come yet. */
const newTurn = (event: BigEvent, viewerId: string, by: string, extra: Partial<Turn> = {}): Turn =>
  ({ event, viewerId, by, reference: undefined, cheer: false, retryAt: 0, lands: undefined, picks: [], callers: [], firstAway: undefined, ship: undefined, patch: undefined, stand: undefined, ...extra });

/** Radiation on the course: its centre in cells and the race frames it landed and fades on. */
export interface Radiation {
  x: number;
  y: number;
  from: number;
  until: number;
}

export interface Racer {
  /** Undefined for bots. */
  viewerId: string | undefined;
  /** Label on the tank: display name (`#2` on a collision) or `Bot1`… */
  name: string;
  bot: boolean;
  /** House colour: an index into the course art's coloured Rhinos, in join order (bots after the viewers). */
  colour: number;
  tank: Tank | undefined;
  /** Index into `course.waypoints` of the next waypoint; `waypoints.length` = heading for the finish. */
  next: number;
  /** Alternate leg being driven; cleared on reaching its merge waypoint or a move. */
  fork: { from: number; nextVia: number } | undefined;
  /** A ship's own aim (#288): the cell it sails for in place of waypoint `for`, beside it within reach, so ships spread out. */
  aim: { for: Cell; at: Cell } | undefined;
  /** Course progress in cells along the ideal line. */
  progress: number;
  /** Race frame (since GO) the tank finished on. */
  finishedAt: number | undefined;
  /** Seeded random tie-break: placings are never shared. */
  tie: number;
  boostUntil: number;
  shieldUntil: number;
  stunUntil: number;
  immunityUntil: number;
  /** Race frame its terror drone (giant squid) lets go on; drone immunity then runs to `droneImmunityUntil`. */
  dronedUntil: number;
  droneImmunityUntil: number;
  protectedUntil: number;
  botNext: number;
  botV3Next: boolean;
  /** The last Chronosphere: the cells left and landed on, and the race frame. */
  warp: { from: Cell; to: Cell; at: number } | undefined;
  /** The last knockback, drawn only: the cells the tank is thrown back along, from the one it was caught on to the one it landed on, and the race frame. */
  knock: { path: Spot[]; at: number } | undefined;
  /** The last Magnetron pull, drawn only: where (cells) the tank was lifted from and the race frame it was let go. */
  pull: { from: { x: number; y: number; deck: boolean }; at: number } | undefined;
}

export interface Race {
  course: Course;
  /** The tanks on the course's grid; a trial race on a course with its war factories elsewhere gets a new one. */
  field: Field;
  /** This race's seed: `createRace`'s for the page's first race, a fresh one for each later join window. */
  seed: number;
  phase: Phase;
  paused: boolean;
  /** A trial race (bots alone, from setup or the editor): chat can't touch it and it spends no reward or cheer. */
  trial: boolean;
  racers: Racer[];
  /** Frames left in the current timed phase (join window, countdown, finish timer once running). */
  timer: number;
  /** Frames since GO. */
  frame: number;
  finishFrames: number;
  /** Placings, set when the race ends. */
  results: Standing[];
  /** Interactions enabled for this race; setup can select a subset. */
  enabled: Set<Interaction>;
  cooldowns: Map<string, number>;
  /** Race frame each reward's global cooldown (#251) ends: one for everyone, set off by a redemption or the extension. */
  globalCooldowns: Record<Reward, number>;
  /** Visible lines, newest last: who did what to which tank, and failures with their reason. */
  feed: string[];
  feedUntil: Map<string, number>;
  sounds: string[];
  /**
   * Homing missiles in cells, moving `dx`/`dy` a tick: each homes on `target` to reach it on frame `arrives`, then flies
   * on `left` more cells at that speed.
   */
  missiles: { by: string; target: Racer | undefined; named: boolean; arrives: number; x: number; y: number; dx: number; dy: number; struck: Racer[]; left: number }[];
  lastHit: Racer | undefined;
  /** Who set off the interaction behind `lastHit`. */
  lastHitBy: string | undefined;
  lastHitFrame: number;
  v3s: { firer: Racer; x: number; y: number; dx: number; dy: number; travelled: number }[];
  /**
   * Tesla strikes charging: the Tesla tank stays beside `target` (x, y in cells) until it goes off. A redemption's
   * `reference` is settled then, or refunded at race end; undefined for the extension's or once settled.
   */
  teslas: { by: string; target: Racer; reference: string | undefined; x: number; y: number; arrives: number }[];
  bridgeGrid: BridgeGrid | undefined;
  bridgeActions: BridgeAction[];
  bridgeEntries: Map<Tank, Spot>;
  /** The event queue, playing turn first. */
  queue: Turn[];
  /** Race frame the next big event's turn may come on. */
  nextEventAt: number;
  /** The big event that landed last this race. */
  landed: Turn | undefined;
  /** Drained by the chat source, as the view drains `sounds`; kept across races until drained. */
  settlements: Settlement[];
  hype: Hype;
  /** Chat-wide events set off this race. */
  chatWide: number;
  /** The hype meter and paid events switched on for this race; setup can select a subset. */
  chaos: Set<Chaos>;
  /** Cheers waiting for the next race, in order: they survive `openJoinWindow` and take the first turns after its countdown. */
  carried: Turn[];
  /** Radiation the Desolator left on the course, until it fades. */
  radiation: Radiation[];
  /** A Tesla tank or Desolator sinking on a naval course, where it stood (cells): `at` is the race frame it starts down; kept until its foam fades. */
  sinks: Sink[];
  /** Terror drones driving to their tanks. */
  drones: Drone[];
  /** Race frame each war factory may next set off a drone on, by `course.factories` index. */
  factoryNext: number[];
  /** The last `CHAT_LOG` chat lines from any source, newest last, commands included; kept across races. */
  chatLog: ChatLine[];
}

/** Chat lines the stream can show at once. */
export const CHAT_LOG = 30;

export interface Standing {
  /** Undefined for bots. */
  viewerId: string | undefined;
  name: string;
  bot: boolean;
  colour: number;
  /** Course progress as a fraction of the whole race (1 when finished). */
  progress: number;
  /** Seconds from GO to finishing, or undefined (DNF). */
  finishTime: number | undefined;
}

/** The bridges a course's grid can toggle, when it has them. */
const bridgesOf = ({ grid }: Course) => 'bridge' in grid && 'bridges' in grid ? grid as BridgeGrid : undefined;

/** The field a race on `course` drives: its grid, and ships' hulls on a naval course. */
const fieldOf = (course: Course, seed: number) => createField(course.grid, seed, course.file.type === 'naval' ? SHIP_HULL : undefined);

/** A race on `course`, driving on its grid (the battlefield with its war factories standing). */
export function createRace(course: Course, seed: number): Race {
  const bridgeGrid = bridgesOf(course);
  return { course, field: fieldOf(course, seed), seed, phase: 'idle', paused: false, trial: false, racers: [], timer: 0, frame: 0, finishFrames: 0, results: [], enabled: new Set(interactions.filter((verb) => verb !== 'bridge' || (bridgeGrid && course.file.bridges.length))), cooldowns: new Map(), globalCooldowns: { magnetron: 0, tesla: 0 }, feed: [], feedUntil: new Map(), sounds: [], missiles: [], v3s: [], teslas: [], lastHit: undefined, lastHitBy: undefined, lastHitFrame: -1, bridgeGrid, bridgeActions: [], bridgeEntries: new Map(), queue: [], nextEventAt: 0, landed: undefined, settlements: [], hype: emptyHype(), chatWide: 0, chaos: new Set(CHAOS), carried: [], radiation: [], sinks: [], drones: [], factoryNext: [], chatLog: [] };
}

export function commandList(race: Race): string[] {
  if (race.paused || race.trial) return [];
  if (race.phase === 'join') return [label('rhino')];
  if (race.phase !== 'racing') return [];
  return [...verbs.filter((verb) => race.enabled.has(verb))
    .map((verb) => `${label(verb)}${COMMANDS[verb].racers ? ' (racers)' : ''}`), ...armed(race) ? ['!nuke'] : [],
    ...(Object.keys(CHEER_PRICES) as CheerEvent[]).filter((event) => race.chaos.has(event)).sort((a, b) => CHEER_PRICES[a] - CHEER_PRICES[b])
      .map((event) => `${CHEER_PRICES[event]} bits: ${PAID_TITLES[event]}`), ...rewardsOn(race).map((title) => `Channel points: ${title}`)];
}

/** The titles of the channel-point rewards whose events race setup leaves on. */
const rewardsOn = (race: Race) => (Object.keys(REWARDS) as Reward[]).filter((reward) => rewardOn(race, reward)).map((reward) => REWARDS[reward]!.title);

/** One row of the command board: who may use its commands, and those commands with their argument hints. */
export interface CommandGroup {
  heading: string;
  commands: string[];
}

/** The command board (join window only): every command race setup leaves on, grouped by who can use it. */
export function commandBoard(race: Race): CommandGroup[] {
  if (race.phase !== 'join' || race.paused || race.trial) return [];
  const on = verbs.filter((verb) => race.enabled.has(verb));
  return [
    { heading: 'Join the race', commands: [label('rhino')] },
    { heading: 'Racers', commands: on.filter((verb) => COMMANDS[verb].racers).map(label) },
    { heading: 'Viewers', commands: [...on.filter((verb) => !COMMANDS[verb].racers).map(label), ...hypeLive(race) ? ['!nuke'] : []] },
    { heading: 'Channel points', commands: rewardsOn(race) },
  ].filter((group) => group.commands.length);
}

/** Operator: opens the join window (default 90 s); the finish timer (default 60 s) starts at the first finish. */
export function openJoinWindow(race: Race, { joinSeconds = 90, finishSeconds = 60 } = {}): void {
  if (race.phase !== 'idle' && race.phase !== 'results' && race.phase !== 'cancelled') return;
  // A race replays from its seed alone; an empty join window (back to idle) ran nothing, so it keeps its seed.
  if (race.phase !== 'idle') race.seed = Math.floor(random(race.field) * 2 ** 32);
  Object.assign(race.field, { rng: race.seed >>> 0, frame: 0 });
  Object.assign(race, { phase: 'join', paused: false, trial: false, racers: [], timer: joinSeconds * TICK_HZ, frame: 0, finishFrames: finishSeconds * TICK_HZ, results: [] });
  race.field.tanks.length = 0;
  race.cooldowns.clear();
  race.globalCooldowns = { magnetron: 0, tesla: 0 };
  race.feed.length = 0;
  race.sounds.length = 0;
  race.feedUntil.clear();
  race.missiles.length = 0;
  race.lastHit = undefined;
  race.lastHitBy = undefined;
  race.lastHitFrame = -1;
  race.v3s.length = 0;
  race.teslas.length = 0;
  race.bridgeActions.length = 0;
  race.bridgeEntries.clear();
  race.queue.length = 0;
  race.nextEventAt = 0;
  race.landed = undefined;
  race.hype = emptyHype();
  race.chatWide = 0;
  race.radiation.length = 0;
  race.sinks.length = 0;
  race.drones.length = 0;
  race.factoryNext.length = 0;
  standBridges(race);
}

/**
 * Every bridge back up, on the grid it went down on: a battlefield's land and naval grids share their bridges, so one left down
 * must be repaired before a race switches grids, or the other grid's speeds go back in.
 */
function standBridges(race: Race): void {
  for (const [id, bridge] of race.bridgeGrid?.bridges.entries() ?? []) {
    if (bridge.destroyed) repairBridge(race.bridgeGrid!, id);
    bridge.changedAt = undefined;
  }
}

const IGNORED: ChatResult = { ok: false, reason: 'ignored' };

/** The chat-command contract: every line from every source comes through here. */
export function chat(race: Race, line: ChatLine): ChatResult {
  if (line.via !== 'extension') race.chatLog.push(line);
  if (race.chatLog.length > CHAT_LOG) race.chatLog.shift();
  if (race.paused || race.trial) return IGNORED;
  const words = line.text.trim().toLowerCase().split(/\s+/);
  if (words.length > 2) return IGNORED;
  const word = words[0] ?? '';
  if (!word.startsWith('!')) return IGNORED;
  if (word === '!nuke') return words.length === 1 ? callNuke(race, line) : IGNORED;
  if (word === '!magnetron') return words.length === 1 && line.via === 'extension' ? freeMagnetron(race, line) : IGNORED;
  if (word === '!tesla') return words.length === 1 && line.via === 'extension' ? freeTesla(race, line) : IGNORED;
  const verb = word.slice(1) as keyof typeof COMMANDS;
  if (!Object.hasOwn(COMMANDS, verb)) return IGNORED;
  if (verb === 'rhino') {
    if (words.length !== 1) return IGNORED;
    if (race.phase !== 'join' || race.racers.some((r) => r.viewerId === line.viewerId)) return IGNORED;
    const taken = (name: string) => /^bot[1-8]$/i.test(name) || race.racers.some((r) => r.name.toLowerCase() === name.toLowerCase());
    let name = line.name.trim() || line.viewerId;
    for (let n = 2, base = name; taken(name); n++) name = `${base}#${n}`;
    race.racers.push(racer(race, name, line.viewerId));
    race.sounds.push('ready');
    if (race.racers.length === MAX_TANKS) closeJoinWindow(race); // every course has exactly MAX_TANKS start cells
    return { ok: true, reason: `joined as ${name}` };
  }
  if (race.phase !== 'racing' || !race.enabled.has(verb)) return IGNORED;
  if ((verb === 'shield' && words.length !== 1) || (verb === 'bridge' && words.length !== 2) || (verb === 'v3' && words[1] && !['back', 'fwd'].includes(words[1])) || (verb !== 'shield' && words.length > 2)) return IGNORED;
  const reject = (reason: string) => rejectLine(race, line, reason);
  if (verb === 'bridge' && bridgeInProgress(race, words[1])) return IGNORED;
  const cooling = cooldownLeft(race, line);
  if (cooling) return cooling;
  if (verb === 'bridge') {
    const result = toggleBridge(race, words[1]);
    if (!result.ok) return result.reason === 'ignored' ? result : reject(result.reason);
    race.cooldowns.set(line.viewerId, race.frame + COMMANDS.bridge.cooldown * TICK_HZ);
    const repair = race.bridgeActions.at(-1)!.repair;
    post(race, `${line.name} sent ${repair ? 'an Engineer' : 'Crazy Ivan'} to bridge ${words[1]!.toUpperCase()}`);
    addHype(race, HYPE.command);
    return result;
  }
  let target: Racer | undefined;
  let named = false;
  const own = race.racers.find((r) => r.viewerId === line.viewerId);
  if (verb === 'shield' || verb === 'v3' || (verb === 'boost' && !words[1] && own && own.finishedAt === undefined)) {
    target = own;
    if (!target || target.finishedAt !== undefined) return reject('not a racing racer');
  } else if (words[1]) {
    named = true;
    const name = words[1].replace(/^@/, '');
    const candidates = race.racers.filter((r) => r.finishedAt === undefined);
    target = candidates.find((r) => r.name.toLowerCase() === name);
    if (!target && name.length >= 3) {
      const matches = candidates.filter((r) => r.name.toLowerCase().startsWith(name));
      if (matches.length > 1) return reject('ambiguous name');
      target = matches[0];
    }
    if (!target) return reject('unknown name');
    if (verb === 'missile' && target.protectedUntil > race.frame) return reject('target protected');
    if (verb === 'missile' && target.immunityUntil > race.frame && target.shieldUntil <= race.frame) return reject('target unable');
  } else {
    target = randomTarget(race, verb === 'missile');
    if (!target) return reject('no target available');
  }
  race.cooldowns.set(line.viewerId, race.frame + COMMANDS[verb].cooldown * TICK_HZ);
  if (verb === 'boost') {
    target.boostUntil = race.frame + 5 * TICK_HZ;
    target.tank!.speedFactor = 1.5;
    race.sounds.push('boost');
    post(race, `${line.name} ▸ boost ▸ ${target.name}`);
  } else if (verb === 'shield') shield(race, target, line.name);
  else if (verb === 'v3') {
    const back = words[1] === 'back' || (!words[1] && standings(race).find((s) => s.finishTime === undefined)?.name === target.name);
    launchV3(race, target, back);
  } else if (verb === 'missile') {
    // From 6 cells behind the target, the way it is facing, so it flies along the track through whoever is there.
    const facing = target.tank!.facing * 2 * Math.PI / 65536, ux = Math.sin(facing), uy = -Math.cos(facing), ticks = Math.round(1.5 * TICK_HZ);
    race.missiles.push({ by: line.name, target, named, arrives: race.frame + ticks, x: target.tank!.x / 256 - 6 * ux, y: target.tank!.y / 256 - 6 * uy,
      dx: 6 * ux / ticks, dy: 6 * uy / ticks, struck: [], left: MISSILE_FLY_ON });
    race.sounds.push('missileLaunch');
  }
  addHype(race, HYPE.command);
  return { ok: true, reason: `${verb} ${target.name}` };
}

/** A failed chat line: the feed says why, throttled. */
function rejectLine(race: Race, line: ChatLine, reason: string): ChatResult {
  postThrottled(race, line.viewerId, `${line.name}: ${reason}`);
  return { ok: false, reason };
}

/** Seconds left of `reward`'s global cooldown, 0 when it isn't running. */
export const globalCooldown = (race: Race, reward: Reward) => Math.max(0, Math.ceil((race.globalCooldowns[reward] - race.frame) / TICK_HZ));
const startGlobalCooldown = (race: Race, reward: Reward) => { race.globalCooldowns[reward] = race.frame + GLOBAL_COOLDOWN * TICK_HZ; };

/** The bounce while the viewer's cooldown runs, or `reward`'s global cooldown in its place, if it does. */
function cooldownLeft(race: Race, line: ChatLine, reward?: Reward): ChatResult | undefined {
  const left = reward ? globalCooldown(race, reward) : Math.ceil(((race.cooldowns.get(line.viewerId) ?? 0) - race.frame) / TICK_HZ);
  return left > 0 ? rejectLine(race, line, `cooldown ${left} s`) : undefined;
}

/** The Twitch extension's free Magnetron button (#226): queued like a redemption, held to the global cooldown, one waiting per viewer. */
function freeMagnetron(race: Race, line: ChatLine): ChatResult {
  if (race.phase !== 'racing' || !race.chaos.has('magnetron')) return IGNORED;
  const cooling = cooldownLeft(race, line, 'magnetron');
  if (cooling) return cooling;
  if (race.queue.some((t) => t.event === 'magnetron' && t.viewerId === line.viewerId)) return rejectLine(race, line, 'Magnetron already waiting');
  startGlobalCooldown(race, 'magnetron');
  race.queue.push(newTurn('magnetron', line.viewerId, line.name));
  addHype(race, HYPE.command);
  return { ok: true, reason: 'queued' };
}

/** A random tank still racing; for a stun, not one its stun immunity would shrug off, unless shielded. */
function randomTarget(race: Race, stun: boolean): Racer | undefined {
  const candidates = race.racers.filter((r) => r.finishedAt === undefined && (!stun || r.immunityUntil <= race.frame || r.shieldUntil > race.frame));
  return candidates[Math.floor(random(race.field) * candidates.length)];
}

/** A Tesla strike on a random tank still racing (#249): the tank charges beside it for 2 s, then goes off. */
function teslaStrike(race: Race, by: string, reference?: string): Racer | undefined {
  const target = randomTarget(race, true);
  if (!target) return;
  race.teslas.push({ by, target, reference, x: target.tank!.x / 256, y: target.tank!.y / 256, arrives: race.frame + 2 * TICK_HZ });
  race.sounds.push('teslaCharge');
  return target;
}

/** The Twitch extension's free Tesla button (#249): a strike held to the global cooldown, though chat can't type it. */
function freeTesla(race: Race, line: ChatLine): ChatResult {
  if (race.phase !== 'racing' || !race.enabled.has('tesla')) return IGNORED;
  const cooling = cooldownLeft(race, line, 'tesla');
  if (cooling) return cooling;
  const target = teslaStrike(race, line.name);
  if (!target) return rejectLine(race, line, 'no target available');
  startGlobalCooldown(race, 'tesla');
  addHype(race, HYPE.command);
  return { ok: true, reason: `tesla ${target.name}` };
}

/**
 * Seconds a cooldown runs after `result` of a viewer's `verb`: the command's own after a success, the global one after a
 * Tesla or Magnetron, what a cooldown bounce says is left.
 */
export function cooldownAfter(verb: Interaction | 'magnetron', { ok, reason }: ChatResult): number {
  return ok ? isReward(verb) ? GLOBAL_COOLDOWN : COMMANDS[verb].cooldown : Number(/^cooldown (\d+) s$/.exec(reason)?.[1] ?? 0);
}

/** `!nuke` while armed: free, and each viewer counts once per armed spell. */
function callNuke(race: Race, line: ChatLine): ChatResult {
  const { hype } = race;
  if (!armed(race) || hype.calls.has(line.viewerId)) return IGNORED;
  hype.calls.set(line.viewerId, line.name);
  post(race, `${line.name} ▸ NUKE ${hype.calls.size}/${HYPE.calls}`);
  if (hype.calls.size === HYPE.calls) {
    // The next turn: behind only a big event already playing and nukes already waiting.
    let at = 0;
    while (race.queue[at] && (race.queue[at]!.lands !== undefined || race.queue[at]!.event === 'nuke')) at++;
    race.queue.splice(at, 0, newTurn('nuke', '', 'CHAT', { callers: [...hype.calls.values()] }));
    race.hype = emptyHype();
    race.chatWide++;
  }
  return { ok: true, reason: `nuke ${hype.calls.size}/${HYPE.calls}` };
}

/**
 * The paid entry: queues a redemption during a race, refunds it outside one or when its event is switched off; a cheer
 * queues ahead of redemptions, and does nothing while its event is switched off unless bought in the extension. Chat
 * sources pick a cheer's event with `cheerEvent`.
 */
export function paid(race: Race, line: PaidLine): ChatResult {
  const cheer = line.via === 'cheer', extension = cheer && line.extension === true;
  if (line.event === 'tesla') return cheer ? IGNORED : redeemTesla(race, line);
  if (line.event === 'nuke' || (!extension && !race.chaos.has(line.event))) {
    if (cheer) return IGNORED;
    settle(race, line.reference, 'refunded');
    return { ok: false, reason: 'switched off' };
  }
  const turn = newTurn(line.event, line.viewerId, line.name, { reference: cheer ? undefined : line.reference, cheer, extension });
  if (cheer && !viewersRacing(race)) {
    race.carried.push(turn);
    return { ok: true, reason: 'next race' };
  }
  if (race.phase !== 'racing' || race.trial) {
    settle(race, line.reference, 'refunded');
    return { ok: false, reason: 'not racing' };
  }
  if (line.event === 'magnetron') {
    const left = globalCooldown(race, 'magnetron');
    if (left) {
      settle(race, line.reference, 'refunded');
      return { ok: false, reason: `cooldown ${left} s` };
    }
    startGlobalCooldown(race, 'magnetron');
  }
  // Behind the one playing, a waiting nuke and earlier cheers; redemptions just go last.
  const at = cheer ? race.queue.findIndex((t) => t.lands === undefined && t.event !== 'nuke' && !t.cheer) : -1;
  race.queue.splice(at < 0 ? race.queue.length : at, 0, turn);
  addHype(race, HYPE[line.via]);
  return { ok: true, reason: 'queued' };
}

/** A Tesla redemption (#249): strikes straight away, no turn to wait; refunded when switched off, outside a race, cooling down or with no target. */
function redeemTesla(race: Race, line: PaidLine): ChatResult {
  const refund = (reason: string) => { settle(race, line.reference, 'refunded'); return { ok: false, reason }; };
  if (!race.enabled.has('tesla')) return refund('switched off');
  if (race.phase !== 'racing' || race.trial) return refund('not racing');
  const left = globalCooldown(race, 'tesla');
  if (left) return refund(`cooldown ${left} s`);
  const target = teslaStrike(race, line.name, line.reference);
  if (!target) return refund('no target available');
  startGlobalCooldown(race, 'tesla');
  addHype(race, HYPE.redemption);
  return { ok: true, reason: `tesla ${target.name}` };
}

/** An accepted interaction from a viewer fills the hype meter and restarts the grace before it drains. */
function addHype(race: Race, points: number): void {
  const { hype } = race;
  if (hype.armedUntil !== undefined || !hypeLive(race)) return;
  hype.points = Math.min(HYPE.full, hype.points + points);
  hype.drainAt = race.frame + (HYPE.grace + HYPE.drain) * TICK_HZ;
  if (!hype.warned && hype.points >= HYPE.full / 2) {
    hype.warned = true;
    race.sounds.push('nukeDetected');
  }
  if (hype.points === HYPE.full) {
    hype.armedUntil = race.frame + HYPE.armed * TICK_HZ;
    hype.calls.clear();
    race.sounds.push('nukeReady');
  }
}

/** The armed spell runs out into a drain from full; an empty meter starts a new filling. */
function drainHype(race: Race): void {
  const { hype } = race;
  if (hype.armedUntil !== undefined) {
    if (race.frame < hype.armedUntil) return;
    hype.armedUntil = undefined;
    hype.drainAt = race.frame + HYPE.drain * TICK_HZ;
  }
  if (!hype.points || race.frame < hype.drainAt) return;
  if (!--hype.points) hype.warned = false;
  hype.drainAt = race.frame + HYPE.drain * TICK_HZ;
}

/** The hype meter is on screen: gone for the rest of the race once its last chat-wide event is set off. */
export const hypeLive = (race: Race) => !race.trial && race.chaos.has('hype') && race.chatWide < HYPE.perRace;

/** The hype meter is armed: `!nuke` counts. */
export const armed = (race: Race) => race.phase === 'racing' && race.hype.armedUntil !== undefined;

/** The next big event's turn comes, the playing one lands, or it fizzles; the next waits `EVENT_GAP` after a landing. */
function playEvents(race: Race): void {
  if (race.frame < race.nextEventAt) return;
  // The first turn that's due takes the front: a cheer trying again lets the ones behind it go first meanwhile.
  const due = race.queue.findIndex((t) => t.retryAt <= race.frame);
  if (due < 0) return;
  const turn = race.queue.splice(due, 1)[0]!;
  race.queue.unshift(turn);
  const nuke = turn.event === 'nuke', kirov = turn.event === 'kirov', desolator = turn.event === 'desolator', magnetron = turn.event === 'magnetron';
  const aim = turn.event === 'chronosphere' ? swapPicks : magnetron ? magnetronPick : leaderTarget;
  if (turn.lands === undefined) {
    if (!aim(race, turn)) return fizzle(race);
    turn.lands = race.frame + BIG_EVENTS[turn.event].buildUp * TICK_HZ;
    race.sounds.push({ nuke: 'nukeLaunch', chronosphere: 'chronoSelect', kirov: 'kirovCreated', desolator: 'desolatorVoice', magnetron: 'magnetronVoice' }[turn.event]);
    if (magnetron) race.sounds.push('magnetronBeam');
    // ponytail: aimed by top speed on clear ground; a slower leading tank meets it later, a faster one is over its edge.
    if (desolator) {
      const { x, y } = lineAt(race.course, turn.picks[0]!.progress + DESOLATOR.ahead);
      turn.patch = { x, y };
    }
    if (kirov) {
      // Never so near the finish that tanks finish before coming in range: right over the leading tank if it is that near.
      const [near, far] = KIROV.ahead, lead = turn.picks[0]!.progress;
      const { x, y } = lineAt(race.course, Math.max(lead, Math.min(lead + near + random(race.field) * (far - near), race.course.length - KIROV.clear)));
      turn.ship = { x, y, waitUntil: race.frame + KIROV.wait * TICK_HZ, firstDrop: undefined, caught: [] };
    }
  } else if (kirov) kirovRun(race, turn);
  else if (race.frame < turn.lands) {
    // A target that finishes is replaced at once, so the target ring and the director follow the new one.
    if (turn.picks.some((r) => r.finishedAt !== undefined) && !aim(race, turn)) fizzle(race);
    else if (nuke && race.frame === turn.lands - Math.round(NUKE_FALL * TICK_HZ)) race.sounds.push('nukeSiren');
  } else {
    if (!aim(race, turn)) return fizzle(race);
    if (nuke) nukeImpact(race, turn);
    else if (desolator) {
      race.radiation.push({ x: turn.patch!.x, y: turn.patch!.y, from: race.frame, until: race.frame + DESOLATOR.lasts * TICK_HZ });
      race.sounds.push('desolatorDeploy');
      sink(race, 'desolator', turn.patch!.x, turn.patch!.y);
      post(race, `${turn.by} ▸ ${BIG_EVENTS.desolator.label} ▸ ${turn.picks[0]!.name}`);
    } else if (magnetron) {
      if (!pull(race, turn.picks[0]!)) return fizzle(race);
      post(race, `${turn.by} ▸ ${BIG_EVENTS.magnetron.label} ▸ ${turn.picks[0]!.name}`);
    } else {
      if (!chronosphere(race, turn.picks[0]!, turn.picks[1]!)) return fizzle(race);
      race.sounds.push('chrono');
      post(race, `${turn.by} ▸ ${BIG_EVENTS[turn.event].label} ▸ ${turn.picks[0]!.name} ⇄ ${turn.picks[1]!.name}`);
    }
    land(race, turn);
  }
}

/** The playing big event lands: the next one's turn waits `EVENT_GAP`. */
function land(race: Race, turn: Turn): void {
  race.queue.shift();
  race.landed = turn;
  race.nextEventAt = race.frame + EVENT_GAP;
  settle(race, turn.reference, 'fulfilled');
}

/** Takes the leading tank as the target: the waiting Kirov's is whoever leads now, the nuke keeps its own while it races; false with none left. */
function leaderTarget(race: Race, turn: Turn): boolean {
  if (turn.event === 'nuke' && turn.picks[0] && turn.picks[0].finishedAt === undefined) return true;
  const leading = ranked(race).find((r) => r.finishedAt === undefined);
  turn.picks = leading ? [leading] : [];
  return !!leading;
}

/**
 * Stuns every tank on the field for 2 s + course progress % × 60 ms + 0–2 s (seeded), so each restarts at its own
 * moment; only a shield up at impact saves a tank, stun immunity doesn't, and a longer stun already running stands.
 */
function nukeImpact(race: Race, turn: Turn): void {
  for (const r of race.racers) {
    if (r.finishedAt !== undefined || r.shieldUntil > race.frame) continue;
    const frames = Math.round((2 + r.progress / race.course.length * 100 * 0.06 + random(race.field) * 2) * TICK_HZ);
    stun(race, r, Math.max(frames, r.stunUntil - race.frame));
    if (!turn.firstAway || r.stunUntil < turn.firstAway.stunUntil) turn.firstAway = r;
  }
  race.sounds.push('nukeExplosion');
  post(race, `${turn.by} ▸ ${BIG_EVENTS.nuke.label} ▸ all`);
}

/** Race frames the Kirov's bombs drop on, once a tank has come in range. */
export const kirovDrops = (turn: Turn): number[] => turn.ship?.firstDrop === undefined ? []
  : Array.from({ length: KIROV.bombs }, (_, i) => turn.ship!.firstDrop! + Math.round(i * KIROV.every * TICK_HZ));

/** Race frames the Kirov's bombs land on, `KIROV.fall` s after each drops. */
export const kirovImpacts = (turn: Turn): number[] => kirovDrops(turn).map((drop) => drop + Math.round(KIROV.fall * TICK_HZ));

/**
 * The Kirov hovers over its spot, the leading tank as its target, until a tank comes in range, or leaves refunded once
 * `KIROV.wait` runs out; then it drops its bombs there (the redemption is fulfilled with the first), following the tank
 * nearest its spot, and lands with the last.
 */
function kirovRun(race: Race, turn: Turn): void {
  const ship = turn.ship!, off = (r: Racer) => Math.hypot(r.tank!.x / 256 - ship.x, r.tank!.y / 256 - ship.y);
  const racing = race.racers.filter((r) => r.finishedAt === undefined), near = (r: Racer, cells: number) => racing.includes(r) && off(r) <= cells;
  if (ship.firstDrop === undefined) {
    if (!leaderTarget(race, turn) || race.frame >= ship.waitUntil) return fizzle(race);
    if (!racing.some((r) => near(r, KIROV.range))) return;
    ship.firstDrop = race.frame;
    turn.lands = kirovImpacts(turn).at(-1)!;
    settle(race, turn.reference, 'fulfilled');
    turn.reference = undefined;
  }
  // The target ring stays on the spot; the director follows whichever tank is nearest it.
  if (racing.length) turn.picks = [racing.reduce((a, b) => (off(b) < off(a) ? b : a))];
  if (kirovDrops(turn).includes(race.frame)) race.sounds.push('kirovAttack');
  if (!kirovImpacts(turn).includes(race.frame)) return;
  // A bomb lands: every tank in the blast is stunned as by a hit and knocked back; a shield blocks both, stun immunity only the stun.
  for (const r of race.racers.filter((r) => near(r, KIROV.blast) && r.shieldUntil <= race.frame).sort((a, b) => a.progress - b.progress)) { // the rearmost first, so the ones ahead land clear of them
    if (r.immunityUntil <= race.frame) stun(race, r, 3 * TICK_HZ);
    knockBack(race, r);
    if (!ship.caught.includes(r)) ship.caught.push(r);
  }
  race.sounds.push('hit');
  if (race.frame < turn.lands!) return;
  kirovLine(race, turn);
  land(race, turn);
}

/** The Kirov's one feed line: the first tank its bombs caught and how many others, or that they missed. */
function kirovLine(race: Race, turn: Turn): void {
  const [first, ...others] = turn.ship!.caught;
  post(race, `${turn.by} ▸ ${BIG_EVENTS.kirov.label} ▸ ${first ? `${first.name}${others.length ? ` +${others.length}` : ''}` : 'missed'}`);
}

/** Knocks `r` back `KIROV.knockback` cells along the ideal line, to the nearest cell there that is at least a cell behind it. */
function knockBack(race: Race, r: Racer): void {
  const shift = shiftTo(race, r, r.progress - KIROV.knockback, (s, next) => courseProgress(race.course, s.x + 0.5, s.y + 0.5, next) <= r.progress - 1);
  if (!shift) return;
  const from = { ...r.tank!.cell }, route = findRoute(race.field.grid, from, shift.landing) ?? [];
  const path = [from];
  for (const face of route) path.push(stepTo(race.field.grid, path.at(-1)!, face)!);
  // ponytail: no route (never seen: the landing reaches the next waypoint, as the caught cell does) draws a straight throw; route round it if one is seen.
  if (!route.length) path.push(shift.landing);
  r.knock = { path, at: race.frame };
  move(race, r, shift);
}

/** Where the Magnetron pulls `r`: the nearest cell to `MAGNETRON.pull` cells back along the ideal line that is at least a cell behind it. */
const pullShift = (race: Race, r: Racer) => shiftTo(race, r, r.progress - MAGNETRON.pull, (s, next) => courseProgress(race.course, s.x + 0.5, s.y + 0.5, next) <= r.progress - 1);

/**
 * Keeps the Magnetron's target while it races, else picks a random unshielded tank from the front half of the tanks still
 * racing (rounded up) that has somewhere to land; it stands behind that landing and holds the tank in its beam (no stun)
 * through the build-up. False with no target, or once the target is shielded.
 */
function magnetronPick(race: Race, turn: Turn): boolean {
  const kept = turn.picks[0];
  if (kept && kept.finishedAt === undefined) return kept.shieldUntil <= race.frame;
  const order = ranked(race).filter((r) => r.finishedAt === undefined);
  const front = order.slice(0, Math.ceil(order.length / 2)).filter((r) => r.shieldUntil <= race.frame && pullShift(race, r));
  const r = front[Math.floor(random(race.field) * front.length)];
  turn.picks = r ? [r] : [];
  if (!r) return false;
  const { x, y } = lineAt(race.course, r.progress - MAGNETRON.pull - MAGNETRON.behind);
  turn.stand = race.field.hull ? onLand(race.course.grid, x, y) : { x, y };
  // Until it lets go: a target picked again in the build-up is held only for what is left of it.
  const left = (turn.lands ?? race.frame + BIG_EVENTS.magnetron.buildUp * TICK_HZ) - race.frame;
  r.tank!.stunnedUntil = Math.max(r.tank!.stunnedUntil, race.field.frame + left);
  return true;
}

/** Ground no Magnetron stands on: water, the shoreline's beach, and cliffs and the cells off the map (rock). */
const WET_OR_ROCK = new Set<LandType>(['Water', 'Beach', 'Rock']);

/** On a naval course the Magnetron stands on dry land: the centre of the land cell nearest (x, y), or (x, y) with none. */
// ponytail: scans every cell per pick; fine at a pick every few seconds.
function onLand(grid: CellGrid & { land?: readonly LandType[] }, x: number, y: number): { x: number; y: number } {
  let best = { x, y }, off = Infinity;
  for (let i = 0; i < grid.width * grid.height; i++) {
    const cx = i % grid.width + 0.5, cy = Math.floor(i / grid.width) + 0.5, d = Math.hypot(cx - x, cy - y);
    if (d < off && !grid.blocked[i] && !WET_OR_ROCK.has(grid.land?.[i] ?? 'Water')) [best, off] = [{ x: cx, y: cy }, d];
  }
  return best;
}

/** The Magnetron lets go: `r` flies back to where it lands, held there till it touches down; false with nowhere to land. */
function pull(race: Race, r: Racer): boolean {
  const shift = pullShift(race, r);
  if (!shift) return false;
  const tank = r.tank!;
  r.pull = { from: { x: tank.x / 256, y: tank.y / 256, deck: tank.cell.deck }, at: race.frame };
  move(race, r, shift);
  tank.stunnedUntil = Math.max(tank.stunnedUntil, race.field.frame + MAGNETRON.flight * TICK_HZ);
  return true;
}

/** The big event playing now: its turn has come and it hasn't landed yet. */
export const playingEvent = (race: Race): Turn | undefined => race.queue[0]?.lands === undefined ? undefined : race.queue[0];

/** The big event playing now, else the one that landed last this race. */
export const latestEvent = (race: Race): Turn | undefined => playingEvent(race) ?? race.landed;

/** The event-queue chips in order: the playing one lit, a chat-wide event's reading "next", a carried cheer's "next race". */
export const eventChips = (race: Race): { label: string; playing: boolean }[] => [...race.phase === 'racing' ? race.queue : [], ...race.carried]
  .map((t) => ({ label: `${BIG_EVENTS[t.event].label} · ${t.event === 'nuke' ? 'next' : t.by}${race.carried.includes(t) ? ' · next race' : ''}`, playing: t.lands !== undefined }));

/** A race viewers are in: not between races, nor an editor simulation run by bots alone, which never spends a cheer. */
const viewersRacing = (race: Race) => race.phase === 'racing' && race.racers.some((r) => !r.bot);

/** A cheer still waiting at race end takes its turn in the next race, picked afresh there. */
const carry = (race: Race, turn: Turn) => race.carried.push(Object.assign(turn, { lands: undefined, picks: [], retryAt: 0 }));

/** A chat-wide event (no reference) has nothing to settle. */
const settle = (race: Race, reference: string | undefined, outcome: Settlement['outcome']) => { if (reference !== undefined) race.settlements.push({ reference, outcome }); };

function fizzle(race: Race): void {
  const turn = race.queue.shift()!;
  // One that played its build-up still takes the gap before the next turn.
  if (turn.lands !== undefined) race.nextEventAt = race.frame + EVENT_GAP;
  if (turn.cheer) {
    race.queue.unshift(Object.assign(turn, { lands: undefined, picks: [], retryAt: race.frame + CHEER_RETRY }));
    return postThrottled(race, turn.viewerId, `${turn.by} ▸ ${BIG_EVENTS[turn.event].label} · retrying`);
  }
  if (turn.reference === undefined) return; // a chat-wide event is dropped
  settle(race, turn.reference, 'refunded');
  postThrottled(race, turn.viewerId, `${turn.by} ▸ ${BIG_EVENTS[turn.event].label} · refunded`);
}

/**
 * Keeps each Chronosphere pick that is still racing unshielded, else picks again from its half of the tanks still
 * racing; false with no valid pair.
 */
function swapPicks(race: Race, turn: Turn): boolean {
  const order = ranked(race).filter((r) => r.finishedAt === undefined), half = Math.floor(order.length / 2);
  const ok = (r: Racer | undefined) => r !== undefined && r.finishedAt === undefined && r.shieldUntil <= race.frame;
  for (const [i, side] of [order.slice(0, half), order.slice(half)].entries()) {
    if (ok(turn.picks[i])) continue;
    const candidates = side.filter((r) => ok(r) && r !== turn.picks[1 - i]);
    turn.picks[i] = candidates[Math.floor(random(race.field) * candidates.length)]!;
  }
  return ok(turn.picks[0]) && ok(turn.picks[1]);
}

/** Two moves: each tank lands on (or beside) the other's cell and drives on with its waypoints. False if one can't land (a ship: its whole hull). */
function chronosphere(race: Race, a: Racer, b: Racer): boolean {
  const { field, course } = race;
  const goal = (r: Racer) => r.fork && course.forks.get(r.fork.from)!.via[r.fork.nextVia] || course.waypoints[r.next] || course.finish;
  // Each lands where it can take the other's way on, a ship at its own heading.
  const takes = (r: Racer, place: Racer) => (s: Spot) => reaches(field, r.tank!, s, goal(place));
  const cellA = { ...a.tank!.cell }, from = { x: cellA.x, y: cellA.y }, to = { x: b.tank!.cell.x, y: b.tank!.cell.y };
  const landA = findLanding(field, a.tank!, to, takes(a, b));
  if (!landA) return false;
  moveTank(field, a.tank!, landA);
  // A's cell is free now, so B lands on it exactly.
  const landB = findLanding(field, b.tank!, from, takes(b, a));
  if (!landB) {
    moveTank(field, a.tank!, cellA);
    return false;
  }
  moveTank(field, b.tank!, landB);
  a.warp = { from, to: { x: landA.x, y: landA.y }, at: race.frame };
  b.warp = { from: to, to: { x: landB.x, y: landB.y }, at: race.frame };
  for (const d of race.drones) d.target = d.target === a ? b : d.target === b ? a : d.target; // a drone goes for whoever now stands where its target was
  const place = { next: a.next, fork: a.fork, progress: a.progress };
  Object.assign(a, { next: b.next, fork: b.fork, progress: b.progress });
  Object.assign(b, place);
  return true;
}

type Shift = { landing: Spot; next: number };

/** The point `along` cells into the ideal line (clamped to it), in cells, and the waypoint next from there (-1: the finish). */
function lineAt(course: Course, along: number): { x: number; y: number; next: number } {
  along = Math.max(0, Math.min(course.length, along));
  const i = Math.max(1, course.along.findIndex((d) => d >= along));
  const a = course.line[i - 1]!, b = course.line[i]!;
  const t = (along - course.along[i - 1]!) / (course.along[i]! - course.along[i - 1]! || 1);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, next: course.waypointAlong.findIndex((d) => d >= along) };
}

/**
 * The cell nearest the ideal line `along` cells in that takes `racer`, outside the finish area, with a way on and
 * passing `ok`; undefined if none. A tank on a bridge's deck or low strip lands on that bridge if it can, else on the ground.
 */
function shiftTo(race: Race, racer: Racer, along: number, ok = (_s: Spot, _next: number) => true): Shift | undefined {
  const { course, field } = race, { x, y, next } = lineAt(course, along), to = course.waypoints[next] ?? course.finish;
  const { cell } = racer.tank!, i = cell.y * field.grid.width + cell.x;
  const id = field.grid.bridge?.[i] ?? -1, bridge = cell.deck || race.bridgeGrid?.bridges[id]?.kind === 'low' ? id : -1; // not a ground tank under (or where was) a deck
  const land = (on: number) => findLanding(field, racer.tank!, { x: x - 0.5, y: y - 0.5 },
    (s) => !course.finishArea.has(s.y * field.grid.width + s.x) && ok(s, next) && reaches(field, racer.tank!, s, to), on);
  const landing = (bridge >= 0 ? land(bridge) : undefined) ?? land(-1);
  return landing && { landing, next: next < 0 ? course.waypoints.length : next };
}

/** A move: the tank drives on from its new cell towards the waypoint after it (re-pathed next frame). */
function move(race: Race, r: Racer, { landing, next }: Shift): void {
  moveTank(race.field, r.tank!, landing);
  r.next = next;
  r.fork = undefined;
  r.progress = courseProgress(race.course, landing.x + 0.5, landing.y + 0.5, next);
}

const racer = (race: Race, name: string, viewerId?: string): Racer =>
  ({ viewerId, name, bot: viewerId === undefined, colour: race.racers.length, tank: undefined, next: 0, fork: undefined, aim: undefined, progress: 0, finishedAt: undefined, tie: random(race.field), boostUntil: 0, shieldUntil: 0, stunUntil: 0, immunityUntil: 0, dronedUntil: 0, droneImmunityUntil: 0, protectedUntil: 0, botNext: 0, botV3Next: false, warp: undefined, knock: undefined, pull: undefined });

function launchV3(race: Race, firer: Racer, back: boolean): void {
  race.sounds.push('cannon', 'v3Launch');
  const facing = firer.tank!.facing * 2 * Math.PI / 65536;
  const sign = back ? -1 : 1;
  race.v3s.push({ firer, x: firer.tank!.x / 256, y: firer.tank!.y / 256,
    dx: Math.sin(facing) * sign, dy: -Math.cos(facing) * sign, travelled: 0 });
}

/** A feed line for a viewer at most every 3 s: failures and refunds. */
function postThrottled(race: Race, viewerId: string, text: string): void {
  if ((race.feedUntil.get(viewerId) ?? 0) > race.frame) return;
  post(race, text);
  race.feedUntil.set(viewerId, race.frame + 3 * TICK_HZ);
}

/** A feed line; the feed keeps the newest 5. */
function post(race: Race, text: string): void {
  race.feed.push(text);
  if (race.feed.length > 5) race.feed.shift();
}

function shield(race: Race, r: Racer, by: string): void {
  r.shieldUntil = race.frame + 6 * TICK_HZ;
  race.sounds.push('shield');
  post(race, `${by} ▸ shield ▸ ${r.name}`);
}

/** Stops `r` burning for `frames`, then 3 s of stun immunity. */
function stun(race: Race, r: Racer, frames: number): void {
  r.stunUntil = race.frame + frames;
  r.immunityUntil = r.stunUntil + 3 * TICK_HZ;
  r.tank!.stunnedUntil = race.field.frame + frames;
}

/** Stuns `r` unless it is shielded, immune or finished; the feed names who stunned it and with what. */
function hit(race: Race, r: Racer, verb: Interaction, named: boolean, by: string): void {
  if (r.finishedAt !== undefined || r.shieldUntil > race.frame || r.immunityUntil > race.frame) return;
  stun(race, r, 3 * TICK_HZ);
  race.lastHit = r;
  race.lastHitBy = by;
  race.lastHitFrame = race.frame;
  if (named) r.protectedUntil = race.frame + 15 * TICK_HZ;
  race.sounds.push('hit');
  post(race, `${by} ▸ ${verb} ▸ ${r.name}`);
}

/** Closes the join window: bots fill to 8, tanks go on random start cells facing the first waypoint, 3-2-1. */
function closeJoinWindow(race: Race) {
  if (!race.racers.length) {
    race.phase = 'idle';
    return;
  }
  for (let n = 1; race.racers.length < BOT_FILL; n++) race.racers.push(racer(race, `Bot${n}`));
  const cells = [...race.course.startGrid];
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(random(race.field) * (i + 1));
    [cells[i], cells[j]] = [cells[j]!, cells[i]!];
  }
  const first = race.course.waypoints[0] ?? race.course.finish;
  race.racers.forEach((r, i) => {
    const c = cells[i]!;
    r.tank = addTank(race.field, c, { facing: startFacing(c, first) });
    r.progress = courseProgress(race.course, c.x + 0.5, c.y + 0.5, 0);
    if (r.bot) { r.botNext = 5 * TICK_HZ + Math.floor(random(race.field) * 5 * TICK_HZ); r.botV3Next = random(race.field) < 0.5; }
  });
  race.phase = 'countdown';
  race.timer = 3 * TICK_HZ;
}

/** Operator: closes the join window now instead of when its timer runs out (ignored while paused). */
export function startNow(race: Race): void {
  if (race.phase === 'join' && !race.paused) closeJoinWindow(race);
}

/** A trial race (setup, course editor): ends any race, then races `course` with bots alone, one per start cell up to `bots`, straight to 3-2-1. */
export function simulateRace(race: Race, course: Course, bots = 10): void {
  endRace(race);
  standBridges(race);
  // The editor's draft may stand its war factories elsewhere: a grid of its own, so a field of its own.
  if (course.grid !== race.course.grid || course.file.type !== race.course.file.type) [race.field, race.bridgeGrid] = [fieldOf(course, race.seed), bridgesOf(course)];
  race.course = course;
  openJoinWindow(race);
  race.trial = true;
  for (let n = 1; n <= Math.min(bots, course.startGrid.length); n++) race.racers.push(racer(race, `Bot${n}`));
  closeJoinWindow(race);
}

/** Trial race speed: 100–300% (#241). A live race always runs at 1. */
export const TRIAL_SPEED = { min: 1, max: 3, step: 0.25 };

/**
 * The fixed-step loop's ticks for a frame of `seconds` at `speed`, and the time still owed. At most 10 × speed run
 * in one frame; the rest carries over, so a faster race only runs ticks sooner and never skips one.
 */
export function ticksDue(acc: number, seconds: number, speed: number): [ticks: number, acc: number] {
  acc += seconds * speed;
  const ticks = Math.min(Math.floor(acc * TICK_HZ + 1e-9), Math.ceil(10 * speed));
  return [ticks, acc - ticks / TICK_HZ];
}

/** Seconds left on the start countdown (3, 2, 1), the join window or the finish timer. */
export const secondsLeft = (race: Race) => Math.ceil(race.timer / TICK_HZ);

/** A race under way: its join window, countdown or the race itself. */
export const running = (race: Race) => ['join', 'countdown', 'racing'].includes(race.phase);

/** Operator: cancels a young race, or builds the same results as an expired finish timer. */
export function endRace(race: Race): void {
  if (!running(race)) return;
  const progress = race.racers.length ? race.racers.reduce((sum, r) => sum + (r.finishedAt === undefined ? r.progress / race.course.length : 1), 0) / race.racers.length : 0;
  race.phase = race.phase === 'racing' && progress >= 0.5 ? 'results' : 'cancelled';
  race.paused = false;
  race.results = race.phase === 'results' ? standings(race) : [];
  refundQueue(race);
}

/** Course editor: stops a trial race with no results, clears it off the battlefield, and goes back to idle. */
export function stopRace(race: Race): void {
  endRace(race);
  openJoinWindow(race); // its reset clears tanks, missiles, drones, radiation and the rest
  race.phase = 'idle';
}

/**
 * At race end every big event still queued or playing is refunded, dropped if chat set it off, or carried to the next
 * race if a cheer did; a Kirov already bombing posts its line. A redeemed Tesla strike still charging is refunded too.
 */
function refundQueue(race: Race): void {
  race.bridgeActions.length = 0;
  for (const strike of race.teslas) { settle(race, strike.reference, 'refunded'); strike.reference = undefined; }
  for (const turn of race.queue.splice(0)) {
    if (turn.cheer) carry(race, turn);
    if (turn.ship?.firstDrop !== undefined) kirovLine(race, turn);
    settle(race, turn.reference, 'refunded');
  }
}

/** One frame (1 / TICK_HZ s). */
export function tickRace(race: Race): void {
  if (race.paused) return;
  if (race.phase === 'join' && --race.timer <= 0) closeJoinWindow(race);
  else if (race.phase === 'countdown' && --race.timer <= 0) {
    race.phase = 'racing';
    // A chat cheer for an event switched off this race keeps waiting for one that has it on; an extension cheer plays.
    const due = viewersRacing(race) ? race.carried.filter((t) => t.event !== 'nuke' && (t.extension || race.chaos.has(t.event))) : [];
    race.queue.push(...due);
    race.carried = race.carried.filter((t) => !due.includes(t));
  }
  else if (race.phase === 'racing') drive(race);
}

const near = (tank: Tank, c: Cell) => !tank.cell.deck && Math.hypot(tank.x / 256 - c.x - 0.5, tank.y / 256 - c.y - 0.5) <= REACH;

/** Cells either side of a waypoint a ship's aim may lie: rounded to a cell it stays within `REACH`, so reaching it reaches the waypoint. */
const AIM_SPREAD = 1.5;

/**
 * A ship's aim for `waypoint` (#288): a seeded cell up to `AIM_SPREAD` across its approach, drawn afresh for each
 * waypoint, so ships sail their own lines and none settles on one. The waypoint itself unless that cell is open water,
 * two cells every way round (ADR 0011: a hull turns and sails on freely there, so the aim never strands a ship), and
 * in the finish area for the finish.
 */
function aimFor(race: Race, r: Racer, waypoint: Cell): Cell {
  if (r.aim?.for === waypoint) return r.aim.at;
  const { course, field } = race, tank = r.tank!;
  const dx = waypoint.x + 0.5 - tank.x / 256, dy = waypoint.y + 0.5 - tank.y / 256, d = Math.hypot(dx, dy) || 1;
  const across = (random(field) * 2 - 1) * AIM_SPREAD;
  const at = { x: Math.round(waypoint.x - (dy / d) * across), y: Math.round(waypoint.y + (dx / d) * across) };
  // As `findRoute`'s open water: water `around` cells every way round, the reach of a hull turning and stepping on.
  const hull = field.hull!, around = Math.ceil(hull.reach + hull.radius + 0.5);
  let open = true;
  for (let y = at.y - around; y <= at.y + around; y++) for (let x = at.x - around; x <= at.x + around; x++) open &&= drivable(field.grid, x, y);
  const ok = open && (waypoint !== course.finish || course.finishArea.has(at.y * field.grid.width + at.x));
  r.aim = { for: waypoint, at: ok ? at : waypoint };
  return r.aim.at;
}

function drive(race: Race) {
  const { course, field } = race;
  race.frame++;
  tickBridges(race);
  for (const r of race.racers) if (r.bot && r.finishedAt === undefined && race.frame >= r.botNext) {
    if (r.botV3Next && race.enabled.has('v3')) launchV3(race, r, random(field) < 0.5);
    else if (!r.botV3Next && race.enabled.has('shield')) shield(race, r, r.name);
    r.botV3Next = !r.botV3Next;
    r.botNext = race.frame + (5 + Math.floor(random(field) * 5)) * TICK_HZ;
  }
  race.radiation = race.radiation.filter((patch) => patch.until > race.frame);
  race.sinks = race.sinks.filter((s) => race.frame < s.at + SINK.foam * TICK_HZ);
  for (const s of race.sinks) if (s.at === race.frame) race.sounds.push('sink');
  // A shield raised with a terror drone on cancels it: the drone lets go, and drone immunity runs from then.
  for (const r of race.racers) if (r.dronedUntil > race.frame && r.shieldUntil > race.frame) Object.assign(r, { dronedUntil: race.frame, droneImmunityUntil: race.frame + WAR_FACTORY.immune * TICK_HZ });
  for (const r of race.racers) if (r.tank) r.tank.speedFactor = (r.boostUntil > race.frame ? 1.5 : 1) * irradiated(race, r) * (r.dronedUntil > race.frame && !field.hull ? WAR_FACTORY.speed : 1);
  if (race.chaos.has('warFactory')) warFactories(race);
  race.drones = race.drones.filter((d) => driveDrone(race, d));
  // A giant squid holds its ship still a frame at a time, so a shield raised in its grip frees it at once.
  if (field.hull) for (const r of race.racers) if (r.tank && r.dronedUntil > race.frame) r.tank.stunnedUntil = Math.max(r.tank.stunnedUntil, field.frame + 1);
  // A missile homes on its target, stuns every tank in its way there and beyond, then flies off; a shield spares only
  // the tank it is on.
  for (let i = race.missiles.length - 1; i >= 0; i--) {
    const m = race.missiles[i]!, px = m.x, py = m.y;
    if (m.target?.finishedAt !== undefined) m.target = undefined;
    const ticksLeft = Math.max(1, m.arrives - race.frame);
    if (m.target) Object.assign(m, { dx: (m.target.tank!.x / 256 - px) / ticksLeft, dy: (m.target.tank!.y / 256 - py) / ticksLeft });
    const step = Math.hypot(m.dx, m.dy), ux = m.dx / (step || 1), uy = m.dy / (step || 1);
    if (!m.target) m.left -= step;
    m.x += m.dx; m.y += m.dy;
    const inWay = race.racers.filter((r) => !m.struck.includes(r) && r.finishedAt === undefined && r.tank)
      .map((r) => {
        const x = r.tank!.x / 256 - px, y = r.tank!.y / 256 - py;
        return { r, along: x * ux + y * uy, aside: Math.abs(x * uy - y * ux) };
      }).filter(({ r, along, aside }) => (r === m.target && ticksLeft === 1) || (along >= 0 && along <= step && aside <= 0.55))
      .sort((a, b) => a.along - b.along);
    for (const { r } of inWay) {
      m.struck.push(r);
      race.sounds.push('missileImpact');
      hit(race, r, 'missile', m.named && r === m.target, m.by);
      if (r === m.target) m.target = undefined;
    }
    if (!m.target && m.left <= 0) race.missiles.splice(i, 1);
  }
  for (let i = race.v3s.length - 1; i >= 0; i--) {
    const v3 = race.v3s[i]!, px = v3.x, py = v3.y;
    v3.x += v3.dx * (12 / (1.5 * TICK_HZ)); v3.y += v3.dy * (12 / (1.5 * TICK_HZ));
    v3.travelled += 12 / (1.5 * TICK_HZ);
    const hits = race.racers.filter((r) => r !== v3.firer && r.finishedAt === undefined && r.tank)
      .map((r) => {
        const x = r.tank!.x / 256 - px, y = r.tank!.y / 256 - py;
        return { r, along: x * v3.dx + y * v3.dy, aside: Math.abs(x * v3.dy - y * v3.dx) };
      }).filter(({ along, aside }) => along >= 0 && along <= 12 / (1.5 * TICK_HZ) && aside <= 0.55)
      .sort((a, b) => a.along - b.along)[0];
    if (hits) { hit(race, hits.r, 'v3', false, v3.firer.name); race.v3s.splice(i, 1); race.sounds.push('v3Impact'); }
    else if (v3.travelled >= 12) { race.v3s.splice(i, 1); race.sounds.push('v3Impact'); }
  }
  for (let i = race.teslas.length - 1; i >= 0; i--) {
    const strike = race.teslas[i]!, t = strike.target;
    if (t.finishedAt === undefined) Object.assign(strike, { x: t.tank!.x / 256, y: t.tank!.y / 256 });
    if (strike.arrives > race.frame) continue;
    race.teslas.splice(i, 1);
    race.sounds.push('teslaStrike');
    settle(race, strike.reference, 'fulfilled');
    sink(race, 'tesla', strike.x, strike.y);
    // Never named (a random tank), so no tank it stuns gets a named hit's protection.
    for (const r of race.racers) if (r.finishedAt === undefined && r.tank && Math.hypot(r.tank.x / 256 - strike.x, r.tank.y / 256 - strike.y) <= 3) hit(race, r, 'tesla', false, strike.by);
  }
  playEvents(race);
  drainHype(race);
  tick(field);
  const anyFinished = race.racers.some((r) => r.finishedAt !== undefined);
  for (const r of race.racers) {
    const tank = r.tank!;
    if (r.finishedAt !== undefined) continue;
    // Waypoints count only when reached; a move (#43) sets `next` to the first waypoint ahead of where it lands.
    if (r.fork) {
      const via = course.forks.get(r.fork.from)!.via;
      while (r.fork.nextVia < via.length && near(tank, via[r.fork.nextVia]!)) r.fork.nextVia++;
    }
    while ((!r.fork || r.fork.nextVia === course.forks.get(r.fork.from)!.via.length) &&
      r.next < course.waypoints.length && near(tank, course.waypoints[r.next]!)) {
      r.fork = undefined;
      const from = r.next++;
      if (course.forks.has(from) && random(field) < course.forks.get(from)!.weight / 100) {
        r.fork = { from, nextVia: 0 };
        r.next = course.forks.get(from)!.to;
      }
    }
    r.progress = r.fork ? forkProgress(course, r.fork.from, tank.x / 256, tank.y / 256) : courseProgress(course, tank.x / 256, tank.y / 256, r.next);
    // A ship finishes as soon as its bow tip touches the finish area; a tank once it stands in it.
    const tip = field.hull ? bow(field.hull, poseOf(tank)) : { x: tank.cell.x, y: tank.cell.y }, tx = Math.floor(tip.x), ty = Math.floor(tip.y);
    if (r.next === course.waypoints.length && !tank.cell.deck && tx >= 0 && tx < field.grid.width && course.finishArea.has(ty * field.grid.width + tx)) {
      r.finishedAt = race.frame;
      r.progress = course.length;
      field.tanks.splice(field.tanks.indexOf(tank), 1); // the tank leaves the battlefield
      continue;
    }
    const waypoint = r.fork && course.forks.get(r.fork.from)!.via[r.fork.nextVia] || course.waypoints[r.next] || course.finish;
    const to = field.hull ? aimFor(race, r, waypoint) : waypoint;
    // ponytail: re-searches every frame while a goal stays unreachable (only after the grid changes, #44); a ship whose
    // aim can't be reached searches twice that frame, then drops the aim for the leg.
    if (tank.goal?.x !== to.x || tank.goal.y !== to.y) if (tank.goal || !isDriving(tank)) {
      if (orderMove(field, tank, to) || to === waypoint) continue;
      r.aim = { for: waypoint, at: waypoint }; // an aim a ship can't sail to falls back on the waypoint itself
      orderMove(field, tank, waypoint);
    }
  }
  if (!anyFinished && race.racers.some((r) => r.finishedAt !== undefined)) race.timer = race.finishFrames;
  else if (anyFinished) race.timer--;
  // One tank still racing can only place last, so the race ends as the one before it finishes.
  const racing = race.racers.filter((r) => r.finishedAt === undefined).length;
  if (!racing || (anyFinished && (racing === 1 || race.timer <= 0))) {
    race.phase = 'results';
    race.results = standings(race);
    refundQueue(race);
  }
}

/** Each war factory (naval shipyard) whose time has come sets off a terror drone (giant squid) for a random eligible tank in range, if any. */
function warFactories(race: Race): void {
  const size = foundationOf(race.course.file);
  race.course.factories.forEach((f, i) => {
    if (race.frame < (race.factoryNext[i] ?? 0)) return;
    const centre = factoryCentre(f, size), door = factoryDoor(f, size);
    const eligible = race.racers.filter((r) => r.finishedAt === undefined && r.tank && r.shieldUntil <= race.frame &&
      r.dronedUntil <= race.frame && r.droneImmunityUntil <= race.frame && !race.drones.some((d) => d.target === r) &&
      Math.hypot(r.tank.x / LEPTONS_PER_CELL - centre.x, r.tank.y / LEPTONS_PER_CELL - centre.y) <= WAR_FACTORY.range &&
      findRoute(race.field.grid, door, r.tank.cell) !== undefined);
    if (!eligible.length) return;
    const target = eligible[Math.floor(random(race.field) * eligible.length)]!;
    race.drones.push({ factory: i, target, x: door.x + 0.5, y: door.y + 0.5, at: door, from: door, path: [], goal: undefined, facing: race.field.hull ? 2 : 4 }); // a squid faces +x
    race.factoryNext[i] = race.frame + WAR_FACTORY.every * TICK_HZ;
    race.sounds.push('droneOut');
  });
}

/**
 * A frame of a terror drone: it drives cell by cell along its route to its target's cell at drone speed (slowed by the
 * terrain as a tank is), routing again as the target moves, then onto the tank, and latches on. A tank shielded by then
 * shakes it off with no drone immunity, and one with drone immunity (chrono-swapped into its path) is left alone. False
 * once it is done: latched, shaken off, or its target finished or out of reach.
 */
function driveDrone(race: Race, d: Drone): boolean {
  const { grid } = race.field, r = d.target, tank = r.tank!;
  if (r.finishedAt !== undefined) return false;
  const step = DRONE_SPEED * spotSpeed(grid, d.at) / LEPTONS_PER_CELL;
  const toward = (x: number, y: number) => {
    const off = Math.hypot(x - d.x, y - d.y);
    if (off <= step) [d.x, d.y] = [x, y];
    else { d.x += (x - d.x) / off * step; d.y += (y - d.y) / off * step; }
    return off <= step;
  };
  if (d.at.x === tank.cell.x && d.at.y === tank.cell.y && d.at.deck === tank.cell.deck) {
    // In the tank's cell: straight onto it.
    if (!toward(tank.x / LEPTONS_PER_CELL, tank.y / LEPTONS_PER_CELL)) return true;
    if (r.shieldUntil <= race.frame && r.droneImmunityUntil <= race.frame) {
      r.dronedUntil = race.frame + Math.round((race.field.hull ? SQUID_HOLD : WAR_FACTORY.latch) * TICK_HZ);
      r.droneImmunityUntil = r.dronedUntil + WAR_FACTORY.immune * TICK_HZ;
      race.sounds.push('droneLatch');
    }
    return false;
  }
  if (d.goal?.x !== tank.cell.x || d.goal.y !== tank.cell.y || d.goal.deck !== tank.cell.deck) {
    const route = findRoute(grid, d.at, tank.cell);
    if (!route) return false;
    d.path = route;
    d.goal = { ...tank.cell };
  }
  // ponytail: a step ends at the cell centre, so a drone loses the rest of that frame's move; carry it over if drones look slow.
  // One already past its cell's centre on its way on (it went straight for a tank that has just left the cell) never turns back to it.
  const ahead = d.path[0] === undefined ? undefined : STEPS[d.path[0]]!;
  const past = ahead && droneSpot(d) === d.at && (d.at.x + 0.5 - d.x) * ahead.x + (d.at.y + 0.5 - d.y) * ahead.y < 0;
  if (!past && !toward(d.at.x + 0.5, d.at.y + 0.5)) return true;
  const face = d.path.shift(), next = face === undefined ? undefined : stepTo(grid, d.at, face);
  if (next) [d.from, d.at, d.facing] = [d.at, next, face!];
  else d.goal = undefined; // the grid changed under it (a bridge went): route again
  return true;
}

/** The spot a drone is in: `at` once it has crossed into that cell, the spot it came from until then (#250). */
export const droneSpot = (d: Drone): Spot => Math.floor(d.x) === d.at.x && Math.floor(d.y) === d.at.y ? d.at : d.from;

/**
 * Speed factor radiation leaves `r` at: from 1 at a patch's edge linearly down to `DESOLATOR.centre` at its centre,
 * never 0; overlapping patches multiply. A shield ignores it.
 */
const irradiated = (race: Race, r: Racer) => r.shieldUntil > race.frame ? 1 : race.radiation.reduce((factor, patch) =>
  factor * Math.min(1, DESOLATOR.centre + (1 - DESOLATOR.centre) * Math.hypot(r.tank!.x / 256 - patch.x, r.tank!.y / 256 - patch.y) / DESOLATOR.radius), 1);

/** Racers in standings order. */
const ranked = (race: Race) => [...race.racers]
  .sort((a, b) => (a.finishedAt ?? Infinity) - (b.finishedAt ?? Infinity) || b.progress - a.progress || a.tie - b.tie);

/** Every tank: finished ones in finish order, then by course progress; ties broken by seed. */
export function standings(race: Race): Standing[] {
  const len = race.course.length || 1;
  return ranked(race).map((r) => ({ viewerId: r.viewerId, name: r.name, bot: r.bot, colour: r.colour, progress: r.finishedAt === undefined ? Math.min(r.progress / len, 1) : 1, finishTime: r.finishedAt === undefined ? undefined : r.finishedAt / TICK_HZ }));
}
