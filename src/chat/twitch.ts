import { chat, cheerEvent, globalCooldown, paid, RETIRED_REWARDS, rewardOn, REWARDS, type Race, type Reward } from '../race/race.js';
import { heldRedemptions, RETRY, type ChatSource } from './streamerBot.js';
import { HelixError, REWARDS_KEY, TWITCH_CLIENT_ID, twitchSession, type Fetch } from './twitchLogin.js';

/** Where unsettled redemptions (ID to reward ID) survive a page reload. */
const PENDING_KEY = 'rhino-twitch-redemptions';
const HELIX = 'https://api.twitch.tv/helix';
export const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws';
/** Seconds past the keepalive before a silent connection counts as gone, so a late keepalive doesn't drop it. */
const KEEPALIVE_SLACK = 2;
/** The part of a WebSocket the source uses, so tests can stand in for EventSub. */
interface Socket {
  onmessage: ((e: { data: string }) => void) | null;
  onclose: (() => void) | null;
  close(): void;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 500;
const storedRewards = (): Partial<Record<Reward, string>> => { try { return JSON.parse(localStorage.getItem(REWARDS_KEY) ?? '{}') ?? {}; } catch { return {}; } };

/** Titles of the game's rewards it has no ID for: not made yet, or Twitch refused (a reward of that title it didn't make). */
export const missingRewards = () => (Object.keys(REWARDS) as Reward[]).filter((event) => !storedRewards()[event]).map((event) => REWARDS[event]!.title);

/**
 * Twitch direct (ADR 0008): chat, redemptions of the game's own rewards and cheers over EventSub, for the logged-in
 * streamer's channel. Finds the rewards it made before and removes its retired ones; one it is missing it creates once
 * the operator names its price (#226), so it may refund them.
 */
export function connectTwitch(race: Race, { fetch = globalThis.fetch as Fetch, Socket = WebSocket as new (url: string) => Socket, account = twitchSession({ fetch }) } = {}): ChatSource {
  // Online until the first drop: the first connection is still opening at page load.
  let socket: Socket | undefined, wait = RETRY.first, closed = false, up = true, opened = false, retry: ReturnType<typeof setTimeout> | undefined;
  if (!account) return { online: () => false, close() {} };
  account.loggedOut.add(() => { up = false; stop(); });
  const { login, refresh, close: closeLogin } = account, broadcaster_id = login.userId;

  /** A Helix request; `keepalive` lets it outlive the page, so it skips the 401 retry it couldn't wait for. */
  const api = async (method: string, path: string, query: Record<string, string> | string[][], body?: unknown, { retried = false, keepalive = false } = {}): Promise<any> => {
    const reply = await fetch(`${HELIX}/${path}?${new URLSearchParams(query)}`, {
      method, keepalive, headers: { Authorization: `Bearer ${login.access}`, 'Client-Id': TWITCH_CLIENT_ID, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (reply.status === 401 && !retried && !keepalive) return refresh().then(() => api(method, path, query, body, { retried: true }));
    if (!reply.ok) throw new HelixError(reply.status);
    return reply.status === 204 ? undefined : (await reply.json()).data; // a delete answers with no body
  };

  const rewards = storedRewards();
  /** Whether the game has listed the channel's rewards since this start: until then it can't say which are missing. */
  let listed = false;
  /**
   * Refunds and deletes the game's retired rewards (#184), then finds the rewards it made before by title. Rewards it
   * didn't make are never listed, so never touched.
   */
  /** Each reward's live cost on Twitch, as last listed or changed. */
  const costs: Partial<Record<Reward, number>> = {};
  /** Refunds a reward's waiting redemptions, then deletes it (#184, #284). */
  const refundAndDelete = async (reward_id: string) => {
    // Refund first: deleting a reward marks its waiting redemptions fulfilled, and the viewers' points would be lost.
    const waiting = () => api('GET', 'channel_points/custom_rewards/redemptions', { broadcaster_id, reward_id, status: 'UNFULFILLED', first: '50' });
    for (let page: { id: string }[]; (page = (await waiting()) ?? []).length;) {
      await api('PATCH', 'channel_points/custom_rewards/redemptions', [['broadcaster_id', broadcaster_id], ['reward_id', reward_id], ...page.map(({ id }) => ['id', id])], { status: 'CANCELED' });
    }
    await api('DELETE', 'channel_points/custom_rewards', { broadcaster_id, id: reward_id });
  };
  const ensureRewards = async () => {
    const mine: { id: string; title: string; cost: number }[] = (await api('GET', 'channel_points/custom_rewards', { broadcaster_id, only_manageable_rewards: 'true' })) ?? [];
    for (const { id } of mine.filter((reward) => RETIRED_REWARDS.includes(reward.title))) await refundAndDelete(id);
    // A stored ID whose reward is gone (deleted on Twitch) is forgotten, so the game asks to make it again.
    for (const event of Object.keys(REWARDS) as Reward[]) {
      const found = mine.find((reward) => reward.id === rewards[event] || reward.title === REWARDS[event]!.title);
      rewards[event] = found?.id;
      costs[event] = found?.cost;
    }
    localStorage.setItem(REWARDS_KEY, JSON.stringify(rewards));
    listed = true;
  };

  /** Whether Twitch shows each reward, and pauses it, as far as the game knows; missing when unknown or a change failed. */
  const shown: Partial<Record<Reward, { is_enabled: boolean; is_paused: boolean }>> = {};
  /** The phase the rewards were last checked for, trial or not, and which global cooldowns ran. */
  let checkedFor: string | undefined;
  const phaseKey = () => race.phase + race.trial + (Object.keys(REWARDS) as Reward[]).map((event) => globalCooldown(race, event) > 0);
  /** When to try again after Twitch failed a change, and the wait after that one: doubling while it keeps failing. */
  let retryAt = Infinity, retryWait = RETRY.first;
  /**
   * Viewers see the game's rewards only while a real race runs, and never one switched off in race setup (#227); a shown
   * one is paused while its global cooldown runs (#251). Checked on each phase change and cooldown start or end, and a
   * change Twitch failed is tried again after a growing wait. Disabling leaves redemptions already waiting; the race-end
   * refund settles those, and a redemption that beats the pause is refunded by the race.
   */
  const showRewards = (keepalive = false) => {
    const want = (event: Reward) => {
      const is_enabled = !keepalive && race.phase === 'racing' && !race.trial && rewardOn(race, event);
      return { is_enabled, is_paused: is_enabled && globalCooldown(race, event) > 0 };
    };
    const changed = (event: Reward) => { const { is_enabled, is_paused } = want(event); return shown[event]?.is_enabled !== is_enabled || shown[event]?.is_paused !== is_paused; };
    return Promise.all((Object.keys(rewards) as Reward[]).filter((event) => rewards[event] && changed(event)).map((event) => {
      const state = shown[event] = want(event);
      return api('PATCH', 'channel_points/custom_rewards', { broadcaster_id, id: rewards[event]! }, state, { keepalive }).then(() => true, () => { delete shown[event]; return false; });
    })).then((done) => {
      if (done.every(Boolean)) { retryWait = RETRY.first; return; }
      retryAt = Date.now() + retryWait * 1000;
      retryWait = Math.min(retryWait * 2, RETRY.longest);
    });
  };
  // Subscribing to redemptions waits for this, so none of a retired reward's comes in while it is being refunded. A
  // network failure leaves them for the next load. Hidden on start too, in case a crash left them showing.
  let rewardsKnown = false;
  const ready = account.validated.then(() => ensureRewards().catch(() => {})).then(() => { rewardsKnown = true; checkedFor = phaseKey(); return showRewards(); }).catch(() => {});
  // ponytail: best effort; a crash or a dropped request leaves them showing until the next start. The launcher could
  // hide them on window close if that gap ever matters. Checked again afterwards, for a page back from the bfcache.
  const hide = () => { checkedFor = undefined; return showRewards(true); };
  globalThis.addEventListener?.('pagehide', hide);

  /** Unsettled redemptions: ID to its reward's ID, which the status update needs. */
  const { held: pending, save } = heldRedemptions<string>(race, PENDING_KEY);

  const subscribe = async (session_id: string) => {
    await ready;
    const condition = { broadcaster_user_id: broadcaster_id };
    for (const [type, extra] of [['channel.chat.message', { user_id: broadcaster_id }], ['channel.channel_points_custom_reward_redemption.add'], ['channel.cheer']] as const) {
      await api('POST', 'eventsub/subscriptions', {}, { type, version: '1', condition: { ...condition, ...extra }, transport: { method: 'websocket', session_id } });
    }
  };

  const notified = (type: string, e: Record<string, any>) => {
    if (type === 'channel.chat.message' && text(e.chatter_user_id) && text(e.chatter_user_name) && text(e.message?.text)) {
      chat(race, { viewerId: `twitch:${e.chatter_user_id}`, name: e.chatter_user_name, text: e.message.text });
    }
    // An anonymous cheer still spends bits, so it still counts.
    const cheered = type === 'channel.cheer' && typeof e.bits === 'number' ? cheerEvent(e.bits) : undefined;
    if (cheered) {
      const who = !e.is_anonymous && text(e.user_id) && text(e.user_name) ? { viewerId: `twitch:${e.user_id}`, name: e.user_name } : { viewerId: 'twitch:anonymous', name: 'Anonymous' };
      paid(race, { ...who, event: cheered, via: 'cheer', reference: '' });
    }
    if (type === 'channel.channel_points_custom_reward_redemption.add' && text(e.id) && text(e.user_id) && text(e.user_name)) {
      // By ID, not title: only the game's own rewards can be refunded.
      const event = (Object.keys(rewards) as Reward[]).find((key) => rewards[key] === e.reward?.id);
      if (!event) return;
      pending.set(e.id, e.reward.id);
      save();
      paid(race, { viewerId: `twitch:${e.user_id}`, name: e.user_name, event, via: 'redemption', reference: e.id });
    }
  };

  type Message = { metadata?: { message_type?: string; subscription_type?: string }; payload?: { session?: { id?: string; keepalive_timeout_seconds?: number; reconnect_url?: string }; event?: Record<string, unknown> } };

  /** A connection to `url`; `moving` when it replaces the live one at Twitch's request, which keeps its subscriptions. */
  const connect = (url = EVENTSUB_URL, moving = false) => {
    const s = new Socket(url);
    if (!moving) socket = s;
    let quiet: ReturnType<typeof setTimeout> | undefined, keepalive = 10;
    s.onmessage = (e) => {
      let message: Message;
      try { message = JSON.parse(e.data); } catch { return; }
      const { message_type, subscription_type = '' } = message.metadata ?? {}, { session, event } = message.payload ?? {};
      if (message_type === 'session_welcome' && session?.id) {
        keepalive = session.keepalive_timeout_seconds ?? keepalive;
        wait = RETRY.first;
        up = opened = true;
        if (moving) { const old = socket; socket = s; old?.close(); } else subscribe(session.id).catch(() => s.close()); // deaf without it: drop, and try again after the wait
      }
      if (message_type === 'session_reconnect' && session?.reconnect_url) connect(session.reconnect_url, true);
      if (message_type === 'notification' && event) notified(subscription_type, event);
      // Twitch sends something within the keepalive while the connection lives; silence means it is gone.
      clearTimeout(quiet);
      quiet = setTimeout(() => s.close(), (keepalive + KEEPALIVE_SLACK) * 1000);
    };
    s.onclose = () => {
      clearTimeout(quiet);
      if (closed || s !== socket) return;
      up = false;
      retry = setTimeout(connect, wait * 1000);
      wait = Math.min(wait * 2, RETRY.longest);
    };
  };

  // Settlements stay in the race while offline and go out once back.
  const drain = setInterval(() => {
    if (rewardsKnown && (checkedFor !== phaseKey() || Date.now() >= retryAt)) { checkedFor = phaseKey(); retryAt = Infinity; showRewards(); }
    if (!up) return;
    for (const settlement of race.settlements.splice(0)) {
      const { reference, outcome } = settlement, reward_id = pending.get(reference);
      if (!reward_id) continue; // another source's, such as the dev panel's
      pending.delete(reference);
      save();
      api('PATCH', 'channel_points/custom_rewards/redemptions', { broadcaster_id, reward_id, id: reference }, { status: outcome === 'fulfilled' ? 'FULFILLED' : 'CANCELED' })
        .catch((err: unknown) => {
          // Down or busy: try again. Refused (already settled, reward deleted): drop it.
          // ponytail: retries every drain while Twitch is down; back off if a long outage ever floods it.
          if (err instanceof HelixError && err.status < 500 && err.status !== 429) return;
          pending.set(reference, reward_id);
          save();
          race.settlements.push(settlement);
        });
    }
  }, 250);

  function stop() { closed = true; globalThis.removeEventListener?.('pagehide', hide); clearTimeout(retry); clearInterval(drain); closeLogin(); socket?.close(); }

  connect();
  return {
    online: () => up && !opened ? undefined : up, close: () => { hide(); stop(); }, // logged out, the token can't hide them
    missingRewards: () => listed ? (Object.keys(REWARDS) as Reward[]).filter((event) => !rewards[event]) : undefined,
    async makeReward(event, cost) {
      const { title, prompt } = REWARDS[event]!;
      // Made hidden, between races: the phase check shows it while a real race runs (#227).
      const [made] = await api('POST', 'channel_points/custom_rewards', { broadcaster_id }, { title, prompt, cost, is_enabled: false });
      rewards[event] = made.id;
      costs[event] = made.cost;
      shown[event] = { is_enabled: false, is_paused: false };
      localStorage.setItem(REWARDS_KEY, JSON.stringify(rewards));
    },
    async deleteReward(event) {
      await refundAndDelete(rewards[event]!);
      delete rewards[event];
      delete costs[event];
      delete shown[event];
      localStorage.setItem(REWARDS_KEY, JSON.stringify(rewards));
    },
    rewardCosts: () => Object.fromEntries((Object.keys(REWARDS) as Reward[]).filter((event) => rewards[event] && costs[event] !== undefined).map((event) => [event, costs[event]])),
    async setRewardCost(event, cost) {
      costs[event] = (await api('PATCH', 'channel_points/custom_rewards', { broadcaster_id, id: rewards[event]! }, { cost }))[0].cost;
    },
  };
}
