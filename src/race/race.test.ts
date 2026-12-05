import { describe, expect, it } from 'vitest';
import { findRoute, hullFits, hullsOverlap, moveTank, poseOf, stepTo, tankCell, type CellGrid, type Spot } from '../movement/index.js';
import { courseProgress, loadCourse, mapHash, type CourseFile } from './course.js';
import { readCourseFile } from './courseFile.js';
import { CHAT_LOG, CHEER_PRICES, chat, cheerEvent, commandList, createRace, droneSpot, endRace, eventChips, hypeLive, commandBoard, openJoinWindow, paid, REWARDS, secondsLeft, simulateRace, standings, startNow, stopRace, tickRace, type PaidEvent, type Race, type Racer } from './race.js';
import { TICK_HZ } from '../movement/index.js';
import { readdirSync, readFileSync } from 'node:fs';
import { describeInstall, readFromDir } from '../../test/install.js';
import { importBattlefield } from '../battlefield/import.js';

/** Course files and release export files (`*.rhino-course.json`), by path. */
const COURSES: Record<string, string> = Object.fromEntries(['courses', 'release-courses'].flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [`${dir}/${f}`, readFileSync(`${dir}/${f}`, 'utf8')])));

/** A grid from rows of chars: `.` clear ground, `#` blocked. */
function grid(rows: string[]): CellGrid {
  const width = rows[0]!.length, height = rows.length, n = width * height;
  const cells = rows.join('');
  return {
    width, height, speed: Array.from(cells, (c) => (c === '#' ? 0 : 1)), level: new Array(n).fill(0),
    ramp: new Array(n).fill(0), blocked: Array.from(cells, (c) => c === '#'), deck: new Array(n).fill(-1),
  };
}

const MAP = new TextEncoder().encode('[Map]\nTheater=TEMPERATE\n');

/** 30×20 open ground with a wall block in the middle to drive round. */
const ARENA = grid(Array.from({ length: 20 }, (_, y) => Array.from({ length: 30 }, (_, x) => (x >= 10 && x < 20 && y >= 7 && y < 13 ? '#' : '.')).join('')));

const START = [[2, 2], [3, 2], [4, 2], [5, 2], [6, 2], [2, 4], [3, 4], [4, 4], [5, 4], [6, 4]] as [number, number][];

/** A circuit round the block clockwise, `count` laps, finishing back beside the start grid. */
function loopCourse(count = 2): CourseFile {
  return {
    name: 'Test loop', map: 'test.map', mapHash: mapHash(MAP), source: 'shipped', author: 'tests', link: '',
    startGrid: START, waypoints: [[24, 3], [24, 16], [6, 16], [6, 8]], laps: [{ from: 0, to: 3, count }], finish: [3, 7], bridges: [],
  };
}

describe('course', () => {
  it('refuses a course whose map hash does not match the map file', () => {
    expect(() => loadCourse(loopCourse(), new TextEncoder().encode('another map'), ARENA)).toThrow(/hash/i);
    expect(loadCourse(loopCourse(), MAP, ARENA).waypoints.length).toBeGreaterThan(0);
  });
  it('drives a chosen fork through its via cell and rejoins at the next waypoint', () => {
    const open = grid(Array.from({ length: 20 }, () => '.'.repeat(30)));
    const file: CourseFile = { ...loopCourse(1), waypoints: [[14, 3], [19, 3], [24, 3]], laps: [], finish: [27, 3], forks: [{ from: 0, to: 2, via: [[14, 15], [24, 15]], weight: 100 }] };
    const race = createRace(loadCourse(file, MAP, open), 5);
    simulateRace(race, race.course, 1);
    ticks(race, 3 * TICK_HZ);
    const runner = race.racers[0]!;
    let sawFork = false, sawVia = false;
    for (let i = 0; i < 8000 && runner.finishedAt === undefined; i++) {
      tickRace(race);
      if (runner.fork) { sawFork = true; expect(runner.next).toBe(2); }
      if (runner.fork?.nextVia === 1) sawVia = true;
    }
    expect(sawFork).toBe(true);
    expect(sawVia).toBe(true);
    expect(runner.fork).toBeUndefined();
    expect(runner.finishedAt).toBeDefined();

    file.forks![0]!.weight = 0;
    const straight = createRace(loadCourse(file, MAP, open), 5);
    simulateRace(straight, straight.course, 1);
    ticks(straight, 3 * TICK_HZ);
    let sawMainWaypoint = false;
    for (let i = 0; i < 8000 && straight.racers[0]!.finishedAt === undefined; i++) {
      tickRace(straight);
      expect(straight.racers[0]!.fork).toBeUndefined();
      if (straight.racers[0]!.next === 1) sawMainWaypoint = true;
    }
    expect(sawMainWaypoint).toBe(true);
    expect(straight.racers[0]!.finishedAt).toBeDefined();
  });
});

const course = (file = loopCourse()) => loadCourse(file, MAP, ARENA);
const say = (race: Race, viewerId: string, text: string, name = viewerId) => chat(race, { viewerId, name, text });
const ticks = (race: Race, n: number) => { for (let i = 0; i < n; i++) tickRace(race); };
/** A Tesla redemption that lands on `target`: every other tank is stun-immune for the random pick alone. */
const teslaOn = (race: Race, target: Racer, name = 'viewer', reference = 'tesla') => {
  const others = race.racers.filter((r) => r !== target), was = others.map((r) => r.immunityUntil);
  for (const r of others) r.immunityUntil = Infinity;
  const result = paid(race, { viewerId: name, name, event: 'tesla', via: 'redemption', reference });
  others.forEach((r, i) => { r.immunityUntil = was[i]!; });
  return result;
};
/**
 * Ticks until the race enters `phase`, on the tick that ends the one before. Race rules (a queued turn coming, tanks
 * driving) run from the next tick: GO is not yet a race frame.
 */
const untilPhase = (race: Race, phase: Race['phase']) => { for (let i = 0; race.phase !== phase; i++) { if (i > 600 * TICK_HZ) throw new Error(`never ${phase}`); tickRace(race); } };
const racing = (seed = 1) => {
  const race = createRace(course(), seed);
  openJoinWindow(race, { joinSeconds: 1 });
  say(race, 'a', '!rhino', 'Kane');
  say(race, 'b', '!rhino', 'Kara');
  ticks(race, 4 * TICK_HZ);
  return race;
};

