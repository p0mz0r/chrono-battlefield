import { GAME_LINK_URL } from '../src/chat/gameLink.js';
import { CHEER_PRICES, PAID_TITLES, type ChatResult, type CheerEvent } from '../src/race/race.js';
import { hear, isPersonal, rail, TILES, type Action, type Cooldown, type Heard, type PersonalReply, type Rail, type Reply } from './rail.js';

/** The parts of Twitch's extension helper the rail uses. */
declare const Twitch: { ext: {
  viewer: { id: string | null };
  actions: { requestIdShare(): void };
  onAuthorized(callback: (auth: { token: string }) => void): void;
  listen(target: 'broadcast', callback: (target: string, contentType: string, message: string) => void): void;
  features: { isBitsEnabled: boolean; onChanged(callback: (changed: string[]) => void): void };
  bits: {
    useBits(sku: string): void;
    /** Every viewer's page hears every purchase; `initiator` says whether this viewer made it. */
    onTransactionComplete(callback: (t: { initiator: string; transactionReceipt: string; product: { sku: string } }) => void): void;
  };
} };

/** The backend's press route, beside the game's link; it must be on the extension's URL fetching allowlist (#202). */
const PRESS_URL = GAME_LINK_URL.replace(/^wss:/, 'https:').replace(/\/game$/, '/press');
/** Its purchase route: the signed receipt, checked there before the game plays it. */
const BITS_URL = PRESS_URL.replace(/\/press$/, '/bits');
/** Milliseconds a press waits before "No answer": the backend's own 3 s wait for the game, plus naming the viewer. */
const PRESS_WAIT = 6000;

/** For a viewer who hasn't shared identity: what their first press makes Twitch ask. */
const share = (verb: string) => `<p>${verb} shares your Twitch name with Rhino Race. Twitch asks once.</p>`;
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const tile = (a: Action, back = false) => `<button type="button" class="${a}${back ? ' back' : ''}" data-action="${a}">${TILES[a][0] ? `<i>${TILES[a][0]}</i>` : ''}${TILES[a][1]}</button>`;
/** `back`: the tiles flash gold as they return from the cooldown ring. */
const tiles = (actions: Action[], back: boolean) => actions.map((a) => tile(a, back)).join('');
const caption = (c: Cooldown) => c.used ? [TILES[c.used][1], 'used'] : c.reward ? [TILES[c.reward][1], 'cooldown'] : ['Cooldown'];
const seconds = (c: Cooldown) => Math.ceil(c.left / 1000);
/** The cooldown ring, closing clockwise: a CSS animation started as far in as the cooldown has run. */
const ring = (c: Cooldown) => `<div class="cdslot"><div class="ring" style="animation-duration:${c.total}ms;animation-delay:${c.left - c.total}ms">`
  + `<b>${seconds(c)}</b></div>${caption(c).join('<br>')}</div>`;
/** A failed press, under the top tile. */
const fail = (failure: string | undefined) => failure ? `<div class="fail">${escape(failure)}</div>` : '';
/** A big event for Bits: the event and its price, the SKU in `data-bits`. Never "cheer", "buy" or "spend" (#187). */
const bitsTile = (e: CheerEvent) => `<button type="button" class="bits" data-bits="${e}">${PAID_TITLES[e]}<small>${CHEER_PRICES[e]} Bits</small></button>`;
const labels = (actions: Action[]) => actions.map((a) => `${TILES[a][0]} ${TILES[a][1]}`).join(', ');
/** A house colour from the snapshot, only if it is one: it lands in a style attribute. */
const colour = (css: string) => /^#[0-9a-f]{6}$/i.test(css) ? css : '#fff';

/** What a racer drives: a ship on a naval course, else a tank. */
const vessel = (r: Rail) => 'naval' in r && r.naval ? 'ship' : 'tank';

