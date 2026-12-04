import { chat, cheerEvent, globalCooldown, paid, RETIRED_REWARDS, rewardOn, REWARDS, type Race, type Reward } from '../race/race.js';

/** A chat source (#101): platform messages in as the race's chat and paid calls, its settlements out, online or not. */
export interface ChatSource {
  /** False while the connection is down: the stream shows the "chat offline" marker. Undefined while the first one is still opening. */
  online(): boolean | undefined;
  close(): void;
  /** The game's channel-point rewards the channel lacks, once the source can tell (#226); undefined until then. */
  missingRewards?(): Reward[] | undefined;
  /** Makes `event`'s reward: Twitch direct creates it at `cost` channel points; with Streamer.bot the operator made it by hand. */
  makeReward?(event: Reward, cost: number): Promise<void>;
  /** Each reward's cost as far as the game knows (#284): Twitch direct's live, Streamer.bot's as last set from the game. */
  rewardCosts?(): Partial<Record<Reward, number>>;
  /** Changes `event`'s reward's cost; rejects if it couldn't be changed or, with Streamer.bot, sent. */
  setRewardCost?(event: Reward, cost: number): Promise<void>;
  /** Twitch direct only: refunds the reward's waiting redemptions, then deletes it, so it counts as missing again. */
  deleteReward?(event: Reward): Promise<void>;
}

/** Streamer.bot's WebSocket server, at its defaults. */
export const STREAMER_BOT_URL = 'ws://127.0.0.1:8080/';
/** The one action the operator imports; every settlement is a `DoAction` on it (docs/streamer-bot-action.md). */
export const SETTLE_ACTION = 'Rhino Race settle';
/** Where unsettled redemptions survive a page reload. */
const PENDING_KEY = 'rhino-streamerbot-redemptions';
/** The game's rewards the operator made in Streamer.bot, as far as the game knows: said so, or one was redeemed. */
// ponytail: never forgets one, so a reward deleted in Streamer.bot later isn't asked for again; ask Streamer.bot for the channel's rewards if that bites.
const MADE_KEY = 'rhino-streamerbot-rewards';
/** Each reward's cost as last set from the game (#284): Streamer.bot sends nothing back, so the game can't read the live one. */
const COSTS_KEY = 'rhino-streamerbot-reward-costs';
/** Seconds before the first reconnect, doubling to the longest. */
export const RETRY = { first: 1, longest: 30 };

/**
 * Unsettled redemptions by ID, kept under `key` across page reloads. Those left from before a reload are refunded, as if
 * still waiting at race end: the race they were for is gone.
 */
export function heldRedemptions<T>(race: Race, key: string) {
  let held = new Map<string, T>();
  try { held = new Map(JSON.parse(localStorage.getItem(key) || '[]')); } catch { /* malformed: nothing to refund */ }
  // ponytail: one whose event landed just before the reload is refunded too (its "fulfilled" never went out); rare, and in the viewer's favour.
  for (const reference of held.keys()) race.settlements.push({ reference, outcome: 'refunded' });
  return { held, save: () => localStorage.setItem(key, JSON.stringify([...held])) };
}