describe('audience interactions', () => {
  describe.each([undefined, 'extension'] as const)('boost via %s', (via) => {
    const boost = (race: Race, viewerId: string, text = '!boost') => chat(race, { viewerId, name: viewerId, text, via });

    it('boosts only the racer sending the bare command, with the usual feed and cooldown', () => {
      const race = racing(3), own = race.racers[0]!;
      own.boostUntil = race.frame + TICK_HZ;
      expect(boost(race, 'a')).toEqual({ ok: true, reason: 'boost Kane' });
      expect(own.boostUntil).toBe(race.frame + 5 * TICK_HZ);
      expect(own.tank!.speedFactor).toBe(1.5);
      expect(race.racers.slice(1).every((r) => r.boostUntil === 0)).toBe(true);
      expect(race.feed.at(-1)).toBe('a ▸ boost ▸ Kane');
      expect(race.cooldowns.get('a')).toBe(race.frame + 20 * TICK_HZ);
      const bursts = race.racers.map((r) => r.boostUntil);
      expect(boost(race, 'a')).toEqual({ ok: false, reason: 'cooldown 20 s' });
      expect(race.racers.map((r) => r.boostUntil)).toEqual(bursts);
    });

    it('boosts a random tank after the racer finishes, still respecting the viewer cooldown', () => {
      const race = racing(3);
      race.racers[0]!.finishedAt = race.frame;
      expect(boost(race, 'a').ok).toBe(true);
      expect(race.racers[0]!.boostUntil).toBe(0);
      expect(race.racers.filter((r) => r.boostUntil > race.frame)).toHaveLength(1);
      const bursts = race.racers.map((r) => r.boostUntil);
      expect(boost(race, 'a')).toEqual({ ok: false, reason: 'cooldown 20 s' });
      expect(race.racers.map((r) => r.boostUntil)).toEqual(bursts);
    });

    it('keeps random boosts for non-racers and named boosts for everyone', () => {
      const race = racing(3);
      expect(boost(race, 'viewer').ok).toBe(true);
      expect(race.racers.filter((r) => r.boostUntil > race.frame)).toHaveLength(1);
      expect(boost(race, 'a', '!boost Kara')).toEqual({ ok: true, reason: 'boost Kara' });
      expect(boost(race, 'other', '!boost Kane')).toEqual({ ok: true, reason: 'boost Kane' });
      expect(race.racers[0]!.boostUntil).toBe(race.frame + 5 * TICK_HZ);
      expect(race.racers[1]!.boostUntil).toBe(race.frame + 5 * TICK_HZ);
    });
  });

  it('keeps the last chat lines for the stream, plain chat and commands alike, across races', () => {
    const race = racing();
    for (let i = 0; i < CHAT_LOG + 5; i++) say(race, 'c', `hello ${i}`, 'Cody');
    say(race, 'a', '!boost Kara');
    endRace(race);
    openJoinWindow(race);
    expect(race.chatLog).toHaveLength(CHAT_LOG);
    expect(race.chatLog.at(-2)).toEqual({ viewerId: 'c', name: 'Cody', text: `hello ${CHAT_LOG + 4}` });
    expect(race.chatLog.at(-1)!.text).toBe('!boost Kara');
  });

  it('acts on an extension press exactly as on the typed command, but leaves it out of the chat log', () => {
    const run = (via?: 'extension') => {
      const race = racing(3);
      const press = (viewerId: string, text: string) => chat(race, { viewerId, name: viewerId, text, ...via ? { via } : {} });
      race.chatLog.length = 0;
      return { race, results: [press('a', '!boost'), press('a', '!boost'), press('b', '!missile Zed'), press('b', '!v3'), press('c', '!nuke')] };
    };
    const typed = run(), pressed = run('extension');
    expect(pressed.results).toEqual(typed.results);
    expect(pressed.results.map((r) => r.ok)).toEqual([true, false, false, true, false]);
    for (const key of ['feed', 'cooldowns', 'hype', 'sounds'] as const) expect(pressed.race[key]).toEqual(typed.race[key]);
    expect(pressed.race.racers.map((r) => r.boostUntil)).toEqual(typed.race.racers.map((r) => r.boostUntil)); // same own tank
    expect(typed.race.chatLog).toHaveLength(5);
    expect(pressed.race.chatLog).toEqual([]);
  });

  it('emits sounds for a join and accepted effects', () => {
    const race = createRace(course(), 1);
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino', 'Kane');
    expect(race.sounds).toEqual(['ready']);
    ticks(race, 4 * TICK_HZ);
    race.sounds.length = 0;
    expect(say(race, 'viewer', '!boost Kane').ok).toBe(true);
    expect(say(race, 'a', '!v3').ok).toBe(true);
    expect(race.sounds).toEqual(['boost', 'cannon', 'v3Launch']);
  });
  it('fires V3 past the firer into the first tank, and misses one that dodges', () => {
    const race = racing();
    const firer = race.racers[0]!, near = race.racers[1]!, far = race.racers[2]!;
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    for (const r of race.racers) r.tank!.stunnedUntil = 1000;
    for (const [r, x, y] of [[firer, 10, 10], [near, 10, 7], [far, 10, 4]] as const) {
      r.tank!.x = (x + 0.5) * 256; r.tank!.y = (y + 0.5) * 256;
      r.tank!.cell = { x, y, deck: false };
    }
    firer.tank!.facing = 0;
    expect(say(race, 'a', '!v3 fwd').ok).toBe(true); // works while stunned
    ticks(race, 2 * TICK_HZ);
    expect(near.stunUntil).toBeGreaterThan(race.frame);
    expect(firer.stunUntil).toBe(0);
    expect(far.stunUntil).toBe(0);

    race.cooldowns.delete('a');
    near.tank!.x = 13.5 * 256; near.tank!.cell.x = 13;
    expect(say(race, 'a', '!v3 fwd').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(far.stunUntil).toBeGreaterThan(race.frame);
    expect(near.stunUntil).toBeLessThanOrEqual(race.frame);
  });

  it('defaults the leading racer to a backward V3, and detonates Tesla after two seconds in a three-cell radius', () => {
    const race = racing();
    const leader = race.racers[0]!, behind = race.racers[1]!, other = race.racers[2]!;
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    for (const r of race.racers) r.tank!.stunnedUntil = 1000;
    for (const [r, x, y] of [[leader, 10, 10], [behind, 10, 13], [other, 15, 13]] as const) {
      r.tank!.x = (x + 0.5) * 256; r.tank!.y = (y + 0.5) * 256;
      r.tank!.cell = { x, y, deck: false };
    }
    leader.progress = race.course.length;
    leader.tank!.facing = 0;
    expect(say(race, 'a', '!v3').ok).toBe(true);
    console.log(JSON.stringify(race.v3s), standings(race).map(s=>s.name+':'+s.finishTime+':'+s.progress));
    ticks(race, 2 * TICK_HZ);
    console.log(race.racers.map(r=>r.name+':'+r.stunUntil+':'+r.tank!.x/256+','+r.tank!.y/256));
    expect(behind.stunUntil).toBeGreaterThan(race.frame);

    ticks(race, 3 * TICK_HZ);
    behind.tank!.x = 10.5 * 256; behind.tank!.y = 13.5 * 256;
    behind.tank!.cell = { x: 10, y: 13, deck: false };
    behind.tank!.stunnedUntil = 1000;
    behind.shieldUntil = race.frame + 6 * TICK_HZ;
    other.tank!.x = 12.5 * 256; other.tank!.y = 13.5 * 256; other.tank!.cell = { x: 12, y: 13, deck: false };
    const out = race.racers[3]!;
    out.tank!.x = 17.5 * 256; out.tank!.y = 13.5 * 256; out.tank!.cell = { x: 17, y: 13, deck: false };
    expect(teslaOn(race, race.racers.find((r) => r.name === 'Kara')!).ok).toBe(true);
    ticks(race, 2 * TICK_HZ - 1);
    expect(other.stunUntil).toBeLessThanOrEqual(race.frame);
    tickRace(race);
    expect(behind.stunUntil).toBeLessThanOrEqual(race.frame); // shield
    expect(other.stunUntil).toBeGreaterThan(race.frame);
    expect(out.stunUntil).toBeLessThanOrEqual(race.frame);
  });

  it('keeps the Tesla tank beside its target through the charge, so a target driving on is still stunned', () => {
    const race = racing();
    for (const r of race.racers) r.botNext = Infinity;
    const kara = race.racers[1]!, from = { x: kara.tank!.x / 256, y: kara.tank!.y / 256 };
    expect(teslaOn(race, kara).ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(Math.hypot(kara.tank!.x / 256 - from.x, kara.tank!.y / 256 - from.y)).toBeGreaterThan(3);
    expect(kara.stunUntil).toBeGreaterThan(race.frame);
  });

  it('ignores a typed !tesla, with or without a name, but strikes from the extension under the global cooldown', () => {
    const race = racing();
    race.sounds.length = 0;
    const feed = [...race.feed];
    expect(say(race, 'v', '!tesla')).toEqual({ ok: false, reason: 'ignored' });
    expect(say(race, 'v', '!tesla Kara')).toEqual({ ok: false, reason: 'ignored' });
    expect([race.teslas, race.sounds, race.feed, race.cooldowns.size]).toEqual([[], [], feed, 0]);
    const press = () => chat(race, { viewerId: 'v', name: 'Vera', text: '!tesla', via: 'extension' });
    expect(press().reason).toMatch(/^tesla /);
    expect(race.teslas).toHaveLength(1);
    expect(press().reason).toBe('cooldown 30 s');
    race.enabled.delete('tesla');
    ticks(race, 30 * TICK_HZ);
    expect(press()).toEqual({ ok: false, reason: 'ignored' });
  });

  it('holds the Tesla strike to one 30 s global cooldown, for every viewer, redemptions and extension presses alike', () => {
    const race = racing();
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    const press = (viewerId: string) => chat(race, { viewerId, name: viewerId, text: '!tesla', via: 'extension' });
    const redeem = (viewerId: string, reference: string) => paid(race, { viewerId, name: viewerId, event: 'tesla', via: 'redemption', reference });
    expect(redeem('w', 'r1').reason).toMatch(/^tesla /);
    ticks(race, 12 * TICK_HZ);
    expect(press('x')).toEqual({ ok: false, reason: 'cooldown 18 s' });
    expect(redeem('v', 'r2')).toEqual({ ok: false, reason: 'cooldown 18 s' });
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'fulfilled' }, { reference: 'r2', outcome: 'refunded' }]);
    expect(paid(race, { viewerId: 'w', name: 'w', event: 'magnetron', via: 'redemption', reference: 'm1' })).toEqual({ ok: true, reason: 'queued' });
    ticks(race, 18 * TICK_HZ);
    expect(press('x').reason).toMatch(/^tesla /);
    expect(say(race, 'x', '!boost').ok).toBe(true); // the press starts no viewer cooldown
    expect(redeem('v', 'r3')).toEqual({ ok: false, reason: 'cooldown 30 s' });
  });

  it('strikes a random tank still racing on a Tesla redemption, fulfilled when it goes off', () => {
    const race = racing();
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    race.sounds.length = 0;
    const hype = race.hype.points;
    const result = paid(race, { viewerId: 'v', name: 'Vera', event: 'tesla', via: 'redemption', reference: 'r1' });
    expect(result.ok).toBe(true);
    const target = race.racers.find((r) => result.reason === `tesla ${r.name}`)!;
    expect(race.teslas.map((s) => s.target)).toEqual([target]);
    expect(race.sounds).toEqual(['teslaCharge']);
    expect([race.queue, race.hype.points - hype, race.cooldowns.has('v')]).toEqual([[], 2, false]);
    ticks(race, 2 * TICK_HZ - 1);
    expect(race.settlements).toEqual([]);
    tickRace(race);
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'fulfilled' }]);
    expect(target.stunUntil).toBeGreaterThan(race.frame);
    expect(race.feed).toContain(`Vera ▸ tesla ▸ ${target.name}`);
  });

  it('refunds a Tesla redemption switched off, outside a race, with no target or still charging at race end', () => {
    const race = racing();
    const redeem = (reference: string) => paid(race, { viewerId: 'v', name: 'Vera', event: 'tesla', via: 'redemption', reference });
    race.enabled.delete('tesla');
    expect(redeem('r1')).toEqual({ ok: false, reason: 'switched off' });
    race.enabled.add('tesla');
    for (const r of race.racers) r.immunityUntil = Infinity;
    expect(redeem('r2')).toEqual({ ok: false, reason: 'no target available' });
    for (const r of race.racers) r.immunityUntil = 0;
    expect(redeem('r3').ok).toBe(true);
    endRace(race);
    expect(redeem('r4')).toEqual({ ok: false, reason: 'not racing' });
    expect(race.settlements).toEqual(['r1', 'r2', 'r3', 'r4'].map((reference) => ({ reference, outcome: 'refunded' })));
    expect(paid(race, { viewerId: 'v', name: 'Vera', event: 'tesla', via: 'cheer', reference: '' })).toEqual({ ok: false, reason: 'ignored' });
  });

  it('counts the leading tank among unfinished tanks only for the V3 default', () => {
    const race = racing();
    const firer = race.racers[0]!, ahead = race.racers[1]!, behind = race.racers[2]!, done = race.racers[3]!;
    for (const r of race.racers) { r.botNext = Infinity; r.tank!.stunnedUntil = 1000; }
    for (const [r, x, y] of [[firer, 10, 10], [ahead, 10, 7], [behind, 10, 13]] as const) {
      r.tank!.x = (x + 0.5) * 256; r.tank!.y = (y + 0.5) * 256;
      r.tank!.cell = { x, y, deck: false };
    }
    firer.tank!.facing = 0;
    for (const r of race.racers) r.progress = 0;
    firer.progress = 50;
    done.progress = 99; done.finishedAt = race.frame; race.timer = race.finishFrames;
    expect(say(race, 'a', '!v3').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(behind.stunUntil).toBeGreaterThan(race.frame);
    expect(ahead.stunUntil).toBe(0);
  });

  it('runs bot shields and V3s on a repeatable seeded schedule', () => {
    const trace = (seed: number) => {
      const race = createRace(course(), seed);
      openJoinWindow(race, { joinSeconds: 1 }); say(race, 'a', '!rhino');
      ticks(race, 4 * TICK_HZ);
      const events: string[] = [];
      for (let i = 0; i < 30 * TICK_HZ; i++) {
        const shields = race.racers.filter((r) => r.bot && r.shieldUntil > race.frame).length;
        const rockets = race.v3s.length;
        tickRace(race);
        if (race.racers.filter((r) => r.bot && r.shieldUntil > race.frame).length > shields) events.push(`shield:${race.frame}`);
        if (race.v3s.length > rockets) events.push(`v3:${race.frame}`);
      }
      return events;
    };
    expect(trace(7)).toEqual(trace(7));
    expect(trace(7)).not.toEqual(trace(8));
    expect(trace(7).some((event) => event.startsWith('shield'))).toBe(true);
    expect(trace(7).some((event) => event.startsWith('v3'))).toBe(true);
  });

  it('ends the command list with the cheer price of each paid event switched on, only while racing', () => {
    const race = createRace(course(), 1);
    race.chaos.delete('kirov');
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino', 'Kane');
    ticks(race, 4 * TICK_HZ);
    expect(race.phase).toBe('racing');
    expect(commandList(race).slice(-4)).toEqual(['10 bits: Desolator', '50 bits: Chronosphere', 'Channel points: Magnetron', 'Channel points: Tesla']);
    expect(commandList(race).join()).not.toContain('!tesla');
    race.enabled.delete('tesla');
    expect(commandList(race).at(-1)).toBe('Channel points: Magnetron');
    race.enabled.add('tesla');
    race.chaos.add('kirov');
    expect(commandList(race).slice(-5)).toEqual(['10 bits: Desolator', '20 bits: Kirov', '50 bits: Chronosphere', 'Channel points: Magnetron', 'Channel points: Tesla']);
    race.paused = true;
    expect(commandList(race)).toEqual([]);
    race.paused = false;
    endRace(race);
    expect(commandList(race)).toEqual([]);
  });

  it('lists every chat command on the command board during the join window, grouped by who can use it, following race setup', () => {
    const race = createRace(course(), 1);
    expect(commandBoard(race)).toEqual([]);
    openJoinWindow(race, { joinSeconds: 1 });
    expect(commandBoard(race)).toEqual([
      { heading: 'Join the race', commands: ['!rhino'] },
      { heading: 'Racers', commands: ['!shield', '!v3 [back|fwd]'] },
      { heading: 'Viewers', commands: ['!boost [name]', '!missile [name]', '!nuke'] },
      { heading: 'Channel points', commands: ['Magnetron', 'Tesla'] },
    ]);
    race.enabled.delete('shield');
    race.enabled.delete('v3');
    race.enabled.delete('missile');
    race.enabled.add('bridge'); // a course with bridges in play
    race.chaos.delete('hype');
    race.chaos.delete('magnetron');
    expect(commandBoard(race)).toEqual([
      { heading: 'Join the race', commands: ['!rhino'] },
      { heading: 'Viewers', commands: ['!boost [name]', '!bridge B1'] },
      { heading: 'Channel points', commands: ['Tesla'] },
    ]);
    race.enabled.delete('tesla');
    expect(commandBoard(race).at(-1)!.heading).toBe('Viewers');
    race.paused = true;
    expect(commandBoard(race)).toEqual([]);
  });

  it('parses names, rejects ambiguous targets without spending cooldown, and shows phase commands', () => {
    const race = createRace(course(), 1);
    expect(commandList(race)).toEqual([]);
    openJoinWindow(race, { joinSeconds: 1 });
    expect(commandList(race)).toEqual(['!rhino']);
    say(race, 'a', '!rhino', 'Kane');
    say(race, 'b', '!rhino', 'Kara');
    say(race, 'c', '!rhino', 'Kandy');
    ticks(race, TICK_HZ);
    expect(commandList(race)).toEqual([]);
    ticks(race, 3 * TICK_HZ);
    expect(commandList(race)).toContain('!shield (racers)');
    expect(say(race, 'v', '?boost Kane').reason).toBe('ignored');
    expect(say(race, 'v', '?missile Kane').reason).toBe('ignored');
    expect(say(race, 'v', '!boost kan').reason).toBe('ambiguous name');
    expect(say(race, 'v', '!boost kar').ok).toBe(true);
    expect(say(race, 'v', '!boost ka')).toMatchObject({ ok: false }); // viewer cooldown after the accepted prefix
    expect(say(race, 'x', '!boost ka').reason).toBe('unknown name');
    expect(say(race, 'w', '  !BOOST @kane  ')).toMatchObject({ ok: true });
    expect(race.racers.find((r) => r.name === 'Kane')!.tank!.speedFactor).toBe(1.5);
  });

  it('boost expires while stunned; shield absorbs a launched missile', () => {
    const race = racing();
    expect(say(race, 'v', '!boost Kane').ok).toBe(true);
    expect(say(race, 'a', '!shield').ok).toBe(true);
    expect(say(race, 'w', '!missile Kane').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    const kane = race.racers.find((r) => r.name === 'Kane')!;
    expect(kane.shieldUntil).toBeGreaterThan(race.frame);
    expect(kane.stunUntil).toBe(0);
    ticks(race, 4 * TICK_HZ);
    expect(kane.tank!.speedFactor).toBe(1);
    expect(say(race, 'x', '!missile Kane').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(kane.stunUntil).toBeGreaterThan(race.frame);
    expect(say(race, 'y', '!missile Kane').ok).toBe(false); // protected by named hit
  });

  it('random hits can select a protected target, and stun immunity prevents another delay', () => {
    const race = racing();
    const kane = race.racers.find((r) => r.name === 'Kane')!;
    expect(say(race, 'v', '!missile Kane').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    const first = kane.stunUntil;
    expect(first).toBeGreaterThan(race.frame);
    expect(say(race, 'w', '!missile Kane').ok).toBe(false);
    ticks(race, 3 * TICK_HZ);
    expect(say(race, 'x', '!missile Kane').ok).toBe(false);
    expect(kane.stunUntil).toBe(first);
  });

  it('uses one viewer cooldown with the duration of the last successful interaction', () => {
    const race = racing();
    expect(say(race, 'a', '!shield').ok).toBe(true);
    expect(say(race, 'a', '!boost Kara').reason).toMatch(/cooldown 30/);
    ticks(race, 30 * TICK_HZ);
    expect(say(race, 'a', '!boost Kara').ok).toBe(true);
    expect(say(race, 'a', '!shield').reason).toMatch(/cooldown 20/);
    expect(say(race, 'outsider', '!shield').reason).toMatch(/racer/);
    expect(say(race, 'outsider', '!boost Kara').ok).toBe(true);
  });

  it('ignores unavailable commands and rate limits failure feed', () => {
    const race = racing();
    race.enabled.delete('missile');
    expect(commandList(race)).not.toContain('!missile [name]');
    expect(say(race, 'v', '!missile Kane').reason).toBe('ignored');
    expect(say(race, 'v', '!boost missing').ok).toBe(false);
    expect(say(race, 'v', '!boost missing').ok).toBe(false);
    expect(race.feed).toHaveLength(1);
  });

  it('names the viewer, the interaction and the tank in the feed when an interaction lands', () => {
    const race = racing();
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    expect(say(race, 'v', '!boost Kane', 'Vera').ok).toBe(true);
    expect(say(race, 'b', '!shield', 'Kara').ok).toBe(true);
    expect(race.feed).toEqual(['Vera ▸ boost ▸ Kane', 'Kara ▸ shield ▸ Kara']);
    // Bot2 alone in open ground, so the missile flies on past it into nobody.
    const bot2 = race.racers.find((r) => r.name === 'Bot2')!;
    bot2.tank!.x = 20.5 * 256; bot2.tank!.y = 14.5 * 256; bot2.tank!.cell = { x: 20, y: 14, deck: false };
    expect(say(race, 'x', '!missile Bot2', 'Xan').ok).toBe(true);
    expect(race.feed).toHaveLength(2); // a missile lands on impact
    ticks(race, Math.round(1.5 * TICK_HZ));
    expect(race.feed.at(-1)).toBe('Xan ▸ missile ▸ Bot2');
    expect(say(race, 'z', '!boost missing', 'Zed').ok).toBe(false);
    expect(race.feed).toEqual(['Vera ▸ boost ▸ Kane', 'Kara ▸ shield ▸ Kara', 'Xan ▸ missile ▸ Bot2', 'Zed: unknown name']);
    expect(say(race, 'y', '!missile Kara', 'Yan').ok).toBe(true);
    ticks(race, Math.round(1.5 * TICK_HZ));
    // Kara's shield spares Kara, and the missile flies on.
    expect(race.feed.join()).not.toContain('missile ▸ Kara');
    expect(race.racers.find((r) => r.name === 'Kara')!.stunUntil).toBe(0);
    expect(race.missiles).toHaveLength(1);
  });

  it('names every tank a Tesla strike stuns', () => {
    const race = racing();
    for (const r of race.racers) { r.botNext = Infinity; r.tank!.stunnedUntil = 1000; }
    const [kane, kara, near, far] = race.racers as [Racer, Racer, Racer, Racer];
    for (const [r, x, y] of [[kane, 10, 14], [kara, 12, 14], [near, 10, 16], [far, 20, 16]] as const) {
      r.tank!.x = (x + 0.5) * 256; r.tank!.y = (y + 0.5) * 256;
      r.tank!.cell = { x, y, deck: false };
    }
    expect(teslaOn(race, kane, 'Yan').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(race.feed).toEqual(expect.arrayContaining(['Yan ▸ tesla ▸ Kane', 'Yan ▸ tesla ▸ Kara', `Yan ▸ tesla ▸ ${near.name}`]));
    expect(race.feed.join()).not.toContain(far.name);
  });

  it('a missile stuns every tank in its way to the target and beyond, then flies off; a shield spares only its tank', () => {
    const race = racing();
    for (const r of race.racers) { r.botNext = Infinity; r.tank!.stunnedUntil = 1000; }
    const [kane, before, after, aside, shielded] = race.racers as [Racer, Racer, Racer, Racer, Racer];
    // Kane faces down-right (+x +y): the missile comes from 6 cells behind it and flies on the same way.
    for (const [r, x, y] of [[kane, 12, 14], [before, 9, 11], [after, 15, 17], [aside, 12, 10], [shielded, 2, 18]] as const) {
      r.tank!.x = (x + 0.5) * 256; r.tank!.y = (y + 0.5) * 256;
      r.tank!.cell = { x, y, deck: false };
      r.tank!.facing = 24576;
    }
    expect(say(race, 'y', '!missile Kane', 'Yan').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(race.feed).toEqual(expect.arrayContaining([`Yan ▸ missile ▸ ${before.name}`, 'Yan ▸ missile ▸ Kane']));
    ticks(race, TICK_HZ);
    expect(race.feed).toContain(`Yan ▸ missile ▸ ${after.name}`);
    expect(race.feed.join()).not.toContain(aside.name);
    expect(kane.protectedUntil).toBeGreaterThan(race.frame);
    expect(before.protectedUntil).toBe(0); // only the named target is protected
    ticks(race, 5 * TICK_HZ);
    expect(race.missiles).toEqual([]);

    // A shielded tank in the way is spared, and the missile flies on to the tank behind it.
    ticks(race, 10 * TICK_HZ);
    for (const [r, x, y] of [[shielded, 13, 10], [aside, 16, 13]] as const) {
      r.tank!.x = (x + 0.5) * 256; r.tank!.y = (y + 0.5) * 256;
      r.tank!.cell = { x, y, deck: false };
    }
    shielded.shieldUntil = race.frame + 6 * TICK_HZ;
    expect(say(race, 'z', `!missile ${aside.name}`, 'Zed').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(shielded.stunUntil).toBe(0);
    expect(aside.stunUntil).toBeGreaterThan(race.frame);
  });

  it('names the tank a V3 strikes, and a bot shielding itself', () => {
    const race = racing();
    const firer = race.racers[0]!, near = race.racers[1]!, bot = race.racers[2]!;
    for (const r of race.racers) { r.botNext = Infinity; r.tank!.stunnedUntil = 1000; }
    for (const [r, x, y] of [[firer, 10, 14], [near, 10, 16]] as const) {
      r.tank!.x = (x + 0.5) * 256; r.tank!.y = (y + 0.5) * 256;
      r.tank!.cell = { x, y, deck: false };
    }
    firer.tank!.facing = 0;
    expect(say(race, 'a', '!v3 back', 'Kane').ok).toBe(true);
    expect(race.feed).toEqual([]);
    ticks(race, TICK_HZ);
    expect(race.feed).toEqual(['Kane ▸ v3 ▸ Kara']);
    bot.botV3Next = false; bot.botNext = race.frame + 1;
    tickRace(race);
    expect(race.feed.at(-1)).toBe(`${bot.name} ▸ shield ▸ ${bot.name}`);
  });

  it('holds a stunned tank mid-step and excludes it from another random stun until immunity ends', () => {
    const race = racing();
    expect(say(race, 'v', '!missile').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    const hit = race.racers.find((r) => r.stunUntil > race.frame)!;
    expect(hit).toBeDefined();
    const x = hit.tank!.x, y = hit.tank!.y;
    ticks(race, 2 * TICK_HZ);
    expect([hit.tank!.x, hit.tank!.y]).toEqual([x, y]);
    expect(say(race, 'w', `!missile ${hit.name}`).reason).toBe('target unable');
    expect(say(race, 'w', '!missile').ok).toBe(true);
    ticks(race, 2 * TICK_HZ);
    expect(hit.stunUntil).toBeLessThanOrEqual(race.frame);
  });
});

describe('joining', () => {
  it('takes !rhino only during the join window, once per viewer, and ignores every other line', () => {
    const race = createRace(course(), 1);
    expect(say(race, 'a', '!rhino')).toEqual({ ok: false, reason: 'ignored' }); // no join window yet
    openJoinWindow(race, { joinSeconds: 2 });
    expect(say(race, 'a', '  !RHINO ')).toMatchObject({ ok: true });
    expect(say(race, 'a', '!rhino', 'other name')).toEqual({ ok: false, reason: 'ignored' });
    for (const text of ['rhino', '!rhinoo', '!rhino now', 'hello', '!boost']) expect(say(race, 'b', text)).toEqual({ ok: false, reason: 'ignored' });
    ticks(race, 2 * TICK_HZ);
    expect(race.phase).toBe('countdown');
    expect(say(race, 'b', '!rhino')).toEqual({ ok: false, reason: 'ignored' });
    expect(standings(race).map((s) => s.name)).toContain('a');
  });

  it('fills the field with bots up to 8 and starts no race without viewers', () => {
    const race = createRace(course(), 1);
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'twitch:1', '!rhino', 'p0mz0r');
    say(race, 'twitch:2', '!rhino', 'Kane');
    ticks(race, TICK_HZ);
    expect(standings(race).map((s) => [s.name, s.bot]).sort()).toEqual([
      ['Bot1', true], ['Bot2', true], ['Bot3', true], ['Bot4', true], ['Bot5', true], ['Bot6', true], ['Kane', false], ['p0mz0r', false],
    ]);

    const empty = createRace(course(), 1);
    openJoinWindow(empty, { joinSeconds: 1 });
    ticks(empty, TICK_HZ);
    expect(empty.phase).toBe('idle');
    expect(standings(empty)).toEqual([]);
  });

  it('starts early on the operator\'s word: the same 3-2-1 as the timer, idle with nobody joined, not while paused or outside join', () => {
    const race = createRace(course(), 1);
    startNow(race);
    expect(race.phase).toBe('idle');
    openJoinWindow(race);
    say(race, 'twitch:1', '!rhino', 'Kane');
    race.paused = true;
    startNow(race);
    expect(race.phase).toBe('join');
    race.paused = false;
    startNow(race);
    expect(race.phase).toBe('countdown');
    expect(secondsLeft(race)).toBe(3);
    expect(standings(race)).toHaveLength(8);
    startNow(race);
    expect(secondsLeft(race)).toBe(3);

    const empty = createRace(course(), 1);
    openJoinWindow(empty);
    startNow(empty);
    expect(empty.phase).toBe('idle');
  });

  it('closes the join window when 10 have joined and suffixes colliding names with #2', () => {
    const race = createRace(course(), 1);
    openJoinWindow(race);
    expect(say(race, 'twitch:1', '!rhino', 'Bot1')).toEqual({ ok: true, reason: 'joined as Bot1#2' });
    expect(say(race, 'twitch:2', '!rhino', 'Kane')).toEqual({ ok: true, reason: 'joined as Kane' });
    expect(say(race, 'youtube:9', '!rhino', 'kane')).toEqual({ ok: true, reason: 'joined as kane#2' });
    expect(say(race, 'twitch:3', '!rhino', 'bot23')).toEqual({ ok: true, reason: 'joined as bot23' });
    for (let i = 4; i <= 9; i++) say(race, `v${i}`, '!rhino');
    expect(race.phase).toBe('countdown');
    expect(standings(race)).toHaveLength(10);
    expect(say(race, 'late', '!rhino')).toEqual({ ok: false, reason: 'ignored' });
  });

  it('gives each tank its own house colour in join order, bots after the viewers, the same on a replay', () => {
    const colours = (seed: number, viewers: string[]) => {
      const race = createRace(course(), seed);
      openJoinWindow(race, { joinSeconds: 1 });
      for (const v of viewers) say(race, v, '!rhino', v);
      ticks(race, TICK_HZ);
      return Object.fromEntries(standings(race).map((s) => [s.name, s.colour]));
    };
    expect(colours(1, ['Kane', 'p0mz0r'])).toEqual({ Kane: 0, p0mz0r: 1, Bot1: 2, Bot2: 3, Bot3: 4, Bot4: 5, Bot5: 6, Bot6: 7 });
    const full = colours(7, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
    expect(full).toEqual({ a: 0, b: 1, c: 2, d: 3, e: 4, f: 5, g: 6, h: 7, i: 8, j: 9 });
    expect(colours(7, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'])).toEqual(full);

    // The editor's bot-only run colours its bots the same way.
    const sim = createRace(course(), 1);
    simulateRace(sim, course(), 10);
    expect(sim.racers.map((r) => r.colour)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

/** Opens a race, joins `viewers`, and ticks to the results (or `maxTicks`), recording each tank's centre every frame. */
function runRace(file: CourseFile, seed: number, viewers: string[], opts: { finishSeconds?: number; maxTicks?: number } = {}) {
  const race = createRace(course(file), seed);
  race.enabled.delete('v3'); race.enabled.delete('shield'); // isolate course traversal from audience effects
  openJoinWindow(race, { joinSeconds: 1, finishSeconds: opts.finishSeconds ?? 60 });
  for (const v of viewers) say(race, v, '!rhino');
  const trace = new Map<string, { x: number; y: number; progress: number }[]>();
  for (let i = 0; i < (opts.maxTicks ?? 20_000) && race.phase !== 'results'; i++) {
    tickRace(race);
    for (const r of race.racers) if (r.tank && r.finishedAt === undefined) {
      const t = trace.get(r.name) ?? [];
      t.push({ x: r.tank.x / 256, y: r.tank.y / 256, progress: r.progress });
      trace.set(r.name, t);
    }
  }
  return { race, trace };
}

describe('racing', () => {
  it('drives every tank through the unrolled laps into the finish area and lists placings', () => {
    const { race, trace } = runRace(loopCourse(3), 1, ['p0mz0r', 'Kane']);
    expect(race.phase).toBe('results');
    expect(race.results).toHaveLength(8);
    expect(race.results.map((s) => s.finishTime === undefined)).toEqual([false, false, false, false, false, false, false, true]); // the last one still racing places last
    const times = race.results.slice(0, -1).map((s) => s.finishTime!);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    for (const [name, points] of trace) {
      if (name === race.results.at(-1)!.name) continue;
      // The far corner (24,16) is reached once per lap: three separate visits within 2.25 cells.
      let visits = 0, inside = false;
      for (const p of points) {
        const now = Math.hypot(p.x - 24.5, p.y - 16.5) <= 2.25;
        if (now && !inside) visits++;
        inside = now;
      }
      expect(visits, name).toBe(3);
      const last = points[points.length - 1]!;
      expect(Math.hypot(last.x - 3.5, last.y - 7.5), name).toBeLessThan(2.5); // into the finish area
    }
  });
});

describe('ending', () => {
  it('cancels before halfway, but ends with results at halfway', () => {
    const race = racing();
    endRace(race);
    expect(race.phase).toBe('cancelled');
    expect(race.results).toEqual([]);

    const next = racing();
    next.racers[0]!.finishedAt = next.frame;
    for (const r of next.racers.slice(1)) r.progress = next.course.length * 3 / 7;
    endRace(next);
    expect(next.phase).toBe('results');
    expect(next.results).toHaveLength(8);

    const joining = createRace(course(), 1);
    openJoinWindow(joining);
    endRace(joining);
    expect(joining.phase).toBe('cancelled');

    const countdown = createRace(course(), 1);
    openJoinWindow(countdown, { joinSeconds: 1 });
    say(countdown, 'a', '!rhino');
    ticks(countdown, TICK_HZ);
    endRace(countdown);
    expect(countdown.phase).toBe('cancelled');
  });

  it('stops a trial race past halfway straight back to idle, with nothing left on the battlefield', () => {
    const race = createRace(course(), 1);
    simulateRace(race, race.course, 10);
    ticks(race, 3 * TICK_HZ + 1);
    for (const r of race.racers) r.progress = race.course.length * 0.8;
    race.radiation.push({ x: 0, y: 0, until: race.frame + 1000 } as Race['radiation'][number]);
    race.feed.push('x');
    stopRace(race);
    expect(race.phase).toBe('idle');
    expect(race.results).toEqual([]);
    expect([race.racers, race.field.tanks, race.radiation, race.missiles, race.drones, race.feed, race.queue]).toEqual([[], [], [], [], [], [], []]);
    simulateRace(race, race.course, 10);
    expect([race.phase, race.racers.length]).toEqual(['countdown', 10]);
  });

  it('pause freezes chat, cooldowns, protections and the finish timer', () => {
    const race = racing();
    expect(say(race, 'a', '!shield').ok).toBe(true);
    race.racers[0]!.finishedAt = race.frame;
    race.timer = 2 * TICK_HZ;
    race.paused = true;
    const before = [race.frame, race.timer, race.field.frame, race.racers[0]!.shieldUntil];
    ticks(race, 3 * TICK_HZ);
    expect([race.frame, race.timer, race.field.frame, race.racers[0]!.shieldUntil]).toEqual(before);
    expect(say(race, 'b', '!boost').reason).toBe('ignored');
    expect(commandList(race)).toEqual([]);
    race.paused = false;
    tickRace(race);
    expect(race.timer).toBe(2 * TICK_HZ - 1);
  });

  it('ends the race when the finish timer runs out and places unfinished tanks by course progress', () => {
    const race = createRace(course(loopCourse(3)), 2);
    openJoinWindow(race, { joinSeconds: 1, finishSeconds: 5 });
    say(race, 'a', '!rhino');
    let firstFinish = -1;
    for (let i = 0; i < 20_000 && race.phase !== 'results'; i++) {
      tickRace(race);
      if (firstFinish < 0 && standings(race)[0]!.finishTime !== undefined) firstFinish = race.frame;
    }
    expect(race.phase).toBe('results');
    expect(race.frame - firstFinish).toBe(5 * TICK_HZ);
    const finished = race.results.filter((s) => s.finishTime !== undefined), dnf = race.results.filter((s) => s.finishTime === undefined);
    expect(finished.length).toBeGreaterThan(0);
    expect(dnf.length).toBeGreaterThan(0);
    expect(race.results.slice(0, finished.length)).toEqual(finished); // finishers first
    const progress = dnf.map((s) => s.progress);
    expect(progress).toEqual([...progress].sort((a, b) => b - a));
    expect(progress.every((p) => p > 0.5 && p < 1)).toBe(true);
  });

  it('ends the race when the second-to-last tank finishes, placing the last one still racing last', () => {
    const race = createRace(course(loopCourse(1)), 2);
    openJoinWindow(race, { joinSeconds: 1, finishSeconds: 600 });
    say(race, 'a', '!rhino');
    for (let i = 0; i < 20_000 && race.phase !== 'results'; i++) tickRace(race);
    const last = race.racers.filter((r) => r.finishedAt === undefined);
    expect(last).toHaveLength(1);
    expect(race.frame).toBe(Math.max(...race.racers.map((r) => r.finishedAt ?? 0)));
    expect(race.results.at(-1)).toMatchObject({ name: last[0]!.name, finishTime: undefined });
  });

  it('gives each race its own seed, and replays the second race of a session from that seed', () => {
    const run = (race: Race) => {
      openJoinWindow(race, { joinSeconds: 1, finishSeconds: 5 });
      say(race, 'a', '!rhino'); say(race, 'b', '!rhino');
      for (let i = 0; i < 20_000 && race.phase !== 'results'; i++) {
        tickRace(race);
        if (race.frame === 10 * TICK_HZ) say(race, 'a', '!missile b');
      }
      return race.results;
    };
    const session = createRace(course(loopCourse(1)), 1);
    run(session);
    const second = run(session);
    expect(session.seed).not.toBe(1);
    expect(run(createRace(course(loopCourse(1)), session.seed))).toEqual(second);
  });
});

describe('course progress', () => {
  it("doesn't jump between passes on a self-crossing course", () => {
    const open = grid(Array.from({ length: 30 }, () => '.'.repeat(30)));
    // Corner to corner through the middle, up the side, back through the middle the other way, finish.
    const eight: CourseFile = { ...loopCourse(), startGrid: START, waypoints: [[25, 25], [25, 4], [4, 25], [4, 10]], laps: [], finish: [3, 7] };
    const race = createRace(loadCourse(eight, MAP, open), 3);
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino');
    const last = new Map<string, number>();
    let biggest = 0, ticksRun = 0;
    for (; ticksRun < 20_000 && race.phase !== 'results'; ticksRun++) {
      tickRace(race);
      for (const r of race.racers) {
        if (r.tank) biggest = Math.max(biggest, Math.abs(r.progress - (last.get(r.name) ?? r.progress)));
        if (r.tank) last.set(r.name, r.progress);
      }
    }
    expect(race.phase).toBe('results');
    // A Rhino covers ~0.1 cell a frame; cutting a corner inside the 2.25-cell reach gains up to ~6 at once.
    // Snapping to the other pass through the middle would jump ~40.
    expect(biggest).toBeLessThan(10);
    // ...and it keeps up: every tank was near the end of the line before it finished.
    expect(Math.min(...last.values())).toBeGreaterThan(race.course.length - 4);
  });

  it('replays the same race from the same seed', () => {
    const run = (seed: number) => {
      const { race, trace } = runRace(loopCourse(2), seed, ['p0mz0r', 'Kane', 'Yuri']);
      return JSON.stringify([race.results, [...trace]]);
    };
    expect(run(7)).toBe(run(7));
    expect(run(7)).not.toBe(run(8));
  });
});

describe('paid events', () => {
  const redeem = (race: Race, viewerId: string, name: string, reference: string) =>
    paid(race, { viewerId, name, event: 'chronosphere', via: 'redemption', reference });
  const calm = (seed = 1) => {
    const race = racing(seed);
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    ticks(race, 5 * TICK_HZ); // the field spreads out
    race.sounds.length = 0;
    return race;
  };

  it('plays a Chronosphere redemption in its turn and settles it fulfilled when it lands', () => {
    const race = calm();
    const before = standings(race).map((s) => s.name);
    expect(redeem(race, 'v', 'Vera', 'r1')).toEqual({ ok: true, reason: 'queued' });
    tickRace(race);
    expect(race.sounds).toContain('chronoSelect');
    ticks(race, 3 * TICK_HZ - 1);
    expect(race.settlements).toEqual([]);
    const at = new Map(race.racers.map((r) => [r.name, { x: r.tank!.x, y: r.tank!.y }]));
    tickRace(race);
    expect(race.sounds).toContain('chrono');
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'fulfilled' }]);
    const line = race.feed.at(-1)!;
    const [, a, b] = line.match(/^Vera ▸ CHRONOSPHERE ▸ (\S+) ⇄ (\S+)$/)!;
    const half = before.length / 2;
    expect([before.indexOf(a!) < half, before.indexOf(b!) < half].sort()).toEqual([false, true]);
    const ra = race.racers.find((r) => r.name === a)!;
    expect(Math.hypot(ra.tank!.x - at.get(b!)!.x, ra.tank!.y - at.get(b!)!.y) / 256).toBeLessThan(3);
  });

  it('refunds a redemption for a switched-off event straight away', () => {
    const race = calm();
    race.chaos.delete('kirov');
    expect(paid(race, { viewerId: 'v', name: 'Vera', event: 'kirov', via: 'redemption', reference: 'r1' })).toEqual({ ok: false, reason: 'switched off' });
    expect([race.queue, race.settlements, race.hype.points]).toEqual([[], [{ reference: 'r1', outcome: 'refunded' }], 0]);
    expect(redeem(race, 'w', 'Wes', 'r2')).toEqual({ ok: true, reason: 'queued' });
  });

  it('plays one big event at a time in arrival order, 10 s apart', () => {
    const race = calm();
    redeem(race, 'v', 'Vera', 'r1');
    redeem(race, 'w', 'Wes', 'r2');
    const turns: number[] = [];
    for (let i = 0; i < 20 * TICK_HZ; i++) {
      tickRace(race);
      if (race.sounds.splice(0).includes('chronoSelect')) turns.push(race.frame);
    }
    expect(turns).toHaveLength(2);
    expect(turns[1]! - turns[0]!).toBe(13 * TICK_HZ); // 3 s build-up, then the 10 s gap
    expect(race.feed.filter((l) => l.includes('CHRONOSPHERE')).map((l) => l.split(' ')[0])).toEqual(['Vera', 'Wes']);
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'fulfilled' }, { reference: 'r2', outcome: 'fulfilled' }]);
  });

  it('keeps the 10 s gap after a swap that fizzles on landing', () => {
    const race = calm();
    redeem(race, 'v', 'Vera', 'r1');
    redeem(race, 'w', 'Wes', 'r2');
    tickRace(race); // r1's turn comes
    const turn = race.frame;
    for (const r of race.racers) r.shieldUntil = race.frame + 4 * TICK_HZ; // up at landing, gone soon after
    let next: number | undefined;
    for (let i = 0; i < 20 * TICK_HZ && next === undefined; i++) {
      race.sounds.length = 0;
      tickRace(race);
      if (race.sounds.includes('chronoSelect')) next = race.frame;
    }
    expect(race.settlements[0]).toEqual({ reference: 'r1', outcome: 'refunded' });
    expect(next! - turn).toBe(13 * TICK_HZ);
  });

  it('splits only the tanks still racing into front and back half', () => {
    const race = calm();
    const order = standings(race).map((s) => s.name);
    for (const r of race.racers) if (order.indexOf(r.name) < 4) r.finishedAt = race.frame;
    race.timer = race.finishFrames; // as a real first finish starts the finish timer
    redeem(race, 'v', 'Vera', 'r1');
    ticks(race, 3 * TICK_HZ + 1);
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'fulfilled' }]);
    const [, a, b] = race.feed.at(-1)!.match(/^Vera ▸ CHRONOSPHERE ▸ (\S+) ⇄ (\S+)$/)!;
    expect([4, 5]).toContain(order.indexOf(a!));
    expect([6, 7]).toContain(order.indexOf(b!));
  });

  it('replaces a pick that finishes before landing with another from its half', () => {
    const race = calm();
    redeem(race, 'v', 'Vera', 'r1');
    tickRace(race);
    const order = standings(race).map((s) => s.name);
    const [front, back] = race.queue[0]!.picks;
    front!.finishedAt = race.frame;
    race.timer = race.finishFrames; // as a real first finish starts the finish timer
    tickRace(race);
    expect(race.queue[0]!.picks[0]).not.toBe(front); // at once, so the target ring follows
    ticks(race, 3 * TICK_HZ - 1);
    const [, a, b] = race.feed.at(-1)!.match(/^Vera ▸ CHRONOSPHERE ▸ (\S+) ⇄ (\S+)$/)!;
    expect(b).toBe(back!.name);
    expect(a).not.toBe(front!.name);
    expect(order.indexOf(a!)).toBeLessThan(order.length / 2);
  });

  it('refunds a redemption that fizzles, is still queued at race end, or comes outside a race', () => {
    const race = calm();
    for (const r of race.racers) r.shieldUntil = Infinity;
    redeem(race, 'v', 'Vera', 'r1');
    tickRace(race);
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'refunded' }]);
    expect(race.feed.at(-1)).toBe('Vera ▸ CHRONOSPHERE · refunded');
    expect(say(race, 'w', '!boost nobody', 'Wes').ok).toBe(false);
    redeem(race, 'w', 'Wes', 'r2');
    tickRace(race);
    expect(race.settlements.at(-1)).toEqual({ reference: 'r2', outcome: 'refunded' });
    expect(race.feed.at(-1)).toBe('Wes: unknown name'); // the refund tag waits out the viewer's throttle

    for (const r of race.racers) r.shieldUntil = 0;
    race.settlements.length = 0;
    redeem(race, 'v', 'Vera', 'r3');
    redeem(race, 'w', 'Wes', 'r4');
    tickRace(race); // r3's turn comes
    endRace(race);
    expect(race.settlements).toEqual([{ reference: 'r3', outcome: 'refunded' }, { reference: 'r4', outcome: 'refunded' }]);
    expect(redeem(race, 'v', 'Vera', 'r5')).toEqual({ ok: false, reason: 'not racing' });
    openJoinWindow(race);
    expect(redeem(race, 'v', 'Vera', 'r6').ok).toBe(false);
    expect(race.settlements.slice(2)).toEqual([{ reference: 'r5', outcome: 'refunded' }, { reference: 'r6', outcome: 'refunded' }]);
  });

  it.each([1, 2, 3])('lets every tank but the last still finish after Chronospheres (seed %i)', (seed) => {
    const race = calm(seed);
    race.finishFrames = Infinity;
    for (let n = 0; n < 3; n++) redeem(race, `v${n}`, `V${n}`, `r${n}`);
    for (let i = 0; i < 400 * TICK_HZ && race.phase === 'racing'; i++) tickRace(race);
    expect(race.settlements.map((s) => s.outcome)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(race.phase).toBe('results');
    expect(race.racers.filter((r) => r.finishedAt === undefined).length).toBeLessThanOrEqual(1); // the last one places last
  });
});

describe('Kirov airship', () => {
  const redeem = (race: Race, viewerId = 'v', name = 'Vera') => paid(race, { viewerId, name, event: 'kirov', via: 'redemption', reference: viewerId });
  const calm = (seed = 1) => {
    const race = racing(seed);
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    ticks(race, 5 * TICK_HZ); // the field spreads out
    race.sounds.length = 0;
    return race;
  };
  const leader = (race: Race) => race.racers.find((r) => r.name === standings(race)[0]!.name)!;

  const at = (r: Racer) => ({ x: r.tank!.x / 256, y: r.tank!.y / 256 });
  const off = (r: Racer, p: { x: number; y: number }) => Math.hypot(at(r).x - p.x, at(r).y - p.y);
  /** Ticks until the Kirov's first bomb drops; that frame. */
  const untilBombing = (race: Race) => {
    for (let i = 0; i < 60 * TICK_HZ && !race.sounds.includes('kirovAttack'); i++) { race.sounds.length = 0; tickRace(race); }
    return race.frame;
  };

  it('hovers 5–10 cells ahead of the leading tank, and drops its first bomb, fulfilled, once a tank is within 2.5 cells', () => {
    const race = calm();
    redeem(race);
    const lead = leader(race), from = lead.progress;
    tickRace(race);
    expect(race.sounds).toContain('kirovCreated');
    const turn = race.queue[0]!, spot = { ...turn.ship! };
    const ahead = courseProgress(race.course, spot.x, spot.y, lead.next) - from;
    expect(ahead).toBeGreaterThanOrEqual(5 - 0.01);
    expect(ahead).toBeLessThanOrEqual(10 + 0.01);
    let first: number | undefined;
    for (let i = 0; i < 30 * TICK_HZ && first === undefined; i++) {
      const inRange = race.racers.some((r) => off(r, spot) <= 2.5), leading = leader(race);
      race.sounds.length = 0;
      tickRace(race);
      if (!inRange) expect(turn.picks, 'the target is the leading tank while it waits').toEqual([leading]);
      if (race.sounds.includes('kirovAttack')) first = race.frame;
      expect(race.sounds.includes('kirovAttack')).toBe(inRange);
      expect(race.settlements).toEqual(inRange ? [{ reference: 'v', outcome: 'fulfilled' }] : []);
    }
    expect(first).toBeDefined();
    expect(off(turn.picks[0]!, spot)).toBeLessThan(4); // the tank that came in range is the one the camera holds on
  });

  /** Plays a Kirov from its turn to its landing, checking every bomb: each tank within 1.5 cells is knocked back and stunned, no other. */
  const bombingRun = (race: Race) => {
    tickRace(race);
    const spot = { ...race.queue[0]!.ship! }, from = untilBombing(race), drops = [from];
    const caught: Racer[] = [], knocks: number[] = [];
    while (race.queue.length) {
      const inBlast = race.racers.filter((r) => r.finishedAt === undefined && off(r, spot) <= 1.5);
      const nearest = race.racers.filter((r) => r.finishedAt === undefined).sort((a, b) => off(a, spot) - off(b, spot))[0];
      const before = new Map(race.racers.map((r) => [r, { progress: r.progress, stunUntil: r.stunUntil, immune: r.immunityUntil > race.frame + 1 }]));
      race.sounds.length = 0;
      tickRace(race);
      if (race.sounds.includes('kirovAttack')) drops.push(race.frame);
      if (race.queue.length) expect(race.queue[0]!.picks, 'the director follows the tank nearest the spot').toEqual([nearest]);
      const impact = (race.frame - from - TICK_HZ / 2) % TICK_HZ === 0 && race.frame >= from + TICK_HZ / 2;
      for (const r of race.racers) {
        const was = before.get(r)!;
        if (!impact || !inBlast.includes(r)) {
          if (was.stunUntil <= race.frame) expect(r.stunUntil, `${r.name} untouched`).toBe(was.stunUntil);
          continue;
        }
        if (!caught.includes(r)) caught.push(r);
        // Always knocked back, never left in place or sent forward.
        expect(was.progress - r.progress, `${r.name} knocked back`).toBeGreaterThan(0.5);
        knocks.push(was.progress - r.progress);
        if (!was.immune) expect(r.stunUntil, `${r.name} stunned`).toBe(race.frame + 3 * TICK_HZ);
      }
    }
    return { spot, from, drops, caught, knocks };
  };

  it.each([1, 2, 3])('drops 7 bombs 1 s apart on its spot, each stunning and knocking back every tank within 1.5 cells, with one feed line at the end (seed %i)', (seed) => {
    const race = calm(seed);
    redeem(race);
    const { spot, from, drops, caught, knocks } = bombingRun(race);
    expect(Math.max(...knocks)).toBeLessThan(4 + 2); // on open ground, about 4 cells
    expect(drops.slice(1)).toEqual([1, 2, 3, 4, 5, 6].map((s) => from + s * TICK_HZ));
    expect(race.landed?.ship?.x).toBe(spot.x);
    expect(race.frame).toBe(from + 6.5 * TICK_HZ); // lands with its last bomb, 0.5 s after it drops
    expect(caught.length).toBeGreaterThan(0);
    expect(race.feed.filter((l) => l.includes('KIROV'))).toEqual([`Vera ▸ KIROV ▸ ${caught[0]!.name}${caught.length > 1 ? ` +${caught.length - 1}` : ''}`]);
    expect(new Set(race.racers.map((r) => `${r.tank!.cell.x},${r.tank!.cell.y}`)).size).toBe(race.racers.length); // each on its own cell
  });

  it.each([1, 2, 3])('always knocks a tank back, even in a one-cell corridor packed with tanks (seed %i)', (seed) => {
    // 40×9: an open start area, then a corridor one cell wide to the finish.
    const corridor = grid(Array.from({ length: 9 }, (_, y) => Array.from({ length: 40 }, (_, x) => (x < 8 || y === 4 ? '.' : '#')).join('')));
    const file: CourseFile = { ...loopCourse(1), startGrid: [[1, 1], [3, 1], [5, 1], [1, 4], [3, 4], [5, 4], [1, 7], [3, 7], [5, 7], [6, 4]], waypoints: [[20, 4]], laps: [], finish: [37, 4] };
    const race = createRace(loadCourse(file, MAP, corridor), seed);
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino', 'Kane');
    ticks(race, 4 * TICK_HZ);
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    ticks(race, 4 * TICK_HZ); // the leaders are in the corridor, the rest queue behind
    redeem(race);
    expect(bombingRun(race).caught.length).toBeGreaterThan(0);
  });

  it.each([['the arena', 1], ['the arena', 2], ['a one-cell corridor', 1], ['a one-cell corridor', 2]] as const)('throws each tank it knocks back along drivable cells, unbroken from its cell to the one it lands on, in %s (seed %i)', (where, seed) => {
    const corridor = grid(Array.from({ length: 9 }, (_, y) => Array.from({ length: 40 }, (_, x) => (x < 8 || y === 4 ? '.' : '#')).join('')));
    let race: Race, field: CellGrid;
    if (where === 'the arena') [race, field] = [calm(seed), ARENA];
    else {
      const file: CourseFile = { ...loopCourse(1), startGrid: [[1, 1], [3, 1], [5, 1], [1, 4], [3, 4], [5, 4], [1, 7], [3, 7], [5, 7], [6, 4]], waypoints: [[20, 4]], laps: [], finish: [37, 4] };
      [race, field] = [createRace(loadCourse(file, MAP, corridor), seed), corridor];
      openJoinWindow(race, { joinSeconds: 1 });
      say(race, 'a', '!rhino', 'Kane');
      ticks(race, 4 * TICK_HZ);
      for (const r of race.racers) if (r.bot) r.botNext = Infinity;
      ticks(race, 4 * TICK_HZ);
    }
    redeem(race);
    let thrown = 0;
    while (race.queue.length) {
      const before = new Map(race.racers.map((r) => [r, { cell: { ...r.tank!.cell }, knock: r.knock }]));
      tickRace(race);
      for (const r of race.racers) {
        const was = before.get(r)!;
        if (r.knock === was.knock) continue;
        thrown++;
        const { path, at } = r.knock!;
        expect(at).toBe(race.frame); // the frame the bomb landed on
        expect(path[0]).toMatchObject({ x: was.cell.x, y: was.cell.y });
        expect(path.at(-1)).toMatchObject({ x: r.tank!.cell.x, y: r.tank!.cell.y });
        for (const [i, c] of path.entries()) {
          expect(field.blocked[c.y * field.width + c.x], `${c.x},${c.y} drivable`).toBe(false);
          if (i) expect(Math.max(Math.abs(c.x - path[i - 1]!.x), Math.abs(c.y - path[i - 1]!.y)), 'one step at a time').toBe(1);
        }
      }
    }
    expect(thrown).toBeGreaterThan(0);
  });

  it('leaves, refunded, when no tank has come in range 20 s after its turn', () => {
    const race = calm();
    redeem(race);
    tickRace(race);
    const turn = race.queue[0]!;
    turn.ship!.x = -50; // off the battlefield: no tank comes near
    ticks(race, 20 * TICK_HZ - 1);
    expect(race.queue[0]).toBe(turn);
    expect(race.settlements).toEqual([]);
    tickRace(race);
    expect(race.queue).toEqual([]);
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'refunded' }]);
    expect(race.feed.at(-1)).toBe('Vera ▸ KIROV · refunded');
  });

  it('never hovers within 3 cells of the finish: over the leading tank when that is nearer', () => {
    const race = calm();
    race.finishFrames = Infinity;
    const end = race.course.length;
    while (leader(race).progress < end - 5) tickRace(race); // even 5 cells ahead would reach the finish
    const lead = leader(race), from = lead.progress;
    redeem(race);
    tickRace(race);
    const spot = race.queue[0]!.ship!, along = courseProgress(race.course, spot.x, spot.y, lead.next);
    expect(along).toBeLessThanOrEqual(end - 3 + 0.01);
    expect(along).toBeGreaterThanOrEqual(from - 0.01);
  });

  it('a shield up when a bomb lands blocks it; stun immunity blocks only the stun', () => {
    const victim = (shielded: boolean) => {
      const race = calm();
      redeem(race);
      tickRace(race);
      const spot = race.queue[0]!.ship!;
      ticks(race, untilBombing(race) + TICK_HZ / 2 - 1 - race.frame); // the frame before the first bomb lands
      const r = race.racers.find((r) => off(r, spot) <= 1.5)!;
      if (shielded) r.shieldUntil = race.frame + 2; else r.immunityUntil = race.frame + 10 * TICK_HZ;
      const { progress, stunUntil } = r;
      tickRace(race);
      return { dropped: progress - r.progress, stunned: r.stunUntil !== stunUntil };
    };
    const shield = victim(true), immune = victim(false);
    expect(shield.stunned).toBe(false);
    expect(shield.dropped).toBeLessThan(0.5);
    expect(immune.stunned).toBe(false);
    expect(immune.dropped).toBeGreaterThan(0.5);
  });

  it('is refunded when the race ends before a tank comes in range, but not once it has started bombing', () => {
    const waiting = calm();
    redeem(waiting);
    tickRace(waiting);
    endRace(waiting);
    expect(waiting.settlements).toEqual([{ reference: 'v', outcome: 'refunded' }]);
    const bombing = calm();
    redeem(bombing);
    untilBombing(bombing);
    endRace(bombing);
    expect(bombing.settlements).toEqual([{ reference: 'v', outcome: 'fulfilled' }]);
    expect(bombing.feed.at(-1)).toMatch(/^Vera ▸ KIROV ▸ /); // its one line, though cut short
  });

  describe('on a bridge', () => {
    /**
     * 30×9, a bridge on row 4 over x 10–19. High: plateau (`.`) at level 4, a canyon floor (`_`) at 0 with ramps
     * (`a`–`d`, levels 0–3) up both sides, the deck (`=`) at 4 three rows wide. Low: level-0 ground, a river (`~`)
     * crossed by a one-row strip (`-`).
     */
    const bridged = (kind: 'high' | 'low') => {
      const canyon = '..........__________..........', ramps = '..........dcba__abcd..........', river = '..........~~~~~~~~~~..........';
      const rows = kind === 'high'
        ? [ramps, canyon, canyon, ...Array(3).fill('..........==========..........'), canyon, canyon, ramps]
        : [...Array(4).fill(river), '..........----------..........', ...Array(4).fill(river)];
      const cells = rows.join(''), n = cells.length;
      return {
        width: 30, height: 9, speed: Array.from(cells, (c) => (c === '~' ? 0 : 1)),
        level: Array.from(cells, (c) => (c === '.' ? (kind === 'high' ? 4 : 0) : Math.max(0, 'abcd'.indexOf(c)))),
        ramp: Array.from(cells, (c) => ('abcd'.includes(c) ? 1 : 0)), blocked: new Array(n).fill(false),
        deck: Array.from(cells, (c) => (c === '=' ? 4 : -1)), bridge: Array.from(cells, (c) => (c === '=' || c === '-' ? 0 : -1)),
        bridges: [{ kind, cells: Array.from(cells).flatMap((c, i) => (c === '=' || c === '-' ? [i] : [])) }],
      } as CellGrid;
    };
    /** A Kirov bomb on a tank stood mid-bridge at (15, 4), on the deck or not: the grid and the tank once it has landed. */
    const bombed = (kind: 'high' | 'low', deck: boolean) => {
      const g = bridged(kind);
      const file: CourseFile = { ...loopCourse(1), startGrid: Array.from({ length: 10 }, (_, i): [number, number] => [i % 2, i >> 1]), waypoints: [[28, 4]], laps: [], finish: [29, 4] };
      const race = createRace(loadCourse(file, MAP, g), 1);
      openJoinWindow(race, { joinSeconds: 1 });
      say(race, 'a', '!rhino', 'Kane');
      ticks(race, 4 * TICK_HZ);
      for (const r of race.racers) if (r.bot) r.botNext = Infinity;
      const r = race.racers.find((r) => !r.bot)!;
      moveTank(race.field, r.tank!, { x: 15, y: 4, deck });
      r.tank!.stunnedUntil = race.frame + 10 * TICK_HZ; // stands still until the bomb
      redeem(race);
      tickRace(race);
      Object.assign(race.queue[0]!.ship!, { x: 15.5, y: 4.5 });
      for (let i = 0; i < 5 * TICK_HZ && !r.knock; i++) tickRace(race);
      expect(r.knock, 'knocked back').toBeDefined();
      expect(r.tank!.cell.x).toBeLessThan(15);
      return { g, r };
    };
    /** Each spot of `path` that is mid-bridge (x 10–19). */
    const midBridge = (path: Spot[]) => path.filter((s) => s.x >= 10 && s.x <= 19);

    it('keeps a tank on a high deck on the deck, its throw and its route on to the next waypoint never leaving it', () => {
      const { g, r } = bombed('high', true);
      expect(r.tank!.cell.deck).toBe(true);
      expect(r.knock!.path.every((s) => s.deck)).toBe(true);
      const route = findRoute(g, r.tank!.cell, { x: 28, y: 4 })!, path = [r.tank!.cell];
      for (const face of route) path.push(stepTo(g, path.at(-1)!, face)!);
      expect(midBridge(path).every((s) => s.deck)).toBe(true);
    });

    it('keeps a tank on a low bridge on the strip', () => {
      const { g, r } = bombed('low', false);
      expect(g.bridge![r.tank!.cell.y * g.width + r.tank!.cell.x]).toBe(0);
      expect(r.knock!.path.every((s) => g.bridge![s.y * g.width + s.x] === 0)).toBe(true);
    });

    it('still knocks a tank under a high bridge back on the ground', () => {
      const { r } = bombed('high', false);
      expect(r.tank!.cell.deck).toBe(false);
    });
  });

  it.each([1, 2, 3])('lets every tank but the last still finish after Kirov knockbacks (seed %i)', (seed) => {
    const race = calm(seed);
    race.finishFrames = Infinity;
    for (let n = 0; n < 3; n++) redeem(race, `v${n}`, `V${n}`);
    for (let i = 0; i < 400 * TICK_HZ && race.phase === 'racing'; i++) tickRace(race);
    expect(race.settlements.map((s) => s.outcome)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(race.phase).toBe('results');
    expect(race.racers.filter((r) => r.finishedAt === undefined).length).toBeLessThanOrEqual(1); // the last one places last
  });
});