/** The rail as HTML: the strip and its hover card, or nothing. */
function html(r: Rail): string {
  if (r.state === 'none') return '';
  const craft = vessel(r);
  let strip: string, card: string;
  if (r.state === 'between') {
    strip = '<div class="tile"><b>RHINO</b><br><small>next race soon</small></div>';
    card = '<h3>Rhino Race</h3><p>The next race opens here.</p>';
  } else if (r.state === 'join') {
    strip = `<div class="tile"><big class="countdown">${r.countdown}</big><small>${r.field} of ${r.max}</small></div>${fail(r.failure)}${r.join ? tile('rhino') : ''}`;
    card = `<h3>Join window · ${r.countdown} s</h3><p>${r.field} of ${r.max} racers.</p>`
      + (!r.join ? `<p>You have a ${craft} in this race.</p>` : r.shared ? `<p>JOIN gets you a ${craft} in this race.</p>` : share('Joining'));
  } else {
    const { me, ownTank, randomTank, cooldown, bits } = r, progress = me?.finished ? 'finished' : `${me?.progress}%`;
    const place = me && `<big style="color:${colour(me.colour)}">P${me.place}</big>`;
    strip = (place ? `<div class="tile">${place}<small>${progress}</small></div>` : '<div class="tile"><b>RACE</b><br><small>on</small></div>')
      + fail(r.failure) + (r.nuke ? tile('nuke') : '')
      + (cooldown ? ring(cooldown) : '')
      + tiles(ownTank, r.back) + (ownTank.length && randomTank.length ? '<div class="sep"></div>' : '') + tiles(randomTank, r.back)
      + (r.magnetron ? `<div class="sep"></div>${tile('magnetron', r.back)}` : '')
      + (bits.length ? '<div class="sep"></div>' : '') + bits.map(bitsTile).join('');
    card = `<h3>${place ? `${place} of ${r.field} · ${progress}` : 'Race on'}</h3>`
      + (r.nuke ? '<p>☢ Nuke: the hype meter is armed.</p>' : '')
      + (cooldown ? `<p class="cd">${caption(cooldown).join(' ')} · next in ${seconds(cooldown)} s</p>` : '')
      + (ownTank.length ? `<p>${labels(ownTank)}: your own ${craft}.</p>` : '') + (randomTank.length ? `<p>${labels(randomTank)}: a random ${craft}.</p>` : '')
      + (r.magnetron ? `<p>${labels(['magnetron'])}: free, pulls a ${craft} from the front half back through the air.</p>` : '')
      + (bits.length ? `<p>${bits.map((e) => `${PAID_TITLES[e]} ${CHEER_PRICES[e]}`).join(', ')} Bits: a big event for the whole race.</p>` : '')
      + (!r.shared && (r.nuke || randomTank.length || r.magnetron) ? share('Pressing') : '');
  }
  return `<div class="strip">${strip}</div><div class="card">${card}</div>`;
}

/** The idle line: the phone view is never blank. */
const idle = (line: string) => `<p class="idle">${line}</p>`;
/** A labelled group of buttons in the phone view, or nothing when it has none. */
const group = (title: string, buttons: string) => buttons && `<section><h4>${title}</h4><div class="row">${buttons}</div></section>`;

/** The phone view (#201): the rail's state as a stack of place card, failure line and grouped buttons. */
function stack(r: Rail): string {
  const craft = vessel(r);
  if (r.state === 'none') return idle("Rhino Race isn't running on this stream right now.");
  if (r.state === 'between') return idle('The next race opens here.');
  if (r.state === 'join') {
    return `<div class="place"><big class="countdown">${r.countdown}</big><span><b>Join window</b><br>${r.field} of ${r.max} racers</span></div>${fail(r.failure)}`
      + (!r.join ? `<p>You have a ${craft} in this race.</p>` : (r.shared ? '' : share('Joining')) + `<div class="row">${tile('rhino')}</div>`);
  }
  const { me, ownTank, randomTank, cooldown } = r;
  const place = me ? `<big style="color:${colour(me.colour)}">P${me.place}</big><span><b>of ${r.field}</b><br>${me.finished ? 'finished' : `${me.progress}%`}</span>`
    : `<big>RACE</big><span><b>on</b><br>${r.field} ${craft}s</span>`;
  return `<div class="place">${place}</div>${fail(r.failure)}`
    + (cooldown ? `<div class="cooldown">${ring(cooldown)}<p>${cooldown.reward ? `${TILES[cooldown.reward][1]} is back for everyone` : 'Boost, Missile, Tesla, Magnetron, Shield and V3 are back'} when the ring closes.</p></div>` : '')
    + group(`Your ${craft}`, tiles(ownTank, r.back)) + group(`A random ${craft}`, tiles([...randomTank, ...r.magnetron ? ['magnetron' as const] : []], r.back))
    + group('Big events', (r.nuke ? tile('nuke') : '') + r.bits.map(bitsTile).join(''))
    + (!r.shared && (r.nuke || randomTank.length || r.magnetron) ? share('Pressing') : '');
}

