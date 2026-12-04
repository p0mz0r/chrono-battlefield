import type { Snapshot } from '../src/chat/gameLink.js';
import { CHEER_PRICES, cooldownAfter, isReward, MAX_TANKS, PAID_TITLES, type ChatResult, type CheerEvent, type PaidEvent, type Reward } from '../src/race/race.js';

/** Milliseconds without a snapshot before the rail draws nothing: the game re-sends every 5 s, so two missed means it's gone. */
const SILENCE = 10_000;
/** Milliseconds the personal tiles flash gold as they come back from the cooldown ring. */
const FLASH = 600;
/** Milliseconds a failed press stays on the rail. */
const FAILURE_SHOWS = 8000;
/** Reasons the backend or the press itself gives, not the game: shown as they are, not as the button's failure. */
const BACKEND_REASONS = ['Game offline', 'No answer', "Twitch didn't answer"];

/** A button the rail can show, by the bare chat command it sends. */
export type Action = 'rhino' | Personal | 'nuke';
/**
 * The tiles the cooldown ring answers: the five personal interactions and the free Magnetron (#226). The Tesla and the
 * Magnetron are held to their own global cooldown (#251), the rest to the viewer's.
 */
export type Personal = 'shield' | 'v3' | 'boost' | 'missile' | 'tesla' | 'magnetron';
/** Each button's icon and label, as in the #171 prototype. */
export const TILES: Record<Action, [icon: string, label: string]> = {
  rhino: ['', 'JOIN'], shield: ['⛨', 'Shield'], v3: ['⇉', 'V3'], boost: ['»', 'Boost'], missile: ['➶', 'Missile'], tesla: ['ϟ', 'Tesla'], magnetron: ['∩', 'Magnetron'], nuke: ['☢', 'NUKE'],
};

/** The last snapshot the extension heard and when (ms); `since`: when it first heard the race now on (ms). */
export interface Heard { snapshot: Snapshot; at: number; since: number }
/** The answer to the viewer's last press and when it came (ms). */
export interface Reply { action: Action | PaidEvent; result: ChatResult; at: number }
/** The answer to the viewer's last press of a personal tile: the cooldown ring's only source. */
export type PersonalReply = Reply & { action: Personal };

/**
 * A cooldown: the tiles it holds fold into a ring for `left` of `total` ms. `used`: what started it, unknown when a press
 * bounced off a cooldown started elsewhere. `reward`: a reward's global cooldown (#251), which holds that tile alone;
 * without it, the viewer's own, which holds every personal tile.
 */
export interface Cooldown { used?: Personal; reward?: Reward; left: number; total: number }

/**
 * What the rail (and the phone view) draws. `shared`: the viewer has shared their Twitch identity, so their first press
 * needs no prompt from Twitch. `failure`: why their last press failed, under the top tile for a few seconds.
 */
export type Rail =
  | { state: 'none' }
  | { state: 'between' }
  | { state: 'join'; countdown: number; field: number; max: number; shared: boolean; join: boolean; failure?: string; naval?: true }
  /**
   * `me`: the viewer's own tank; `ownTank`: Shield, V3 and Boost for it; `randomTank`: Missile, Tesla, plus Boost without a tank still racing; `nuke`: while armed;
   * `cooldown`: the ring the personal tiles fold into; `back`: the ring has just closed, so the tiles flash as they return;
   * `magnetron`: the free Magnetron, folding into the ring too; `bits`: the big events for Bits. `naval` (join and race states): a
   * naval course, so the words say "ship" where they would say "tank".
   */
  | { state: 'race'; field: number; me?: Snapshot['racers'][number]; shared: boolean; ownTank: Action[]; randomTank: Action[]; nuke: boolean; failure?: string; cooldown?: Cooldown; back: boolean; magnetron: boolean; bits: CheerEvent[]; naval?: true };

/** Why `reply`'s press failed, as the rail words it ("Tesla failed: cooldown 12 s"), while it still shows. */
function failure(reply: Reply | undefined, now: number) {
  if (!reply || reply.result.ok || now - reply.at >= FAILURE_SHOWS) return undefined;
  const { action, result: { reason } } = reply, label = Object.hasOwn(TILES, action) ? TILES[action as Action][1] : PAID_TITLES[action as PaidEvent] ?? 'Bits';
  if (BACKEND_REASONS.includes(reason)) return reason;
  return reason === 'ignored' ? `${label} failed` : `${label} failed: ${reason}`;
}