describe('Desolator', () => {
  const redeem = (race: Race, viewerId = 'v', name = 'Vera') => paid(race, { viewerId, name, event: 'desolator', via: 'redemption', reference: viewerId });
  const calm = (seed = 1) => {
    const race = racing(seed);
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    ticks(race, 5 * TICK_HZ); // the field spreads out
    race.sounds.length = 0;
    return race;
  };
  const leader = (race: Race) => race.racers.find((r) => r.name === standings(race)[0]!.name)!;
  /** Linear from 1 at 5 cells out to 0.25 at the centre. */
  const slowing = (cells: number) => (cells >= 5 ? 1 : 0.25 + 0.75 * cells / 5);
  /** Course progress of a point on the ideal line within the next two legs of `r`. */
  const along = (race: Race, r: Racer, p: { x: number; y: number }) => Math.max(courseProgress(race.course, p.x, p.y, r.next), courseProgress(race.course, p.x, p.y, r.next + 1));

  it('speaks, then lands radiation on the ideal line ahead of the leading tank 2 s later, fulfilled, gone 15 s after', () => {
    const race = calm();
    redeem(race);
    const lead = leader(race), from = lead.progress;
    tickRace(race);
    expect(race.sounds).toEqual(['desolatorVoice']);
    const patch = { ...race.queue[0]!.patch! };
    expect(along(race, lead, patch) - from).toBeCloseTo(12, 1);
    ticks(race, 2 * TICK_HZ - 1);
    expect(race.settlements).toEqual([]);
    race.sounds.length = 0;
    tickRace(race);
    expect(race.sounds).toContain('desolatorDeploy');
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'fulfilled' }]);
    expect(race.feed.at(-1)).toBe(`Vera ▸ DESOLATOR ▸ ${leader(race).name}`);
    expect(along(race, leader(race), patch)).toBeGreaterThan(leader(race).progress); // still ahead of it
    expect(race.radiation).toMatchObject([patch]);
    ticks(race, 15 * TICK_HZ - 1);
    expect(race.radiation).toHaveLength(1);
    tickRace(race);
    expect(race.radiation).toEqual([]);
  });

  it.each([1, 2, 3])('slows a tank from full speed at 5 cells out to 0.25 at the centre, times its boost; a shield ignores it (seed %i)', (seed) => {
    const race = calm(seed);
    redeem(race);
    ticks(race, 2 * TICK_HZ + 1);
    const patch = race.radiation[0]!, shielded = race.racers[1]!, boosted = race.racers[0]!;
    shielded.shieldUntil = Infinity;
    shielded.immunityUntil = Infinity; // stun immunity doesn't help
    let slowest = 1;
    for (let i = 0; i < 15 * TICK_HZ - 1; i++) {
      if (i === 5 * TICK_HZ) say(race, 'w', `!boost ${boosted.name}`, 'Wes');
      const before = new Map(race.racers.map((r) => [r, r.tank && Math.hypot(r.tank.x / 256 - patch.x, r.tank.y / 256 - patch.y)]));
      tickRace(race);
      for (const r of race.racers) {
        if (r.finishedAt !== undefined) continue;
        const factor = (r.boostUntil > race.frame ? 1.5 : 1) * (r === shielded ? 1 : slowing(before.get(r)!));
        expect(r.tank!.speedFactor, r.name).toBeCloseTo(factor, 6);
        if (r !== shielded) slowest = Math.min(slowest, r.tank!.speedFactor);
      }
    }
    expect(slowest).toBeLessThan(0.6); // a tank drove well into it
  });

  it('is gone in the next race', () => {
    const race = calm();
    redeem(race);
    ticks(race, 2 * TICK_HZ + 1);
    endRace(race);
    openJoinWindow(race);
    expect(race.radiation).toEqual([]);
  });

  it.each([1, 2, 3])('lets every tank but the last still finish through radiation (seed %i)', (seed) => {
    const race = calm(seed);
    race.finishFrames = Infinity;
    for (let n = 0; n < 3; n++) redeem(race, `v${n}`, `V${n}`);
    for (let i = 0; i < 400 * TICK_HZ && race.phase === 'racing'; i++) tickRace(race);
    expect(race.settlements.map((s) => s.outcome)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(race.phase).toBe('results');
    expect(race.racers.filter((r) => r.finishedAt === undefined).length).toBeLessThanOrEqual(1); // the last one places last
  });
});