const root = document.getElementById('rail')!;
/** Twitch opens the same page in its phone app with `platform=mobile`. */
const mobile = new URLSearchParams(location.search).get('platform') === 'mobile';
root.className = mobile ? 'mobile' : 'ext';
const render = mobile ? stack : html;
let heard: Heard | undefined, reply: Reply | undefined, token = '', drawn = '';
/** The answer to the last personal press, even one a newer press overtook: the cooldown ring's only source. */
let personal: PersonalReply | undefined;
/** A press made before the viewer shared identity: sent once Twitch's prompt shares it, dropped if they decline. */
let awaitingShare: Action | undefined;
/** Presses made so far: only the latest one's answer shows. */
let presses = 0;
const NO_ANSWER: ChatResult = { ok: false, reason: 'No answer' };
function draw() {
  const next = render(rail(heard, Twitch.ext.viewer.id, reply, Date.now(), personal, Twitch.ext.features.isBitsEnabled));
  if (next === drawn) return;
  // Kept across a redraw, so a scrolled rail on a short player stays where the viewer left it.
  const scrolled = root.querySelector('.strip')?.scrollTop ?? 0;
  root.innerHTML = drawn = next;
  root.querySelector('.strip')?.scrollTo(0, scrolled);
}

/** A button press: the bare chat command to the backend, which answers with what the game did. Never retried. */
async function press(action: Action) {
  // The game knows a viewer by their Twitch user ID, which Twitch hands over only once they share it.
  const askToShare = () => { awaitingShare = action; Twitch.ext.actions.requestIdShare(); };
  if (Twitch.ext.viewer.id === null) return askToShare();
  const mine = ++presses, result = await send(PRESS_URL, { command: `!${action}` });
  // The backend sees no shared identity: the viewer took it back.
  if (!result) return askToShare();
  answered(mine, action, result);
}
/** `body` to the backend's `url` as this viewer: what the game did, why the backend refused it, "No answer", or undefined on a 403 (no shared identity). */
async function send(url: string, body: object): Promise<ChatResult | undefined> {
  try {
    const answer = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(PRESS_WAIT) });
    if (answer.status === 403) return undefined;
    // A refusal says why, in the game's own shape: it never reached the game.
    return await answer.json();
  } catch { /* no reply in time, or none at all */ }
  return NO_ANSWER;
}
/** The answer to a press or purchase: the cooldown ring hears every personal one, the rail only the latest. */
function answered(mine: number, action: Reply['action'], result: ChatResult) {
  const reply_ = { action, result, at: Date.now() };
  if (isPersonal(reply_)) personal = reply_;
  if (mine === presses) reply = reply_;
  draw();
}
root.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('[data-action], [data-bits]');
  if (button?.dataset.action) void press(button.dataset.action as Action);
  // Twitch runs the purchase; its receipt comes back through `onTransactionComplete`.
  if (button?.dataset.bits) Twitch.ext.bits.useBits(button.dataset.bits);
});
// A purchase this viewer made: the signed receipt to the backend, once. Lost if the game is offline (#173).
Twitch.ext.bits.onTransactionComplete(async (t) => {
  // Twitch's docs say `current_user`; some helper versions have sent it upper case.
  if (t.initiator.toLowerCase() !== 'current_user') return;
  const mine = ++presses;
  answered(mine, t.product.sku as CheerEvent, await send(BITS_URL, { receipt: t.transactionReceipt }) ?? NO_ANSWER);
});
Twitch.ext.features.onChanged(draw);

// Twitch authorizes again once the viewer shares identity, and whenever it renews the token.
Twitch.ext.onAuthorized((auth) => {
  token = auth.token;
  const waiting = awaitingShare;
  awaitingShare = undefined;
  if (waiting && Twitch.ext.viewer.id !== null) void press(waiting);
  draw();
});
Twitch.ext.listen('broadcast', (_target, _type, message) => {
  try { heard = hear(heard, JSON.parse(message), Date.now()); } catch { return; }
  draw();
});
// The silence and the ring's end come with nothing to redraw them; a quarter second keeps the ring and the flash on time.
setInterval(draw, 250);