const racing = (s: Snapshot) => s.phase === 'countdown' || s.phase === 'racing';

/**
 * What the extension knows after hearing `snapshot` at `at` (ms), from what it heard before. A race starts over at any
 * phase outside it; an offline snapshot (no phase) mid-race doesn't end it.
 */
export function hear(prev: Heard | undefined, snapshot: Snapshot, at: number): Heard {
  return { snapshot, at, since: !prev || (snapshot.phase && !racing(snapshot)) ? at : prev.since };
}

/**
 * The cooldown a reply started, `left` negative once it has run out. Real seconds, paused race or not: a press after the
 * ring closes too soon bounces again with what is really left. None once a new race is on (`since`), as the game clears
 * every cooldown when a join window opens.
 */
function cooldownRun(reply: PersonalReply | undefined, since: number, now: number): Cooldown | undefined {
  if (!reply || reply.at < since) return;
  const { action, result } = reply, total = 1000 * cooldownAfter(action, result);
  return total ? { used: result.ok ? action : undefined, ...isReward(action) && { reward: action }, left: reply.at + total - now, total } : undefined;
}

const OWN_TANK: Personal[] = ['shield', 'v3', 'boost'], RANDOM_TANK: Personal[] = ['boost', 'missile', 'tesla'];
/** Whether `reply` answers a personal tile: the cooldown ring's only source. */
export const isPersonal = (reply: Reply): reply is PersonalReply => [...OWN_TANK, ...RANDOM_TANK, 'magnetron'].includes(reply.action);
/** The Bits catalog (#191), cheapest first: one SKU per big event, named as the event. The Nuke is never sold. */
export const BITS = (Object.keys(CHEER_PRICES) as CheerEvent[]).sort((a, b) => CHEER_PRICES[a] - CHEER_PRICES[b]);

/**
 * What to draw now (#187, seam 6) from the last snapshot heard, the viewer's Twitch user ID (null until they share
 * identity), the answer to their last press, the clock, and the answer to their last personal press: the cooldown ring's
 * only source, as no snapshot or whisper carries the viewer's cooldown, and whether the channel takes Bits
 * (`isBitsEnabled`). Nothing when there's no snapshot, the rail is hidden (trial
 * race, game link offline) or the game has gone quiet.
 */
export function rail(heard: Heard | undefined, viewer: string | null, reply: Reply | undefined, now: number, personal?: PersonalReply, bitsEnabled = false): Rail {
  const s = heard?.snapshot;
  if (!s?.show || now - heard!.at >= SILENCE) return { state: 'none' };
  const me = viewer === null ? undefined : s.racers.find((r) => r.id === viewer), shared = viewer !== null, naval = s.naval ? { naval: true as const } : {};
  switch (s.phase) {
    case 'idle': case 'results': case 'cancelled': return { state: 'between' };
    case 'join': return { state: 'join', countdown: s.countdown, field: s.field, max: MAX_TANKS, shared, join: !me, failure: failure(reply, now), ...naval };
  }
  // Interactions only work once racing (`chat()` ignores them before); the place shows from the countdown.
  const run = s.phase === 'racing' ? cooldownRun(personal, heard!.since, now) : undefined;
  const cooldown = run && run.left > 0 ? run : undefined;
  const held = (a: Action) => !!cooldown && (!cooldown.reward || cooldown.reward === a);
  const on = (a: Action) => s.phase === 'racing' && s.interactions.includes(a) && !held(a);
  return { state: 'race', field: s.field, me, shared, ownTank: me && !me.finished ? OWN_TANK.filter(on) : [],
    randomTank: RANDOM_TANK.filter((a) => on(a) && !(me && !me.finished && a === 'boost')), nuke: s.phase === 'racing' && s.armed, failure: failure(reply, now),
    magnetron: !held('magnetron') && s.phase === 'racing' && s.paid.includes('magnetron'),
    // Bits never wait for the cooldown (#187).
    bits: bitsEnabled && s.phase === 'racing' ? BITS.filter((e) => s.paid.includes(e)) : [],
    ...cooldown && { cooldown }, ...naval, back: !!run && run.left <= 0 && -run.left < FLASH };
}