describe('war factory', () => {
  /** The loop with its finish moved east, clear of a war factory just south of the start grid. */
  const factoryLoop = (factories: [number, number][]): CourseFile => ({ ...loopCourse(), finish: [8, 5], factories });
  /** A trial race on that loop with a war factory just south of the start grid (range centre 2.5, 6.5: every start cell within 6), bots held still on their start cells. */
  const held = (factories: [number, number][] = [[0, 5]], seed = 1) => {
    const race = createRace(course(factoryLoop(factories)), seed);
    simulateRace(race, race.course);
    untilPhase(race, 'racing');
    for (const r of race.racers) { r.botNext = Infinity; r.tank!.stunnedUntil = Infinity; }
    race.sounds.length = 0;
    return race;
  };
  /** Frames a drone set off on during `seconds` of racing. */
  const dronesOut = (race: Race, seconds: number) => {
    const at: number[] = [];
    for (let i = 0; i < seconds * TICK_HZ; i++) {
      tickRace(race);
      if (race.sounds.includes('droneOut')) at.push(race.frame);
      race.sounds.length = 0;
    }
    return at;
  };

  it('sets off a terror drone at once and every 5 s while a tank is in range', () => {
    const race = held();
    expect(dronesOut(race, 16)).toEqual([1, 151, 301, 451]);
  });

  it('is drawn on the spot whose cell it is in: the one it left until it crosses into the next (#250)', () => {
    const race = held();
    tickRace(race);
    const d = race.drones[0]!, seen = new Set<string>();
    for (let i = 0; i < 3 * TICK_HZ && race.drones.includes(d); i++, tickRace(race)) {
      const on = droneSpot(d);
      expect([on.x, on.y]).toEqual([Math.floor(d.x), Math.floor(d.y)]);
      seen.add(on === d.at ? 'at' : 'from');
    }
    expect(seen).toEqual(new Set(['at', 'from']));
  });

  it('sets off none while no tank is in range', () => {
    expect(dronesOut(held([[1, 13]]), 20)).toEqual([]); // range centre 3.5, 14.5: the start grid is 10+ cells off
  });

  it('sets off none while every tank in range has drone immunity or a shield', () => {
    const race = held();
    race.racers.forEach((r, i) => { if (i % 2) r.shieldUntil = Infinity; else r.droneImmunityUntil = Infinity; });
    expect(dronesOut(race, 20)).toEqual([]);
  });

  it('sends a drone at a random eligible tank in range', () => {
    const targets = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => {
      const race = held(undefined, seed);
      race.racers[0]!.shieldUntil = Infinity;
      tickRace(race);
      expect(race.drones).toHaveLength(1);
      return race.drones[0]!.target;
    }).map((r) => r.name));
    expect(targets.has('Bot1')).toBe(false);
    expect(targets.size).toBeGreaterThan(2);
  });

  it('latches on at 20% speed, lets go 5 s later, and the tank has 30 s of drone immunity from then', () => {
    const race = held();
    const [tank, ...others] = race.racers;
    for (const r of others) r.shieldUntil = Infinity;
    let latched = 0;
    while (!latched) { tickRace(race); if (race.sounds.includes('droneLatch')) latched = race.frame; race.sounds.length = 0; }
    expect(race.drones).toEqual([]);
    for (let f = latched + 1; f < latched + 5 * TICK_HZ; f++) { tickRace(race); expect(tank!.tank!.speedFactor).toBe(0.2); }
    tickRace(race);
    expect(tank!.tank!.speedFactor).toBe(1);
    expect(dronesOut(race, 31)[0]).toBe(latched + 35 * TICK_HZ);
  });

  it('a shield raised while the drone is on its way blocks it, with no drone immunity', () => {
    const race = held();
    const [tank, ...others] = race.racers;
    for (const r of others) r.shieldUntil = Infinity;
    tickRace(race);
    expect(race.drones[0]!.target).toBe(tank);
    tank!.shieldUntil = race.frame + 6 * TICK_HZ;
    ticks(race, 3 * TICK_HZ);
    expect(race.drones).toEqual([]);
    expect([tank!.dronedUntil, tank!.droneImmunityUntil, tank!.tank!.speedFactor]).toEqual([0, 0, 1]);
    race.sounds.length = 0;
    expect(dronesOut(race, 4)).toEqual([1 + 6 * TICK_HZ]); // the frame the shield ends
  });

  it('a shield raised with a drone on cancels it: full speed at once, drone immunity from then', () => {
    const race = held();
    const [tank, ...others] = race.racers;
    for (const r of others) r.shieldUntil = Infinity;
    while (!tank!.dronedUntil) tickRace(race);
    tickRace(race);
    expect(tank!.tank!.speedFactor).toBe(0.2);
    tank!.shieldUntil = race.frame + 6 * TICK_HZ;
    tickRace(race);
    expect([tank!.tank!.speedFactor, tank!.dronedUntil, tank!.droneImmunityUntil]).toEqual([1, race.frame, race.frame + 30 * TICK_HZ]);
  });

  it('is a building: tanks route round it and never drive into its foundation', () => {
    // Right across the first leg, the start grid to (24, 3).
    const file = { ...loopCourse(1), factories: [[12, 1]] as [number, number][] };
    const race = createRace(course(file), 1);
    const inside = (x: number, y: number) => x >= 12 && x < 17 && y >= 1 && y < 4;
    expect(race.course.line.some((p) => inside(Math.floor(p.x), Math.floor(p.y)))).toBe(false);
    simulateRace(race, race.course);
    for (let i = 0; i < 60 * TICK_HZ && race.phase !== 'results'; i++) {
      tickRace(race);
      for (const r of race.racers) if (r.tank && r.finishedAt === undefined) expect(inside(r.tank.cell.x, r.tank.cell.y), r.name).toBe(false);
    }
    expect(race.racers.some((r) => r.next > 0)).toBe(true); // they drove past it
  });

  it('the 20% stacks with boost and radiation, and a stunned tank restarts at it once the stun ends', () => {
    const race = held();
    const [r, ...others] = race.racers, tank = r!.tank!;
    for (const o of others) o.shieldUntil = Infinity;
    tank.stunnedUntil = race.field.frame + 3 * TICK_HZ;
    while (!r!.dronedUntil) tickRace(race);
    expect(race.field.frame).toBeLessThan(tank.stunnedUntil); // latched on while stunned
    r!.boostUntil = race.frame + 2 * TICK_HZ;
    race.radiation.push({ x: tank.x / 256, y: tank.y / 256, from: race.frame, until: race.frame + TICK_HZ });
    tickRace(race);
    expect(tank.speedFactor).toBeCloseTo(0.2 * 1.5 * 0.25, 6); // drone × boost × radiation at its centre
    const { x, y } = tank;
    while (race.field.frame <= tank.stunnedUntil + TICK_HZ / 2) tickRace(race);
    expect(tank.speedFactor).toBeCloseTo(0.2, 6);
    expect(Math.hypot(tank.x - x, tank.y - y)).toBeGreaterThan(0);
  });

  it('goes for the tank chrono-swapped into its target\'s place', () => {
    const race = createRace(course(factoryLoop([[0, 5]])), 2);
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino', 'Kane');
    say(race, 'b', '!rhino', 'Kara');
    untilPhase(race, 'racing');
    for (const r of race.racers) { r.botNext = Infinity; r.tank!.stunnedUntil = Infinity; r.droneImmunityUntil = Infinity; }
    const [near, far] = race.racers;
    moveTank(race.field, far!.tank!, { x: 26, y: 3, deck: false }); // out of range
    paid(race, { viewerId: 'v', name: 'Vera', event: 'chronosphere', via: 'redemption', reference: 'v' });
    tickRace(race);
    race.queue[0]!.picks = [near!, far!];
    while (race.frame < race.queue[0]!.lands! - 10) tickRace(race);
    near!.droneImmunityUntil = far!.droneImmunityUntil = 0;
    tickRace(race);
    expect(race.drones.map((d) => d.target)).toEqual([near]);
    ticks(race, 10);
    expect(race.drones.map((d) => d.target)).toEqual([far]);
    for (let i = 0; i < 10 * TICK_HZ && race.drones.length; i++) tickRace(race);
    expect([near!.dronedUntil, far!.dronedUntil > 0]).toEqual([0, true]);
  });

  it('a drone from a factory on a cliff drives round by the ramp, never straight down', () => {
    // Clear ground; a plateau one level up west of x = 12, with the only way down a ramp at (12, 19).
    const g = grid(Array.from({ length: 20 }, () => '.'.repeat(30)));
    const level = Array.from({ length: 600 }, (_, i) => (i % 30 < 12 ? 1 : 0)), ramp = new Array(600).fill(0);
    ramp[19 * 30 + 12] = 1;
    const cliff = { ...g, level, ramp };
    const file: CourseFile = { ...loopCourse(), startGrid: START.map(([x, y]) => [x + 12, y]), waypoints: [[25, 3]], laps: [], finish: [27, 10], factories: [[6, 2]] };
    const race = createRace(loadCourse(file, MAP, cliff), 1);
    simulateRace(race, race.course);
    untilPhase(race, 'racing');
    const [r, ...others] = race.racers;
    for (const o of others) { o.botNext = Infinity; o.shieldUntil = Infinity; }
    r!.botNext = Infinity;
    r!.tank!.stunnedUntil = Infinity;
    moveTank(race.field, r!.tank!, { x: 12, y: 3, deck: false }); // under the cliff, 4 cells from the factory's middle
    tickRace(race);
    let at = race.drones[0]!.at, lowest = 0;
    while (race.drones.length) {
      tickRace(race);
      const d = race.drones[0];
      if (!d) break;
      if (d.at !== at) {
        expect([0, 1, 2, 3, 4, 5, 6, 7].some((face) => { const s = stepTo(cliff, at, face); return s?.x === d.at.x && s.y === d.at.y; })).toBe(true);
        at = d.at;
      }
      lowest = Math.max(lowest, d.y);
    }
    expect(lowest).toBeGreaterThan(19);
    expect(r!.dronedUntil).toBeGreaterThan(0);
  });

  it('a drone runs down a tank driving away at top speed on the same ground', () => {
    const open = grid(Array.from({ length: 12 }, () => '.'.repeat(60)));
    const file: CourseFile = { ...loopCourse(), startGrid: START.map(([x, y]) => [x, y + 1]), waypoints: [[55, 3]], laps: [], finish: [58, 3], factories: [[0, 7]] };
    const race = createRace(loadCourse(file, MAP, open), 1);
    simulateRace(race, race.course);
    untilPhase(race, 'racing');
    const [r, ...others] = race.racers as [Racer, ...Racer[]];
    for (const o of race.racers) o.botNext = Infinity;
    for (const o of others) o.shieldUntil = Infinity;
    tickRace(race);
    expect(race.drones.map((d) => d.target)).toEqual([r]);
    const { x, y } = race.drones[0]!, from = race.frame;
    while (race.drones.length) { tickRace(race); expect(r.tank!.speedFactor).toBe(1); }
    expect(r.dronedUntil).toBeGreaterThan(0);
    const travelled = Math.hypot(r.tank!.x / 256 - x, r.tank!.y / 256 - y);
    expect(travelled).toBeGreaterThan(4); // the tank was well on its way east
    expect(travelled / (race.frame - from)).toBeGreaterThan(24 / 256); // faster than a Rhino's top speed, 24 leptons a frame
  });

  it('a drone reaching a tank with drone immunity has no effect', () => {
    const race = held();
    const [tank, ...others] = race.racers;
    for (const r of others) r.shieldUntil = Infinity;
    tickRace(race);
    tank!.droneImmunityUntil = race.frame + 20 * TICK_HZ; // as a tank chrono-swapped in with its immunity running
    ticks(race, 3 * TICK_HZ);
    expect(race.drones).toEqual([]);
    expect([tank!.dronedUntil, tank!.tank!.speedFactor]).toEqual([0, 1]);
  });

  it('sets off nothing when race setup switches war factories off', () => {
    const race = held();
    race.chaos.delete('warFactory');
    expect(dronesOut(race, 20)).toEqual([]);
  });
});