/** The part of a WebSocket the source uses, so tests can stand in for Streamer.bot. */
interface Socket {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

interface User { id?: unknown; name?: unknown }
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 500;

/**
 * Streamer.bot (ADR 0008): chat from Twitch, YouTube and Kick, Twitch redemptions by reward title and cheers by amount.
 * A drop never stops the race: it reconnects with growing waits, and settlements wait in the race until it is back.
 */
export function connectStreamerBot(race: Race, { url = STREAMER_BOT_URL, Socket = WebSocket as new (url: string) => Socket } = {}): ChatSource {
  // Online until the first drop: the first connection is still opening at page load.
  let socket: Socket | undefined, wait = RETRY.first, closed = false, up = true, opened = false, retry: ReturnType<typeof setTimeout> | undefined;
  /** Unsettled redemptions: ID to its reward, which `DoAction` hands back to Streamer.bot. */
  const { held: rewards, save } = heldRedemptions<{ id: string; title: string }>(race, PENDING_KEY);
  const open = () => socket?.readyState === 1;
  const made = (): Reward[] => { try { return JSON.parse(localStorage.getItem(MADE_KEY) ?? '[]') ?? []; } catch { return []; } };
  const rewardCosts = (): Partial<Record<Reward, number>> => { try { return JSON.parse(localStorage.getItem(COSTS_KEY) ?? '{}') ?? {}; } catch { return {}; } };
  const markMade = (event: Reward) => { if (!made().includes(event)) localStorage.setItem(MADE_KEY, JSON.stringify([...made(), event])); };
  /**
   * Whether each made reward is paused on Twitch, as far as this connection told it; unknown ones get told, so a reward a
   * crash left paused is unpaused. The action finds the reward by title: a cooldown from an extension press can come
   * before anyone redeemed it, and only a redemption tells the game its ID (#253).
   */
  let paused: Partial<Record<Reward, boolean>> = {};
  const setPaused = (event: Reward, on: boolean) => {
    paused[event] = on;
    socket!.send(JSON.stringify({ request: 'DoAction', id: `rhino-pause-${event}`, action: { name: SETTLE_ACTION }, args: { reward: REWARDS[event]!.title, outcome: on ? 'paused' : 'unpaused' } }));
  };
  const viewer = (platform: string, user: User | null | undefined) => {
    const id = typeof user?.id === 'number' ? String(user.id) : user?.id;
    return text(id) && text(user!.name) ? { viewerId: `${platform.toLowerCase()}:${id}`, name: user!.name } : undefined;
  };

  const receive = (raw: string) => {
    let message: { event?: { source?: string; type?: string }; data?: Record<string, unknown> };
    try { message = JSON.parse(raw); } catch { return; }
    const { source = '', type = '' } = message.event ?? {}, data = message.data ?? {};
    // An anonymous cheer still spends bits, so it still counts.
    // Chat events carry a `user` object; Streamer.bot 1.0.7's redemptions carry flat `user_id`/`user_name` instead.
    const user = (data.user ?? (data.user_id === undefined ? undefined : { id: data.user_id, name: data.user_name })) as User | undefined;
    const who = viewer(source, user) ?? (source === 'Twitch' && type === 'Cheer' ? { viewerId: 'twitch:anonymous', name: 'Anonymous' } : undefined);
    if (!who) return;
    // Twitch and Kick chat carry `text`, YouTube's `message`.
    if (type === 'ChatMessage' || (source === 'YouTube' && type === 'Message')) {
      const line = data.text ?? data.message;
      if (text(line)) chat(race, { ...who, text: line });
    }
    if (source !== 'Twitch') return; // YouTube and Kick paid events wait for a later ticket
    const cheered = type === 'Cheer' && typeof data.bits === 'number' ? cheerEvent(data.bits) : undefined;
    if (cheered) paid(race, { ...who, event: cheered, via: 'cheer', reference: '' });
    if (type === 'RewardRedemption') {
      const reward = data.reward as { id?: unknown; title?: unknown } | null, id = data.redemptionId ?? data.id;
      if (!text(reward?.title) || !text(id) || !text(reward?.id)) return;
      // By title, lower case: the operator types the titles by hand, so case and outer spaces don't matter (#102).
      const title = reward.title.trim().toLowerCase(), event = (Object.keys(REWARDS) as Reward[]).find((key) => REWARDS[key]!.title.toLowerCase() === title);
      // Streamer.bot made the retired rewards (#184), so only the streamer can delete them; until then they're refunded.
      const retired = RETIRED_REWARDS.some((old) => old.toLowerCase() === title);
      if (!event && !retired) return;
      rewards.set(id, { id: reward.id, title: reward.title });
      save();
      if (event) { markMade(event); paid(race, { ...who, event, via: 'redemption', reference: id }); }
      else race.settlements.push({ reference: id, outcome: 'refunded' });
    }
  };

  const connect = () => {
    const s = socket = new Socket(url);
    s.onopen = () => {
      wait = RETRY.first;
      up = opened = true;
      paused = {}; // a change sent just before a drop may be lost: tell Streamer.bot again
      s.send(JSON.stringify({ request: 'Subscribe', id: 'rhino-subscribe', events: { Twitch: ['ChatMessage', 'RewardRedemption', 'Cheer'], YouTube: ['Message'], Kick: ['ChatMessage'] } }));
    };
    s.onmessage = (e) => receive(e.data);
    s.onclose = () => {
      if (closed || s !== socket) return;
      up = false;
      retry = setTimeout(connect, wait * 1000);
      wait = Math.min(wait * 2, RETRY.longest);
    };
  };

  // Settlements stay in the race while offline and go out once back.
  const drain = setInterval(() => {
    if (!open()) return;
    // Paused while its global cooldown runs in a real race, as Twitch direct does (#251); a redemption that beats it is still refunded.
    for (const event of made().filter((event) => REWARDS[event])) {
      const want = race.phase === 'racing' && !race.trial && rewardOn(race, event) && globalCooldown(race, event) > 0;
      if (paused[event] !== want) setPaused(event, want);
    }
    for (const { reference, outcome } of race.settlements.splice(0)) {
      const reward = rewards.get(reference);
      if (!reward) continue; // another source's, such as the dev panel's
      rewards.delete(reference);
      save();
      socket!.send(JSON.stringify({ request: 'DoAction', id: `rhino-settle-${reference}`, action: { name: SETTLE_ACTION }, args: { redemptionId: reference, rewardId: reward.id, reward: reward.title, outcome } }));
    }
  }, 250);

  // ponytail: best effort; offline then, or a crash, leaves it paused until the next connection unpauses it. Checked
  // again afterwards, for a page back from the bfcache.
  const unpause = () => { if (open()) for (const event of made()) if (paused[event]) setPaused(event, false); };
  globalThis.addEventListener?.('pagehide', unpause);

  connect();
  return {
    online: () => up && !opened ? undefined : up,
    close() {
      unpause();
      globalThis.removeEventListener?.('pagehide', unpause);
      closed = true; clearTimeout(retry); clearInterval(drain); socket?.close();
    },
    // Streamer.bot can't list the channel's rewards: one is missing until the operator says they made it or it is redeemed.
    missingRewards: () => opened ? (Object.keys(REWARDS) as Reward[]).filter((event) => !made().includes(event)) : undefined,
    makeReward: async (event) => markMade(event),
    rewardCosts,
    async setRewardCost(event, cost) {
      if (!open()) throw new Error("Streamer.bot isn't connected: start it, then try again.");
      // An action imported before #284 logs the unknown outcome and changes nothing.
      socket!.send(JSON.stringify({ request: 'DoAction', id: `rhino-cost-${event}`, action: { name: SETTLE_ACTION }, args: { reward: REWARDS[event]!.title, outcome: 'cost', cost } }));
      localStorage.setItem(COSTS_KEY, JSON.stringify({ ...rewardCosts(), [event]: cost }));
    },
  };
}