describeInstall('bundled and release courses', () => {
  it.each(Object.keys(COURSES))('%s loads over its battlefield from the install', async (path) => {
    // An export file goes through race setup's own import checks; a custom map travels inside it, its theater art comes from the install.
    const { course: file, map } = path.endsWith('.rhino-course.json')
      ? await readCourseFile(path, COURSES[path]!, (p) => readFromDir(p))
      : { course: JSON.parse(COURSES[path]!) as CourseFile, map: undefined };
    const read = map
      ? async (p: string, offset?: number, length?: number) => p === file.map ? map.subarray(offset ?? 0, offset === undefined ? undefined : offset + length!) : readFromDir(p, offset, length)
      : readFromDir;
    const course = loadCourse(file, await read(file.map), (await importBattlefield(read, file.map)).grid);
    expect(course.startGrid).toHaveLength(10);
    expect(course.finishArea.size).toBeGreaterThan(0);
  }, 30_000);
});

describe('Magnetron', () => {
  const redeem = (race: Race, viewerId = 'v', name = 'Vera') => paid(race, { viewerId, name, event: 'magnetron', via: 'redemption', reference: viewerId });
  const calm = (seed = 1) => {
    const race = racing(seed);
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    ticks(race, 6 * TICK_HZ); // the field spreads out
    race.sounds.length = 0;
    return race;
  };
  /** The places (0 first, among the tanks still racing) its target came from over seeds 1–20, with `finished` tanks finished first. */
  const targetPlaces = (finished: number) => new Set(Array.from({ length: 20 }, (_, i) => {
    const race = calm(i + 1);
    for (const r of race.racers.filter((r) => standings(race).findIndex((s) => s.name === r.name) < finished)) r.finishedAt = race.frame;
    race.timer = race.finishFrames;
    const order = standings(race).filter((s) => s.finishTime === undefined).map((s) => s.name);
    redeem(race);
    tickRace(race);
    return order.indexOf(race.queue[0]!.picks[0]!.name);
  }));

  it.each(['magnetron', 'tesla'] as const)('has a %s reward Twitch takes: an ASCII title of at most 45 characters, a prompt of at most 200, a price of 1 to 1,000,000,000', (reward) => {
    const { title, prompt, cost } = REWARDS[reward]!;
    expect(title).toMatch(/^[\x20-\x7e]{1,45}$/);
    expect(prompt.length).toBeLessThanOrEqual(200);
    expect(cost).toBeGreaterThanOrEqual(1);
    expect(cost).toBeLessThanOrEqual(1e9);
  });

  it('targets a random tank from the front half of the tanks still racing, an odd count rounded up', () => {
    expect([...targetPlaces(0)].sort()).toEqual([0, 1, 2, 3]); // 8 racing: the top 4
    expect([...targetPlaces(1)].sort()).toEqual([0, 1, 2, 3]); // 7 racing: the top 4
    expect([...targetPlaces(4)].sort()).toEqual([0, 1]); // 4 racing: the top 2
    expect([...targetPlaces(5)].sort()).toEqual([0, 1]); // 3 racing: the top 2
    expect([...targetPlaces(6)]).toEqual([0]); // 2 racing: the leading one
  });

  it.each([1, 2, 3, 4])('holds its target in the beam, then pulls it about 5 cells back onto a free drivable cell in front of it, unstunned, fulfilled (seed %i)', (seed) => {
    const race = calm(seed);
    redeem(race);
    tickRace(race);
    expect(race.sounds).toEqual(expect.arrayContaining(['magnetronVoice', 'magnetronBeam']));
    const turn = race.queue[0]!, r = turn.picks[0]!, at = { x: r.tank!.x, y: r.tank!.y }, from = r.progress;
    const place = standings(race).findIndex((s) => s.name === r.name);
    ticks(race, 2 * TICK_HZ - 1);
    expect([r.tank!.x, r.tank!.y], 'held in the beam').toEqual([at.x, at.y]);
    expect(race.settlements).toEqual([]);
    tickRace(race);
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'fulfilled' }]);
    expect(race.feed.at(-1)).toBe(`Vera ▸ MAGNETRON ▸ ${r.name}`);
    expect(from - r.progress).toBeGreaterThan(3);
    expect(from - r.progress).toBeLessThan(7);
    expect(standings(race).findIndex((s) => s.name === r.name)).toBeGreaterThanOrEqual(place);
    const { cell } = r.tank!;
    expect(ARENA.blocked[cell.y * ARENA.width + cell.x]).toBe(false);
    expect(race.racers.filter((o) => o !== r && o.tank!.cell.x === cell.x && o.tank!.cell.y === cell.y)).toEqual([]);
    // The Magnetron stands about 3 cells further back along the course than the cell it lands on.
    const stand = courseProgress(race.course, turn.stand!.x, turn.stand!.y, r.next);
    expect(r.progress - stand).toBeGreaterThan(1.5);
    expect(r.progress - stand).toBeLessThan(5);
    expect([r.stunUntil, r.immunityUntil], 'no stun').toEqual([0, 0]);
    // It flies for a second, then drives on.
    ticks(race, TICK_HZ);
    const landed = { x: r.tank!.x, y: r.tank!.y };
    ticks(race, TICK_HZ);
    expect([r.tank!.x, r.tank!.y]).not.toEqual([landed.x, landed.y]);
  });

  it('fizzles, refunded, when its target is shielded at landing, every front-half tank is shielded, or the race ends first', () => {
    const shieldedLater = calm();
    redeem(shieldedLater);
    tickRace(shieldedLater);
    const r = shieldedLater.queue[0]!.picks[0]!, from = r.progress;
    r.shieldUntil = shieldedLater.frame + 10 * TICK_HZ;
    ticks(shieldedLater, 2 * TICK_HZ);
    expect(shieldedLater.settlements).toEqual([{ reference: 'v', outcome: 'refunded' }]);
    expect(shieldedLater.feed.at(-1)).toBe('Vera ▸ MAGNETRON · refunded');
    expect(r.progress).toBeGreaterThanOrEqual(from);

    const allShielded = calm();
    for (const o of allShielded.racers) o.shieldUntil = Infinity;
    redeem(allShielded);
    tickRace(allShielded);
    expect(allShielded.settlements).toEqual([{ reference: 'v', outcome: 'refunded' }]);

    const ended = calm();
    redeem(ended);
    ended.globalCooldowns.magnetron = 0;
    redeem(ended, 'w', 'Wes');
    tickRace(ended);
    endRace(ended);
    expect(ended.settlements).toEqual([{ reference: 'v', outcome: 'refunded' }, { reference: 'w', outcome: 'refunded' }]);
  });

  it('fizzles, refunded, when no front-half tank has a cell at least a cell behind it to land on', () => {
    const race = calm();
    redeem(race);
    // Under a cell into the course: no cell is a cell behind any of them.
    for (const r of race.racers) r.progress = 0.5;
    tickRace(race);
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'refunded' }]);
  });

  it('picks again at once when its target finishes before it lets go', () => {
    const race = calm();
    redeem(race);
    tickRace(race);
    const first = race.queue[0]!.picks[0]!;
    ticks(race, 1.5 * TICK_HZ - 1);
    first.finishedAt = race.frame; // 1.5 s into the build-up
    race.timer = race.finishFrames;
    tickRace(race);
    const second = race.queue[0]!.picks[0]!;
    expect(second).not.toBe(first);
    ticks(race, TICK_HZ / 2);
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'fulfilled' }]);
    // Held only for the rest of the build-up, then its flight: it drives on a second after landing.
    ticks(race, TICK_HZ);
    const landed = { x: second.tank!.x, y: second.tank!.y };
    ticks(race, TICK_HZ / 2);
    expect([second.tank!.x, second.tank!.y]).not.toEqual([landed.x, landed.y]);
  });

  it('refunds a redemption while switched off in race setup, in a trial race or outside a race', () => {
    const race = calm();
    race.chaos.delete('magnetron');
    expect(redeem(race)).toEqual({ ok: false, reason: 'switched off' });
    race.chaos.add('magnetron');
    endRace(race);
    expect(redeem(race, 'w')).toEqual({ ok: false, reason: 'not racing' });
    simulateRace(race, race.course);
    untilPhase(race, 'racing');
    expect(redeem(race, 'x')).toEqual({ ok: false, reason: 'not racing' });
    expect(race.settlements.map((s) => s.reference + ' ' + s.outcome)).toEqual(['v refunded', 'w refunded', 'x refunded']);
  });

  it('is free from the Twitch extension: held to the global cooldown, one waiting per viewer, and never from typed chat', () => {
    const race = calm();
    const press = (viewerId: string, via?: 'extension') => chat(race, { viewerId, name: viewerId, text: '!magnetron', ...via ? { via } : {} });
    expect(press('a')).toEqual({ ok: false, reason: 'ignored' });
    expect(press('a', 'extension')).toEqual({ ok: true, reason: 'queued' });
    expect(eventChips(race).map((c) => c.label)).toEqual(['MAGNETRON · a']);
    expect(press('a', 'extension')).toEqual({ ok: false, reason: 'cooldown 30 s' });
    race.globalCooldowns.magnetron = 0;
    expect(press('a', 'extension')).toEqual({ ok: false, reason: 'Magnetron already waiting' });
    ticks(race, 2 * TICK_HZ + 1); // it lands
    race.globalCooldowns.magnetron = 0;
    expect(press('a', 'extension').ok).toBe(true);
    expect(race.settlements).toEqual([]); // nothing to settle
    race.chaos.delete('magnetron');
    expect(press('b', 'extension')).toEqual({ ok: false, reason: 'ignored' });
  });

  it('holds the Magnetron to its own 30 s global cooldown, for every viewer, redemptions and extension presses alike', () => {
    const race = calm();
    const press = (viewerId: string) => chat(race, { viewerId, name: viewerId, text: '!magnetron', via: 'extension' });
    expect(say(race, 'a', '!boost').ok).toBe(true);
    expect(press('a')).toEqual({ ok: true, reason: 'queued' }); // not held to the viewer's own cooldown
    expect(redeem(race, 'b')).toEqual({ ok: false, reason: 'cooldown 30 s' });
    expect(race.settlements).toEqual([{ reference: 'b', outcome: 'refunded' }]);
    expect(teslaOn(race, race.racers[0]!).ok).toBe(true); // a Magnetron doesn't hold back a Tesla
    ticks(race, 30 * TICK_HZ);
    expect(redeem(race, 'c')).toEqual({ ok: true, reason: 'queued' });
    expect(press('d')).toEqual({ ok: false, reason: 'cooldown 30 s' });
  });

  it('shows on the command board in the join window and ends the command list while racing, while switched on', () => {
    const race = createRace(course(), 1);
    openJoinWindow(race, { joinSeconds: 1 });
    expect(commandBoard(race).at(-1)).toEqual({ heading: 'Channel points', commands: ['Magnetron', 'Tesla'] });
    say(race, 'a', '!rhino', 'Kane');
    untilPhase(race, 'racing');
    expect(commandList(race).slice(-2)).toEqual(['Channel points: Magnetron', 'Channel points: Tesla']);
    race.chaos.delete('magnetron');
    race.enabled.delete('tesla');
    expect(commandList(race).at(-1)).toBe('50 bits: Chronosphere');
    endRace(race);
    openJoinWindow(race);
    expect(commandBoard(race).map((g) => g.heading)).not.toContain('Channel points');
  });
});

describe('trial race', () => {
  it('races ten bots and no viewers, even over a running race', () => {
    const race = racing();
    simulateRace(race, course());
    expect(race.phase).toBe('countdown');
    expect(race.racers.map((r) => r.bot)).toEqual(new Array(10).fill(true));
    ticks(race, 3 * TICK_HZ + 1);
    expect(race.phase).toBe('racing');
  });
  it('is a trial race: chat commands do nothing, a redemption is refunded and a cheer waits for the next race', () => {
    const race = createRace(course(), 1);
    simulateRace(race, race.course);
    untilPhase(race, 'racing');
    expect([commandList(race), hypeLive(race)]).toEqual([[], false]);
    expect(say(race, 'a', '!boost Bot1')).toEqual({ ok: false, reason: 'ignored' });
    expect(race.feed).toEqual([]);
    paid(race, { viewerId: 'a', name: 'Kane', event: 'kirov', via: 'redemption', reference: 'r1' });
    paid(race, { viewerId: 'b', name: 'Kara', event: 'chronosphere', via: 'cheer', reference: '' });
    expect([race.queue, race.settlements, race.carried.map((t) => t.by)]).toEqual([[], [{ reference: 'r1', outcome: 'refunded' }], ['Kara']]);

    endRace(race);
    openJoinWindow(race, { joinSeconds: 1 });
    expect(say(race, 'a', '!rhino', 'Kane').ok).toBe(true);
  });
});

describe('naval race', () => {
  /** 30×12 open water (a naval grid: water only) round an island block, ten start cells two apart in the west. */
  const sea = (): CellGrid => {
    const g = grid(Array.from({ length: 12 }, (_, y) => Array.from({ length: 30 }, (_, x) => (x >= 12 && x < 16 && y >= 4 && y < 8 ? '#' : '.')).join('')));
    return { ...g, float: { speed: g.speed as number[], deckSpeed: 0 } } as CellGrid;
  };
  const naval = (finish: [number, number] = [26, 6]): CourseFile => ({ ...loopCourse(1), type: 'naval', waypoints: [], laps: [], finish,
    startGrid: [[2, 1], [5, 1], [2, 3], [5, 3], [2, 5], [5, 5], [2, 7], [5, 7], [2, 9], [5, 9]] });

  it('finishes a ship as soon as its bow tip touches the finish area, before its centre is in', () => {
    const race = createRace(loadCourse(naval(), MAP, sea()), 3);
    race.enabled.clear(); // no bot V3s or shields
    simulateRace(race, race.course, 1);
    const ship = race.racers[0]!;
    while (ship.finishedAt === undefined && race.frame < 3000) tickRace(race);
    const tank = ship.tank!, { finishArea } = race.course, w = race.course.grid.width;
    expect(ship.finishedAt).toBeDefined();
    expect(finishArea.has(Math.floor(tank.y / 256) * w + Math.floor(tank.x / 256))).toBe(false);
    expect(race.field.tanks).not.toContain(tank); // it leaves at once
  });

  it('races ten ships to the finish with no hulls overlapping, on any tick', () => {
    const race = createRace(loadCourse({ ...naval([26, 2]), waypoints: [[22, 9]] }, MAP, sea()), 7);
    race.enabled.clear();
    simulateRace(race, race.course);
    const hull = race.field.hull!;
    while (race.phase !== 'results' && race.frame < 6000) {
      tickRace(race);
      for (const a of race.field.tanks) for (const b of race.field.tanks) {
        if (a.id < b.id && !a.ghost && !b.ghost && hullsOverlap(hull, poseOf(a), poseOf(b))) expect.fail(`ships ${a.id} and ${b.id} overlap on frame ${race.frame}`);
      }
    }
    expect(race.racers.filter((r) => r.finishedAt !== undefined).length).toBeGreaterThanOrEqual(9); // the last still racing places last
  });

  /** 60×14 open water, ten ships in the west, a waypoint at (30, 6), then a straight east to the finish at (56, 6). */
  const straight = (): CourseFile => ({ ...naval([56, 6]), waypoints: [[30, 6]],
    startGrid: [[2, 2], [5, 2], [2, 4], [5, 4], [2, 6], [5, 6], [2, 8], [5, 8], [2, 10], [5, 10]] });
  const openSea = (): CellGrid => {
    const g = grid(Array.from({ length: 14 }, () => '.'.repeat(60)));
    return { ...g, float: { speed: g.speed as number[], deckSpeed: 0 } } as CellGrid;
  };

  it('spreads ten ships across a straight instead of one string', () => {
    for (const seed of [7, 11, 23]) {
      const race = createRace(loadCourse(straight(), MAP, openSea()), seed);
      race.enabled.clear();
      simulateRace(race, race.course);
      const crossed = new Map<number, number>(); // ship → its y (cells) half way down the straight
      while (race.phase !== 'results' && race.frame < 6000) {
        tickRace(race);
        for (const t of race.field.tanks) if (!crossed.has(t.id) && t.x / 256 >= 43) crossed.set(t.id, t.y / 256);
      }
      const ys = [...crossed.values()];
      expect(ys.length).toBe(10);
      // One string puts most ships on one line; spread ships hold at most 4 of the 10 on any line.
      const lines = new Map<number, number>();
      for (const y of ys) lines.set(Math.floor(y), (lines.get(Math.floor(y)) ?? 0) + 1);
      expect(Math.max(...lines.values()), `seed ${seed}: ${ys.map((y) => y.toFixed(1))}`).toBeLessThanOrEqual(4);
    }
  });

  /**
   * Two ships on the straight's line to the waypoint at (30, 6), the rear one at (10, 6) and the front one at (16, 6),
   * both facing east; `setup` slows the front one. Returns the frames until the rear one is 2 cells past it, failing on
   * any overlap or ghosting.
   */
  const overtake = (seed: number, setup: (race: Race, rear: Racer, front: Racer) => void) => {
    const race = createRace(loadCourse(straight(), MAP, openSea()), seed);
    race.enabled.clear();
    simulateRace(race, race.course, 2);
    while (race.phase !== 'racing') tickRace(race);
    const [rear, front] = race.racers as [Racer, Racer];
    for (const [r, x] of [[rear, 10], [front, 16]] as const) { moveTank(race.field, r.tank!, { x, y: 6, deck: false }); r.tank!.facing = 16384; }
    setup(race, rear, front);
    const hull = race.field.hull!, a = rear.tank!, b = front.tank!;
    for (let frame = 0; frame < 20 * TICK_HZ; frame++) {
      tickRace(race);
      if (hullsOverlap(hull, poseOf(a), poseOf(b))) expect.fail(`seed ${seed}: hulls overlap on frame ${frame}`);
      if (a.ghost || b.ghost) expect.fail(`seed ${seed}: a ship ghosted on frame ${frame}`);
      if (a.x - b.x >= 2 * 256) return frame;
    }
    return expect.fail(`seed ${seed}: the rear ship never passed`);
  };

  it('passes a stopped ship on open water within a bounded time, never overlapping it', () => {
    for (const seed of [3, 7, 11, 23, 42]) {
      expect(overtake(seed, (race, _, front) => { front.tank!.stunnedUntil = race.field.frame + 60 * TICK_HZ; })).toBeLessThan(8 * TICK_HZ);
    }
  });

  it('passes a slower ship on open water when boosted, never overlapping it', () => {
    for (const seed of [3, 7, 11, 23, 42]) {
      expect(overtake(seed, (race, rear) => { rear.boostUntil = race.frame + 60 * TICK_HZ; })).toBeLessThan(15 * TICK_HZ);
    }
  });

  /**
   * A race of ships on `file` over `g`, taking redemptions, each ship put on its cell at its facing (0-7) and held
   * there (stunned for good), the first-listed ship racing ahead.
   */
  const placed = (g: CellGrid, file: CourseFile, ships: [x: number, y: number, face: number][]) => {
    // A trial race fills with bots, one to a start cell, so every start cell is used over again.
    const race = createRace(loadCourse({ ...file, startGrid: Array.from({ length: 10 }, (_, i) => file.startGrid[i % file.startGrid.length]!) }, MAP, g), 5);
    race.enabled.clear();
    simulateRace(race, race.course, ships.length);
    untilPhase(race, 'racing');
    race.trial = false;
    race.racers.length = ships.length; // only these race
    race.field.tanks.length = ships.length;
    ships.forEach(([x, y, face], i) => {
      const tank = race.racers[i]!.tank!;
      moveTank(race.field, tank, { x, y, deck: false });
      Object.assign(tank, { facing: face * 8192, stunnedUntil: Infinity });
    });
    tickRace(race); // progress from where they stand
    return race;
  };
  /** Fails unless every ship's hull is clear of land and the others, and each can still sail on to the finish. */
  const expectClear = (race: Race) => {
    const hull = race.field.hull!, { grid, finish } = race.course;
    for (const r of race.racers) {
      const tank = r.tank!;
      expect(hullFits(grid, hull, poseOf(tank)), `${r.name}'s hull on land`).toBe(true);
      expect(findRoute(grid, tank.cell, finish, undefined, { hull, facing: tank.facing }), `${r.name} stranded`).toBeDefined();
      for (const o of race.racers) if (o !== r) expect(hullsOverlap(hull, poseOf(tank), poseOf(o.tank!)), `${r.name} on ${o.name}`).toBe(false);
    }
  };
  const swap = (race: Race) => {
    paid(race, { viewerId: 'v', name: 'Vera', event: 'chronosphere', via: 'redemption', reference: 'v' });
    ticks(race, 4 * TICK_HZ);
  };

  it('refunds a Chronosphere swap when one ship\'s hull would fit nowhere that keeps its way to the finish', () => {
    // A one-cell channel west to east to the finish, and a separate one north to south: a ship facing north fits only that one.
    const rows = Array.from({ length: 12 }, (_, y) => Array.from({ length: 30 }, (_, x) => (y === 5 && x >= 1 && x <= 28) || (x === 24 && y >= 7 && y <= 11) ? '.' : '#').join(''));
    const g = grid(rows);
    const race = placed({ ...g, float: { speed: g.speed as number[], deckSpeed: 0 } } as CellGrid,
      { ...naval([27, 5]), startGrid: [[3, 5], [24, 9]] }, [[24, 9, 0], [6, 5, 2]]);
    swap(race);
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'refunded' }]);
    expect(race.racers.map((r) => tankCell(r.tank!))).toEqual([{ x: 24, y: 9, deck: false }, { x: 6, y: 5, deck: false }]);
  });

  /** 40×14: land along the north (rows 0-2), open water south of it, a course east along row 8. */
  const coast = (): CellGrid => {
    const n = 40 * 14, isLand = (i: number) => Math.floor(i / 40) < 3;
    const speed = Array.from({ length: n }, (_, i) => (isLand(i) ? 0 : 1));
    return { width: 40, height: 14, speed, level: new Array(n).fill(0), ramp: new Array(n).fill(0), blocked: new Array(n).fill(false), deck: new Array(n).fill(-1),
      land: Array.from({ length: n }, (_, i) => (isLand(i) ? 'Clear' : 'Water')), float: { speed, deckSpeed: 0 } } as CellGrid;
  };
  const coastal = (): CourseFile => ({ ...naval([37, 8]), startGrid: [[2, 8], [2, 11]] });

  it('stands the Magnetron on the land cell nearest its spot and pulls its ship to a placement its hull fits', () => {
    const race = placed(coast(), coastal(), [[25, 8, 2], [10, 11, 2]]);
    const ship = race.racers[0]!, from = ship.progress;
    paid(race, { viewerId: 'v', name: 'Vera', event: 'magnetron', via: 'redemption', reference: 'v' });
    tickRace(race);
    const stand = race.queue[0]!.stand!, g = race.course.grid as CellGrid & { land: string[] };
    // Its usual spot is on the water at about x 17 on row 8: the nearest land is that column's last row of shore.
    expect(stand).toEqual({ x: expect.closeTo(17.5, 0), y: 2.5 });
    expect(g.land[Math.floor(stand.y) * 40 + Math.floor(stand.x)]).toBe('Clear');
    ticks(race, 3 * TICK_HZ);
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'fulfilled' }]);
    expect(from - ship.progress).toBeGreaterThan(3);
    expectClear(race);
  });

  it('swaps two ships by Chronosphere onto placements their whole hulls fit, clear of the shore and each other', () => {
    // One ship heads north, so beside the other, which hugs the shore, its bow would be on land.
    const race = placed(coast(), coastal(), [[25, 8, 0], [10, 3, 2]]);
    swap(race);
    expect(race.settlements).toEqual([{ reference: 'v', outcome: 'fulfilled' }]);
    const [a, b] = race.racers as [Racer, Racer];
    expect(Math.hypot(a.tank!.x / 256 - 10.5, a.tank!.y / 256 - 3.5)).toBeLessThan(3); // near where the other stood
    expect(tankCell(b.tank!)).toEqual({ x: 25, y: 8, deck: false });
    expectClear(race);
  });

  it('knocks ships back from Kirov bombs onto water their hulls fit, never onto another ship', () => {
    const race = placed(coast(), coastal(), [[12, 8, 2], [10, 6, 2], [10, 10, 2], [8, 8, 2]]);
    for (const r of race.racers) r.tank!.stunnedUntil = 0;
    paid(race, { viewerId: 'k', name: 'Kay', event: 'kirov', via: 'redemption', reference: 'k' });
    const hull = race.field.hull!;
    for (let i = 0; i < 30 * TICK_HZ && !race.landed; i++) {
      tickRace(race);
      for (const r of race.racers.filter((r) => r.finishedAt === undefined)) {
        const tank = r.tank!;
        expect(hullFits(race.course.grid, hull, poseOf(tank)), `${r.name} on land, frame ${race.frame}`).toBe(true);
        for (const o of race.racers) if (o !== r && o.finishedAt === undefined && !tank.ghost && !o.tank!.ghost) expect(hullsOverlap(hull, poseOf(tank), poseOf(o.tank!)), `${r.name} on ${o.name}, frame ${race.frame}`).toBe(false);
      }
    }
    expect(race.racers.some((r) => r.knock), 'a bomb knocked a ship back').toBe(true);
  });

  /** Ships on the straight beside a naval shipyard north of row 6: foundation (10-13, 0-3), range centre (12, 2), squids out at (14, 2). */
  const shipyard = (ships: [x: number, y: number, face: number][]) => placed(openSea(), { ...straight(), factories: [[10, 0]] }, ships);
  /** The race frame a squid grabs on, within `seconds`, or 0. */
  const grab = (race: Race, seconds = 10) => {
    for (let i = 0; i < seconds * TICK_HZ; i++) { tickRace(race); if (race.sounds.splice(0).includes('droneLatch')) return race.frame; }
    return 0;
  };

  it('sends a giant squid that holds its ship still for what a drone latch costs, then lets go with 30 s of drone immunity', () => {
    const race = shipyard([[14, 6, 2]]), ship = race.racers[0]!, tank = ship.tank!;
    tank.stunnedUntil = 0;
    const grabbed = grab(race);
    expect(grabbed).toBeGreaterThan(0);
    // A drone latch leaves a tank at a fifth of its speed for 5 s: 4 s of driving lost, so the squid holds it 4 s.
    const hold = 5 * (1 - 0.2) * TICK_HZ, at = [tank.x, tank.y, tank.facing];
    for (let f = grabbed + 1; f < grabbed + hold; f++) { tickRace(race); expect([tank.x, tank.y, tank.facing], `frame ${f}`).toEqual(at); }
    expect(tank.speedFactor).toBe(1);
    ticks(race, TICK_HZ / 2);
    expect(tank.x).toBeGreaterThan(at[0]!);
    expect(ship.droneImmunityUntil).toBe(grabbed + hold + 30 * TICK_HZ);
  });

  it('sends no squid at a shielded ship or one with drone immunity, and a shield raised in its grip makes it let go at once', () => {
    const race = shipyard([[14, 6, 2], [14, 9, 2]]), [a, b] = race.racers as [Racer, Racer];
    a.shieldUntil = Infinity;
    b.droneImmunityUntil = Infinity;
    expect(grab(race)).toBe(0);
    expect(race.drones).toEqual([]);
    a.shieldUntil = 0;
    a.tank!.stunnedUntil = 0;
    expect(grab(race)).toBeGreaterThan(0);
    const x = a.tank!.x;
    a.shieldUntil = race.frame + 6 * TICK_HZ;
    tickRace(race);
    expect(a.droneImmunityUntil).toBe(race.frame + 30 * TICK_HZ);
    ticks(race, TICK_HZ / 2);
    expect(a.tank!.x).toBeGreaterThan(x);
  });

  it('sinks the Tesla tank after it fires and the Desolator after it leaves its radiation, each with a sinking sound', () => {
    const race = placed(openSea(), straight(), [[20, 6, 2], [10, 6, 2]]);
    for (const r of race.racers) r.tank!.stunnedUntil = 0;
    race.enabled.add('tesla');
    expect(teslaOn(race, race.racers[0]!).ok).toBe(true);
    const sinkAt = (kind: string) => { for (let i = 0; i < 5 * TICK_HZ; i++) { tickRace(race); if (race.sounds.splice(0).includes('sink')) return race.sinks.find((s) => s.kind === kind && s.at === race.frame); } };
    expect(sinkAt('tesla')).toBeDefined();
    paid(race, { viewerId: 'd', name: 'Dee', event: 'desolator', via: 'redemption', reference: 'd' });
    const desolator = sinkAt('desolator');
    expect(desolator).toMatchObject({ x: race.radiation[0]!.x, y: race.radiation[0]!.y });
    expect(desolator!.at).toBeGreaterThan(race.radiation[0]!.from);
  });
});

describe('land race', () => {
  it('sinks nothing: the Tesla tank shifts out and the Desolator stays', () => {
    const race = racing();
    teslaOn(race, race.racers[0]!);
    paid(race, { viewerId: 'd', name: 'Dee', event: 'desolator', via: 'redemption', reference: 'd' });
    ticks(race, 6 * TICK_HZ);
    expect(race.radiation.length).toBe(1);
    expect(race.sinks).toEqual([]);
  });
});

describe('hype meter', () => {
  const redeem = (race: Race, viewerId: string) => paid(race, { viewerId, name: viewerId, event: 'chronosphere', via: 'redemption', reference: viewerId });
  const calm = () => {
    const race = racing();
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    race.sounds.length = 0;
    return race;
  };

  it('adds 1 per accepted chat command and 2 per redemption; failed commands, plain chat and bots add nothing', () => {
    const bots = racing();
    ticks(bots, 15 * TICK_HZ);
    expect(bots.feed.some((line) => /shield/.test(line))).toBe(true);
    expect(bots.hype.points).toBe(0);
    const race = calm();
    say(race, 'v', '!boost');
    say(race, 'v', '!boost'); // cooldown
    say(race, 'w', 'gg !boost');
    say(race, 'w', '!missile Nobody');
    redeem(race, 'x');
    expect(race.hype.points).toBe(3);
  });

  it('never shows or fills when switched off, so !nuke never appears', () => {
    const race = calm();
    race.chaos.delete('hype');
    expect(hypeLive(race)).toBe(false);
    for (let i = 0; i < 15; i++) redeem(race, `v${i}`);
    expect(race.hype.points).toBe(0);
    expect(commandList(race)).not.toContain('!nuke');
    expect(chat(race, { viewerId: 'v0', name: 'v0', text: '!nuke' }).ok).toBe(false);
  });

  it('drains 1 point per 2 s once nobody has added for 5 s', () => {
    const race = calm();
    for (const v of ['a', 'b', 'c']) say(race, v, '!boost');
    ticks(race, 7 * TICK_HZ - 1);
    expect(race.hype.points).toBe(3);
    tickRace(race);
    expect(race.hype.points).toBe(2);
    ticks(race, 4 * TICK_HZ);
    expect(race.hype.points).toBe(0);
    ticks(race, 4 * TICK_HZ);
    expect(race.hype.points).toBe(0);
  });

  let fans = 0;
  const fill = (race: Race, points: number) => { for (let i = 0; i < points; i++) say(race, `fan${fans++}`, '!boost'); };
  const count = (race: Race, cue: string) => race.sounds.filter((s) => s === cue).length;

  it('plays EVA "Nuclear silo detected" once per filling, the first time the meter reaches half', () => {
    const race = calm();
    fill(race, 14);
    expect(count(race, 'nukeDetected')).toBe(0);
    fill(race, 1);
    expect(count(race, 'nukeDetected')).toBe(1);
    ticks(race, 7 * TICK_HZ); // drains below half
    fill(race, 1);
    expect(race.hype.points).toBe(15);
    expect(count(race, 'nukeDetected')).toBe(1);
    ticks(race, 40 * TICK_HZ); // empty: the next filling warns again
    fill(race, 15);
    expect(count(race, 'nukeDetected')).toBe(2);
  });

  it('arms at full for 30 s with !nuke on the command list, then drains from full and can arm again', () => {
    const race = calm();
    fill(race, 30);
    expect(count(race, 'nukeReady')).toBe(1);
    expect(commandList(race)).toContain('!nuke');
    ticks(race, 30 * TICK_HZ - 1);
    fill(race, 3);
    expect(race.hype.points).toBe(30);
    expect(commandList(race)).toContain('!nuke');
    tickRace(race);
    expect(commandList(race)).not.toContain('!nuke');
    ticks(race, 2 * TICK_HZ);
    expect(race.hype.points).toBe(29);
    fill(race, 1);
    expect(count(race, 'nukeReady')).toBe(2);
  });

  it('ignores !nuke silently outside an armed meter', () => {
    const race = calm();
    expect(say(race, 'a', '!nuke')).toEqual({ ok: false, reason: 'ignored' });
    expect(race.feed).toEqual([]);
  });

  it('counts each viewer once per arming for free, posts each call, and empties the meter at 5 calls', () => {
    const race = calm();
    say(race, 'a', '!boost', 'Kane');
    fill(race, 29);
    expect(say(race, 'a', '!nuke', 'Kane').ok).toBe(true); // on cooldown from the boost
    expect(say(race, 'a', '!nuke', 'Kane').ok).toBe(false);
    expect(say(race, 'b', '!nuke', 'Kara').ok).toBe(true);
    expect(say(race, 'b', '!boost', 'Kara').ok).toBe(true); // no cooldown started
    expect(race.feed.slice(-3, -1)).toEqual(['Kane ▸ NUKE 1/5', 'Kara ▸ NUKE 2/5']);
    for (const v of ['c', 'd']) say(race, v, '!nuke');
    expect(race.hype.points).toBe(30);
    say(race, 'e', '!nuke');
    expect(race.feed.at(-1)).toBe('e ▸ NUKE 5/5');
    expect(race.hype.points).toBe(0);
    expect(commandList(race)).not.toContain('!nuke');
    fill(race, 15);
    expect(count(race, 'nukeDetected')).toBe(2);
  });

  it('starts empty each race, with nothing carried over', () => {
    const race = calm();
    fill(race, 30);
    say(race, 'a', '!nuke');
    endRace(race);
    expect(commandList(race)).not.toContain('!nuke');
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino');
    ticks(race, 4 * TICK_HZ);
    expect(race.hype.points).toBe(0);
    expect(say(race, 'a', '!nuke').ok).toBe(false);
    fill(race, 30);
    expect(say(race, 'a', '!nuke').ok).toBe(true);
    expect(race.feed.at(-1)).toBe('a ▸ NUKE 1/5');
  });
});

describe('cheers', () => {
  const cheer = (race: Race, viewerId: string, event: PaidEvent = 'chronosphere') => paid(race, { viewerId, name: viewerId, event, via: 'cheer', reference: `c:${viewerId}` });
  const redeem = (race: Race, viewerId: string) => paid(race, { viewerId, name: viewerId, event: 'chronosphere', via: 'redemption', reference: viewerId });
  const calm = (seed = 1) => {
    const race = racing(seed);
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    ticks(race, 5 * TICK_HZ); // the field spreads out
    race.sounds.length = 0;
    return race;
  };

  it('maps exactly 10, 20 and 50 bits to Desolator, Kirov and Chronosphere, and any other amount to nothing', () => {
    expect([10, 20, 50].map((bits) => cheerEvent(bits))).toEqual(['desolator', 'kirov', 'chronosphere']);
    for (const bits of [1, 9, 11, 19, 21, 49, 51, 100]) expect(cheerEvent(bits)).toBeUndefined();
    expect(new Set(Object.values(CHEER_PRICES)).size).toBe(Object.keys(CHEER_PRICES).length); // each amount means one event
  });

  it('sets off a Chronosphere, never settled', () => {
    const race = calm();
    expect(cheer(race, 'v')).toEqual({ ok: true, reason: 'queued' });
    expect(race.hype.points).toBe(3);
    ticks(race, 3 * TICK_HZ + 1);
    expect(race.feed.at(-1)).toMatch(/^v ▸ CHRONOSPHERE ▸ \S+ ⇄ \S+$/);
    expect(race.settlements).toEqual([]); // never settled
  });

  it('sets off a Desolator or a Kirov too, each ahead of waiting redemptions', () => {
    const race = calm();
    redeem(race, 'r1');
    tickRace(race); // r1 plays
    redeem(race, 'r2');
    expect(cheer(race, 'd', 'desolator')).toEqual({ ok: true, reason: 'queued' });
    expect(cheer(race, 'k', 'kirov')).toEqual({ ok: true, reason: 'queued' });
    expect(race.queue.map((t) => [t.by, t.event])).toEqual([['r1', 'chronosphere'], ['d', 'desolator'], ['k', 'kirov'], ['r2', 'chronosphere']]);
  });

  it('does nothing when Chronosphere is switched off', () => {
    const race = calm();
    race.chaos.delete('chronosphere');
    expect(cheer(race, 'v').ok).toBe(false);
    expect([race.queue, race.carried, race.settlements]).toEqual([[], [], []]);
  });

  it('queues ahead of waiting redemptions in arrival order, behind the one playing', () => {
    const race = calm();
    redeem(race, 'r1');
    tickRace(race); // r1 plays
    redeem(race, 'r2');
    cheer(race, 'c1');
    cheer(race, 'c2');
    expect(race.queue.map((t) => t.by)).toEqual(['r1', 'c1', 'c2', 'r2']);
  });

  it('waits behind a nuke chat sets off, and a later cheer still goes ahead of redemptions', () => {
    const race = calm();
    redeem(race, 'r1');
    tickRace(race); // r1 plays
    redeem(race, 'r2');
    cheer(race, 'c1');
    for (let i = 0; i < 30; i++) say(race, `fan${i}`, '!boost');
    for (const v of ['n1', 'n2', 'n3', 'n4', 'n5']) say(race, v, '!nuke');
    cheer(race, 'c2');
    expect(race.queue.map((t) => `${t.event} ${t.by}`)).toEqual(['chronosphere r1', 'nuke CHAT', 'chronosphere c1', 'chronosphere c2', 'chronosphere r2']);
  });

  it('carries a cheer waiting at race end, or arriving between races, across the join window to fire first after the countdown', () => {
    const race = calm();
    redeem(race, 'r1');
    tickRace(race); // r1 plays
    cheer(race, 'Cleo');
    endRace(race);
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'refunded' }]);
    expect(cheer(race, 'Cy')).toEqual({ ok: true, reason: 'next race' });
    const next = ['CHRONOSPHERE · Cleo · next race', 'CHRONOSPHERE · Cy · next race'];
    expect(eventChips(race).map((c) => c.label)).toEqual(next);
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino', 'Kane');
    expect(eventChips(race).map((c) => c.label)).toEqual(next);
    untilPhase(race, 'racing'); // join window, then 3-2-1, GO
    expect(race.sounds).not.toContain('chronoSelect');
    tickRace(race); // its turn comes on the first race frame
    expect(race.sounds).toContain('chronoSelect');
    expect(eventChips(race)).toEqual([{ label: 'CHRONOSPHERE · Cleo', playing: true }, { label: 'CHRONOSPHERE · Cy', playing: false }]);
    expect(race.hype.points).toBe(0); // the meter was not live when they arrived
    ticks(race, 3 * TICK_HZ);
    expect(race.feed.at(-1)).toMatch(/^Cleo ▸ CHRONOSPHERE ▸ /);
    expect(race.settlements).toHaveLength(1);
  });

  it('tries again 10 s later when its swap has no valid pair, keeping its place ahead of redemptions', () => {
    const race = calm();
    for (const r of race.racers) r.shieldUntil = race.frame + 2; // gone a frame after the cheer's turn
    cheer(race, 'Cleo');
    redeem(race, 'r1');
    tickRace(race);
    const failed = race.frame;
    expect(race.feed.at(-1)).toBe('Cleo ▸ CHRONOSPHERE · retrying');
    tickRace(race); // r1 isn't held up
    expect(eventChips(race)).toEqual([{ label: 'CHRONOSPHERE · r1', playing: true }, { label: 'CHRONOSPHERE · Cleo', playing: false }]);
    redeem(race, 'r2');
    let retried: number | undefined;
    for (let i = 0; i < 20 * TICK_HZ && retried === undefined; i++) {
      race.sounds.length = 0;
      tickRace(race);
      if (race.sounds.includes('chronoSelect')) retried = race.frame;
    }
    expect(race.queue.map((t) => t.by)).toEqual(['Cleo', 'r2']);
    expect(retried! - failed).toBe(1 + 3 * TICK_HZ + 10 * TICK_HZ); // after r1's build-up and the gap, which outlast the 10 s
    ticks(race, 3 * TICK_HZ);
    expect(race.feed.at(-1)).toMatch(/^Cleo ▸ CHRONOSPHERE ▸ /);
    expect(race.settlements).toEqual([{ reference: 'r1', outcome: 'fulfilled' }]);
  });

  it('tries again alone exactly 10 s on, and is carried to the next race if the race ends first', () => {
    const race = calm();
    for (const r of race.racers) r.shieldUntil = race.frame + 10 * TICK_HZ;
    cheer(race, 'Cleo');
    tickRace(race);
    race.sounds.length = 0;
    ticks(race, 10 * TICK_HZ - 1);
    expect(race.sounds).not.toContain('chronoSelect');
    tickRace(race);
    expect(race.sounds).toContain('chronoSelect');
    endRace(race); // during its build-up
    expect(race.queue).toEqual([]);
    expect(eventChips(race).map((c) => c.label)).toEqual(['CHRONOSPHERE · Cleo · next race']);
  });

  it('keeps a carried cheer waiting through a race with Chronosphere switched off', () => {
    const race = calm();
    endRace(race);
    cheer(race, 'Cleo');
    race.chaos.delete('chronosphere');
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino', 'Kane');
    untilPhase(race, 'racing');
    expect([race.queue, eventChips(race).map((c) => c.label)]).toEqual([[], ['CHRONOSPHERE · Cleo · next race']]);
  });

  it('plays an extension cheer with its event switched off, now or carried to the next race', () => {
    const bought = (race: Race, viewerId: string) => paid(race, { viewerId, name: viewerId, event: 'chronosphere', via: 'cheer', reference: '', extension: true });
    const race = calm();
    race.chaos.delete('chronosphere');
    expect(bought(race, 'Cleo')).toEqual({ ok: true, reason: 'queued' });
    expect(cheer(race, 'Chad')).toEqual({ ok: false, reason: 'ignored' }); // a chat cheer still does nothing
    tickRace(race);
    expect(race.sounds).toContain('chronoSelect');
    endRace(race); // during its build-up: carried
    expect(bought(race, 'Cy')).toEqual({ ok: true, reason: 'next race' });
    expect(cheer(race, 'Chad')).toEqual({ ok: false, reason: 'ignored' });
    openJoinWindow(race, { joinSeconds: 1 });
    say(race, 'a', '!rhino', 'Kane');
    untilPhase(race, 'racing');
    expect(race.queue.map((t) => t.by)).toEqual(['Cleo', 'Cy']);
    expect(race.carried).toEqual([]);
    race.sounds.length = 0;
    tickRace(race);
    expect(race.sounds).toContain('chronoSelect');
  });

  it('keeps a carried cheer for a real race, not an editor simulation run by bots alone', () => {
    const race = calm();
    endRace(race);
    cheer(race, 'Cleo');
    simulateRace(race, race.course, 4);
    untilPhase(race, 'racing');
    tickRace(race);
    expect(cheer(race, 'Cy')).toEqual({ ok: true, reason: 'next race' });
    expect([race.queue, eventChips(race).map((c) => c.label)]).toEqual([[], ['CHRONOSPHERE · Cleo · next race', 'CHRONOSPHERE · Cy · next race']]);
  });
});

describe('nuke', () => {
  const redeem = (race: Race, viewerId: string) => paid(race, { viewerId, name: viewerId, event: 'chronosphere', via: 'redemption', reference: viewerId });
  let fans = 0;
  /** Fills the meter and has 5 viewers call `!nuke`. */
  const setOff = (race: Race) => {
    for (let i = 0; i < 30; i++) say(race, `fan${fans++}`, '!boost');
    for (const v of ['n1', 'n2', 'n3', 'n4', 'n5']) say(race, v, '!nuke', v.toUpperCase());
  };
  const calm = (seed = 1) => {
    const race = racing(seed);
    for (const r of race.racers) if (r.bot) r.botNext = Infinity;
    ticks(race, 5 * TICK_HZ); // the field spreads out
    race.sounds.length = 0;
    return race;
  };

  it('takes the next turn on the 5th call, ahead of waiting paid events, behind the one playing', () => {
    const race = calm();
    redeem(race, 'v');
    tickRace(race); // v's Chronosphere plays
    redeem(race, 'w');
    setOff(race);
    expect(race.queue.map((t) => `${t.event} ${t.by}`)).toEqual(['chronosphere v', 'nuke CHAT', 'chronosphere w']);
    expect(race.queue[1]!.callers).toEqual(['N1', 'N2', 'N3', 'N4', 'N5']);
    const idle = calm();
    redeem(idle, 'w');
    setOff(idle);
    expect(idle.queue.map((t) => t.event)).toEqual(['nuke', 'chronosphere']);
    const first = idle.queue[0];
    setOff(idle); // a second nuke waits behind the first
    expect(idle.queue.map((t) => t.event)).toEqual(['nuke', 'nuke', 'chronosphere']);
    expect(idle.queue[0]).toBe(first);
  });

  it('never shortens a longer stun already running', () => {
    const race = calm();
    setOff(race);
    tickRace(race);
    const lands = race.queue[0]!.lands!, burning = race.racers[0]!;
    ticks(race, lands - race.frame - 1);
    burning.stunUntil = race.frame + 20 * TICK_HZ;
    tickRace(race);
    expect(burning.stunUntil).toBe(lands - 1 + 20 * TICK_HZ);
  });

  it('launches with EVA, sounds the siren as the missile falls, and lands on the leading tank 3 s after EVA', () => {
    const race = calm();
    setOff(race);
    race.sounds.length = 0; // the meter's own EVA lines
    const cues: [number, string][] = [];
    for (let i = 0; i < 4 * TICK_HZ; i++) {
      tickRace(race);
      for (const cue of race.sounds.splice(0)) if (cue.startsWith('nuke')) cues.push([race.frame, cue]);
    }
    const launch = cues[0]![0];
    expect(cues).toEqual([[launch, 'nukeLaunch'], [launch + 27, 'nukeSiren'], [launch + 3 * TICK_HZ, 'nukeExplosion']]);
    expect(race.landed?.event).toBe('nuke');
    expect(race.feed.at(-1)).toBe('CHAT ▸ NUKE ▸ all');
    expect(race.settlements).toEqual([]);
  });

  it('stuns every tank for 2 s + progress % × 60 ms + 0–2 s; only a shield up at impact saves it, stun immunity does not', () => {
    const race = calm(4);
    setOff(race);
    tickRace(race); // the turn comes
    const lands = race.queue[0]!.lands!;
    const [shielded, immune, early] = race.racers;
    ticks(race, lands - race.frame - 1);
    shielded!.shieldUntil = race.frame + 2; // up at impact
    immune!.immunityUntil = race.frame + 10 * TICK_HZ;
    early!.shieldUntil = race.frame; // gone by impact
    const pct = new Map(race.racers.map((r) => [r, r.progress / race.course.length * 100]));
    tickRace(race);
    expect(race.frame).toBe(lands);
    expect(shielded!.stunUntil).toBeLessThan(lands);
    const stuns = race.racers.filter((r) => r !== shielded).map((r) => {
      const s = (r.stunUntil - lands) / TICK_HZ, base = 2 + pct.get(r)! * 0.06;
      expect(s).toBeGreaterThanOrEqual(base - 1 / TICK_HZ);
      expect(s).toBeLessThanOrEqual(base + 2 + 1 / TICK_HZ);
      expect(r.tank!.stunnedUntil).toBe(race.field.frame - 1 + r.stunUntil - lands); // set before the field steps that frame
      return r.stunUntil;
    });
    expect(new Set(stuns).size).toBeGreaterThan(stuns.length / 2); // not all at once: frames can coincide
    const again = calm(4);
    setOff(again);
    ticks(again, lands - again.frame - 1);
    again.racers[0]!.shieldUntil = again.frame + 2;
    again.racers[1]!.immunityUntil = again.frame + 10 * TICK_HZ;
    tickRace(again);
    expect(again.racers.slice(1).map((r) => r.stunUntil)).toEqual(stuns); // seeded
  });

  it('sets off at most 2 a race, and the meter is gone after the 2nd', () => {
    const race = calm();
    setOff(race);
    expect(hypeLive(race)).toBe(true);
    setOff(race);
    expect(race.queue.filter((t) => t.event === 'nuke')).toHaveLength(2);
    expect(hypeLive(race)).toBe(false);
    say(race, 'late', '!boost');
    expect(race.hype.points).toBe(0);
    for (let i = 0; i < 30; i++) say(race, `more${i}`, '!boost');
    expect(commandList(race)).not.toContain('!nuke');
    endRace(race);
    openJoinWindow(race, { joinSeconds: 1 });
    expect(hypeLive(race)).toBe(true);
  });

  it('drops a nuke still waiting or in flight when the race ends', () => {
    const race = calm();
    setOff(race);
    tickRace(race); // in flight
    endRace(race);
    expect(race.queue).toEqual([]);
    expect(race.settlements).toEqual([]);
    expect(race.racers.every((r) => r.stunUntil <= race.frame)).toBe(true);
  });
});
