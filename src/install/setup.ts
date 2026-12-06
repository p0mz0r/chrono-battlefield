import logo from '../../docs/brand/final/logo-dark.png';
import mark from '../../docs/brand/final/mark.png';
import settleImport from '../chat/settleAction.sb?raw';
import type { LinkStatus } from '../chat/gameLink.js';
import { SETTLE_ACTION, type ChatSource } from '../chat/streamerBot.js';
import { missingRewards } from '../chat/twitch.js';
import { HelixError, loginTwitch, logoutTwitch, twitchAccess, twitchLogin, twitchSession } from '../chat/twitchLogin.js';
import '../panel.css';
import { RETIRED_REWARDS, REWARDS, type Reward } from '../race/race.js';
import { savedPath, useFolder } from './read.js';
import { canLeave, EXTENSION_ID, overlaySlot, wizardSteps, type RaceForms, type Step } from './wizard.js';

// Setup, in the game window (#161): a wizard, one step at a time, that opens by itself on the first start and on F2
// between races. A change that needs a reload reopens it on the same step.
/** The game's channel-point rewards (#226). */
const rewards = Object.values(REWARDS);
const TITLES: Record<Step, string> = { welcome: 'Welcome', install: 'Install', chat: 'Chat source', streamerbot: 'Streamer.bot', twitch: 'Twitch login', extension: 'Twitch extension', obs: 'OBS capture', courses: 'Courses', race: 'Race setup', keys: 'Keys', trial: 'Trial race' };
const dialog = document.createElement('dialog');
dialog.id = 'setup';
dialog.className = 'panel setup';
dialog.setAttribute('aria-label', 'Setup');
dialog.innerHTML = `<div class="inner"><header><img class="mark" src="${mark}" alt=""><h1>Setup</h1><small class="progress"></small><small>v${__APP_VERSION__}</small></header>
<ol class="steps" aria-label="Setup steps"></ol><div class="scroll">
  <section data-step="welcome" class="welcome">
    <img src="${logo}" alt="Rhino Race: Chrono Battlefield">
    <h2>Welcome to Rhino Race</h2>
    <p>Turn your stream into a battlefield race. Viewers join, cheer and unleash chaos while you run the show.</p>
    <p>Let's find your Red Alert 2 + Yuri's Revenge install, connect your chat and get ready for a trial race. You can try it with bots first.</p>
  </section>
  <section data-step="install"><h2>Install <b class="chip install-chip"></b></h2>
    <p>The game reads its art, maps and sounds from your own Red Alert 2 + Yuri's Revenge install, in place. It looks for it by itself.</p>
    <ul class="problems report bad"></ul>
    <form method="dialog" class="path"><label for="setup-path">Your RA2 + Yuri's Revenge folder, the one with ra2.mix and ra2md.mix</label>
      <div class="row"><input id="setup-path" name="path" placeholder="C:\\Program Files (x86)\\Origin Games\\Command and Conquer Red Alert II"><button value="use">Use this folder</button></div></form>
  </section>
  <section data-step="chat"><h2>Chat source</h2>
    <p>Where viewers' chat commands and cheers come from. Pick one.</p>
    <fieldset class="chat tiles" aria-label="Chat source">
      <label class="tile"><input type="radio" name="chat" value=""><span>None<small>Bots fill every race. To try the game.</small></span></label>
      <label class="tile"><input type="radio" name="chat" value="streamerbot"><span>Streamer.bot<small>Chat from every platform it's connected to, plus Twitch cheers.</small></span></label>
      <label class="tile"><input type="radio" name="chat" value="twitch"><span>Twitch direct<small>No other app: log in to Twitch from here once.</small></span></label>
    </fieldset>
    <label class="toggle"><input type="checkbox" name="show-chat"> Show chat on stream (off if you keep your own chat overlay)</label>
  </section>
  <section data-step="streamerbot"><h2>Streamer.bot <b class="chip chat-chip"></b></h2>
    <ol class="how">
      <li>In Streamer.bot, open Servers/Clients &gt; WebSocket Server, tick Auto Start, keep address 127.0.0.1 and port 8080, and click Start Server.</li>
      ${rewards.length ? `<li>Create these rewards with Streamer.bot's Create Reward button (rewards made in Twitch's dashboard can't be refunded). Click a field to copy it.</li>` : ''}
    </ol>
    ${rewards.length ? `<div class="pairs">${rewards.map((reward) => `<input class="copy" readonly value="${reward!.title}"><input class="copy" readonly value="${reward!.prompt}">`).join('')}</div>` : ''}
    <ol class="how" start="${rewards.length ? 3 : 2}"><li>Import the action <b>${SETTLE_ACTION}</b>: Import, paste this string.</li></ol>
    <div class="row import"><input class="copy" readonly value="${settleImport.trim()}" aria-label="${SETTLE_ACTION} import string"><button type="button" class="copy-import">Copy</button></div>
    <p class="hint">Next works once the game is connected.${rewards.length ? ' To check the rewards, redeem one now: between races the game refunds it.' : ''}</p>
    <p class="hint">Made the ${RETIRED_REWARDS.join(', ')} rewards for an earlier version? Delete them in Streamer.bot: those events are cheers only now, and the game refunds their redemptions.</p>
  </section>
  <section data-step="twitch"><h2>Twitch login <b class="chip twitch-chip"></b></h2>
    <p class="report bad">Do this off stream: the login code shows in this window, which OBS captures.</p>
    <p class="twitch-status"></p>
    <div class="row"><button type="button" class="twitch-login">Log in to Twitch</button><button type="button" class="twitch-logout">Log out of Twitch</button></div>
    <p class="twitch-code hint" hidden></p>
  </section>
  <section data-step="extension"><h2>Twitch extension <b class="chip extension-chip"></b> <b class="chip link-chip"></b></h2>
    <p>Optional. With the Rhino Race extension, viewers on Twitch join and play from buttons beside the video, on a phone too, and follow their own place. It works beside your chat source, never instead of it. Until you switch it on below, this step is only information.</p>
    <div class="extension-login">
      <p class="report bad logged-out">Do this off stream: the login code shows in this window, which OBS captures.</p>
      <p class="extension-status"></p>
      <div class="row"><button type="button" class="twitch-login">Log in to Twitch</button><button type="button" class="twitch-logout">Log out of Twitch</button></div>
      <p class="twitch-code hint" hidden></p>
    </div>
    <ol class="how checklist">
      <li class="install-step"><b>Install</b>: open <a href="https://www.twitch.tv/ext/${EXTENSION_ID}" target="_blank" rel="noopener">the Rhino Race extension on Twitch</a> and install it.</li>
      <li class="activate-step"><b>Activate as Overlay</b> in <a href="https://dashboard.twitch.tv/extensions" target="_blank" rel="noopener">your Extension Manager</a>.<span class="report bad other-extension" hidden></span></li>
      <li class="check-step"><b>Check</b>: <span class="check-status"></span></li>
    </ol>
    <label class="toggle"><input type="checkbox" name="extension"> Switch the Twitch extension on</label>
  </section>
  <section data-step="obs"><h2>OBS capture</h2>
    <ol class="how">
      <li>Video: Sources &gt; + &gt; Window Capture. Window: <b>[msedge.exe]: Rhino Race</b>. Capture method: Windows 10 (1903 and up). Untick Capture Cursor.</li>
      <li>Sound: Sources &gt; + &gt; Application Audio Capture, same window <b>[msedge.exe]: Rhino Race</b>. The game gets its own mixer channel.</li>
      <li>Fit it to the canvas: maximise this window on a 1920×1080 screen, or right-click the capture &gt; Transform &gt; Fit to screen.</li>
    </ol>
    <p class="hint">Leave this window open while streaming. Behind other windows is fine; minimised is not, OBS then shows black.</p>
  </section>
  <section data-step="courses"><h2>Courses</h2>
    <p>Course files in the <b>courses</b> folder beside rhino-race.exe, the ones that came with this release included, are imported at every start; one you Remove stays removed. To add a course someone sent you, put its .rhino-course.json file in that folder and restart, or import it here.</p>
    <div class="slot"></div>
  </section>
  <section data-step="race"><h2>Race setup</h2>
    <p>Race setup's choices. Change them later with <kbd>S</kbd> between races.</p>
    <div class="slot"></div>
  </section>
  <section data-step="keys"><h2>Keys</h2>
    <p>Click into the game window first; the keys work while it has focus.</p>
    <dl class="keylist">
      <dt><kbd>S</kbd></dt><dd>Race setup: course, timers, audience interactions, course import</dd>
      <dt><kbd>Enter</kbd></dt><dd>Start: opens the join window, viewers join with !rhino; again to start now</dd>
      <dt><kbd>P</kbd></dt><dd>Pause / resume</dd>
      <dt><kbd>E</kbd> <kbd>E</kbd></dt><dd>End or cancel the race (twice within three seconds)</dd>
      <dt><kbd>C</kbd></dt><dd>Camera: Overview (drag to pan, wheel to zoom) / Director</dd>
      <dt><kbd>1</kbd>–<kbd>9</kbd> <kbd>0</kbd></dt><dd>Director: cut to the tank in that place (0 tenth)</dd>
      <dt><kbd>M</kbd></dt><dd>Mute (remembered)</dd>
      <dt><kbd>−</kbd> <kbd>+</kbd></dt><dd>Game volume down / up in 10% steps (remembered)</dd>
      <dt><kbd>,</kbd> <kbd>.</kbd></dt><dd>Trial race only: slower / faster, 100–300% in 25% steps</dd>
      <dt><kbd>F2</kbd></dt><dd>This setup, between races</dd>
    </dl>
  </section>
  <section data-step="trial"><h2>Trial race</h2>
    <p>Ten bots race on the chosen course. Chat can't reach it and it spends no cheer. Try <kbd>C</kbd>, <kbd>1</kbd>–<kbd>9</kbd> <kbd>0</kbd>, <kbd>P</kbd> and <kbd>E</kbd> <kbd>E</kbd>, and check the picture and sound in OBS.</p>
    <p>Or finish without one: <kbd>Enter</kbd> starts the first real race.</p>
  </section>
</div><footer><span class="keys"><kbd>F2</kbd> reopens setup between races</span><button type="button" class="back">Back</button>
  <button type="button" class="primary next">Next</button><button type="button" class="finish">Finish</button><button type="button" class="primary trial">Start a trial race</button></footer></div>
<style>
  #setup .welcome { text-align: center; }
  #setup .welcome img { display: block; width: min(100%, 320px); max-height: 26vh; object-fit: contain; margin: 0 auto; }
  #setup::backdrop { background: #0009; }
  #setup .steps { display: flex; flex-wrap: wrap; gap: 4px; margin: 0; padding: 10px 18px 0; list-style: none; counter-reset: step; }
  #setup .steps button { min-height: 26px; padding: 2px 9px; font-size: 12px; counter-increment: step; }
  #setup .steps button::before { content: counter(step) ' · '; color: var(--dim); }
  #setup .steps button[aria-current] { background: linear-gradient(#0f4658, #0a2a36); box-shadow: inset 0 0 0 1px var(--cyan); }
  #setup .how { margin: 0 0 10px; padding-left: 1.4em; }
  #setup .how li { margin-bottom: 6px; }
  #setup .tiles { grid-template-columns: repeat(3, 1fr); }
  #setup .slot .scroll { overflow: visible; padding: 0; }
  #setup .slot:empty::before { content: 'Waits for the install.'; color: var(--dim); }
  #setup .keylist { display: grid; grid-template-columns: 7em 1fr; gap: 6px 12px; margin: 0; }
  #setup .keylist dd { margin: 0; }
  #setup .pairs { display: grid; grid-template-columns: 11em 1fr; gap: 6px; margin-bottom: 8px; }
  #setup :is(.path, .import) input { flex: 1; width: auto; }
  #setup .import input { font-family: Consolas, monospace; font-size: 13px; }
  #setup input.copy { cursor: copy; }
  #setup input.copied { border-color: var(--cyan); }
  #setup .toggle { display: flex; align-items: center; gap: 8px; margin-top: 10px; cursor: pointer; }
  #setup .toggle input { flex: none; width: 16px; height: 16px; margin: 0; box-shadow: none; accent-color: var(--cyan); }
  #setup footer .keys { flex: 1; }
  #setup .checklist li.done::marker { content: '✓  '; color: var(--cyan); }
  #setup .other-extension:not([hidden]) { display: block; margin-top: 4px; }
  #setup .checklist { margin-top: 14px; }
  #setup .checklist a { color: var(--cyan); }
  #setup .reward-row { display: grid; grid-template-columns: 8em 1fr 8em auto auto; align-items: center; gap: 6px 8px; margin-bottom: 6px; }
  #setup .reward-row .report { grid-column: 1 / -1; margin: 0; }
  #setup .reward-row .state { color: var(--dim); }
  #setup .reward-box h3 { margin: 16px 0 4px; }
</style>`;
const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
const pathInput = $<HTMLInputElement>('input[name=path]');
const chatInputs = [...dialog.querySelectorAll<HTMLInputElement>('input[name=chat]')];
const CHAT_KEY = 'rhino-chat-source', DONE_KEY = 'rhino-setup-done';
let chatLink: ChatSource | undefined, linkStatus: (() => LinkStatus) | undefined, installFound = false, painting: ReturnType<typeof setInterval> | undefined;
let step: Step = localStorage.getItem(DONE_KEY) ? 'install' : 'welcome';
let lent: RaceForms | undefined;

/** The chat source picked in setup (ADR 0008): exactly one, or none. */
export const chatSource = (): '' | 'streamerbot' | 'twitch' => {
  const picked = localStorage.getItem(CHAT_KEY);
  return picked === 'streamerbot' || picked === 'twitch' ? picked : '';
};

const SHOW_CHAT_KEY = 'rhino-show-chat';
/** Whether the stream shows chat lines (#143): on unless the operator switched it off. */
export const showChat = () => localStorage.getItem(SHOW_CHAT_KEY) !== 'off';

/** Whether the operator finished setup once for this Windows user; until then it opens by itself on every start. */
export const setupDone = () => localStorage.getItem(DONE_KEY) === '1';

const EXTENSION_KEY = 'rhino-extension', EXTENSION_SEEN_KEY = 'rhino-extension-seen';
/** Whether the operator switched the Twitch extension on, in its setup step: the only place it switches. */
export const extensionOn = () => localStorage.getItem(EXTENSION_KEY) === 'on';
/** Whether setup has shown the Twitch extension's step, so it never opens by itself on it again. */
export const extensionSeen = () => localStorage.getItem(EXTENSION_SEEN_KEY) === '1';

/** The chat source, for setup's status and its channel-point rewards section. */
export const watchChat = (source: ChatSource) => { chatLink = source; };

/** The game link's state, for the Game link chip; only set while the extension is switched on and logged in. */
export const watchGameLink = (status: () => LinkStatus) => { linkStatus = status; };

/** Lends setup race setup's forms and trial race, once the battlefield is loaded. */
export function lendToSetup(forms: RaceForms) {
  lent = forms;
  if (dialog.open) render();
}

/** Reloads to apply a change, and opens setup again on this step after it: it closes only when the operator closes it. */
function reloadIntoSetup() {
  const url = new URL(location.href);
  url.searchParams.set('setup', step);
  location.href = url.href;
}

const chip = (sel: string, text: string, state: '' | 'ok' | 'bad' = '') => Object.assign($(sel), { textContent: text, className: `chip ${sel.slice(1)} ${state}` });

function paintChat() {
  const online = chatLink?.online();
  if (!chatSource()) chip('.chat-chip', '');
  else if (!chatLink) chip('.chat-chip', installFound ? 'Connecting…' : 'Waits for the install');
  else chip('.chat-chip', online === undefined ? 'Connecting…' : online ? 'Connected' : 'Offline', online === undefined ? '' : online ? 'ok' : 'bad');
  const link = linkStatus?.();
  if (!link) chip('.link-chip', '');
  else if (link === 'linked') chip('.link-chip', `Game link: Linked to ${twitchLogin()}`, 'ok');
  else if (link === 'refused') chip('.link-chip', 'Game link: Refused', 'bad');
  else chip('.link-chip', 'Game link: Connecting…');
  $<HTMLButtonElement>('.next').disabled = !canLeave(step, { installFound, chatOnline: online, twitchLogin: twitchLogin() ?? '' });
  $<HTMLButtonElement>('.trial').disabled = !lent;
  paintRewards();
}

/** Shows `step` alone, with the step list (earlier steps reachable, every step once setup was finished) and its buttons. */
function render() {
  const steps = wizardSteps(chatSource());
  if (!steps.includes(step)) step = 'chat';
  const at = steps.indexOf(step);
  for (const section of dialog.querySelectorAll<HTMLElement>('section[data-step]')) section.hidden = section.dataset.step !== step;
  $('.progress').textContent = `Step ${at + 1} of ${steps.length}`;
  $('.steps').replaceChildren(...steps.map((s, i) => {
    const item = document.createElement('li'), button = document.createElement('button');
    Object.assign(button, { type: 'button', textContent: TITLES[s], disabled: i > at && !setupDone(), onclick: () => go(s) });
    if (s === step) button.setAttribute('aria-current', 'step');
    item.append(button);
    return item;
  }));
  if (lent && (step === 'courses' || step === 'race')) $(`[data-step=${step}] .slot`).append(lent[step]);
  if (step === 'twitch' || step === 'streamerbot') $(`[data-step=${step}]`).append(rewardBox);
  $<HTMLButtonElement>('.back').disabled = at === 0;
  $('.next').hidden = step === 'trial';
  $('.finish').hidden = $('.trial').hidden = step !== 'trial';
  if (step === 'extension') { localStorage.setItem(EXTENSION_SEEN_KEY, '1'); startCheck(); } else stopCheck();
  paintedRewards = undefined;
  paintChat();
}

let checking: ReturnType<typeof setInterval> | undefined, session: ReturnType<typeof twitchSession>;
/** Paints the Twitch chip and the checklist from what holds the overlay slot: `undefined` while Twitch can't say. */
function paintSlot(slot: { ours: boolean; other?: string } | undefined) {
  const status = $('.check-status'), other = $('.other-extension');
  $('.check-step').classList.toggle('done', !!slot?.ours);
  other.hidden = !slot?.other;
  if (slot?.other) other.textContent = `${slot.other} holds your overlay slot: a channel has only one. Deactivate it there to activate Rhino Race.`;
  if (!twitchLogin()) { chip('.extension-chip', 'Not logged in', 'bad'); status.textContent = 'Log in to Twitch first.'; }
  else if (!slot) { chip('.extension-chip', 'Checking…'); status.textContent = 'Asking Twitch…'; }
  else if (slot.ours) { chip('.extension-chip', 'Active', 'ok'); status.textContent = 'Active in your overlay slot.'; }
  else { chip('.extension-chip', 'Not active in your overlay slot', 'bad'); status.textContent = 'Ticks itself once the extension is active in your overlay slot.'; }
}
/** Checks the overlay slot now and every 5 s while the extension's step shows. */
function startCheck() {
  if (checking) return; // already running: keep its last answer on screen
  paintSlot(undefined);
  if (!twitchLogin()) return;
  // Twitch direct's session already keeps the stored token fresh; a second one would spend the same single-use refresh token.
  // ponytail: setup's own session for Streamer.bot; share one session per page once the game link holds one too.
  if (chatSource() !== 'twitch') session = twitchSession({ onLogout: reloadIntoSetup });
  const check = async () => {
    try {
      await session?.validated;
      paintSlot(await overlaySlot(twitchAccess()!));
    } catch (err) {
      if (err instanceof HelixError && err.status === 401) session?.refresh().catch(() => {});
      paintSlot(undefined);
    }
  };
  void check();
  checking = setInterval(check, 5000);
}
function stopCheck() {
  clearInterval(checking);
  checking = undefined;
  session?.close();
  session = undefined;
}

function go(to: Step) {
  step = to;
  render();
  $('.scroll').scrollTop = 0;
}

function report(problems: string[], bad = true) {
  const list = $('.problems');
  list.replaceChildren(...problems.map((p) => Object.assign(document.createElement('li'), { textContent: p })));
  list.classList.toggle('bad', bad);
}

$<HTMLInputElement>('input[name=show-chat]').addEventListener('change', (e) => {
  localStorage.setItem(SHOW_CHAT_KEY, (e.target as HTMLInputElement).checked ? 'on' : 'off');
  reloadIntoSetup();
});

$('.chat').addEventListener('change', (e) => {
  localStorage.setItem(CHAT_KEY, (e.target as HTMLInputElement).value);
  reloadIntoSetup();
});

$('form.path').addEventListener('submit', async (e) => {
  e.preventDefault();
  report(['Checking…'], false);
  chip('.install-chip', 'Checking…');
  const problems = await useFolder(pathInput.value);
  if (problems.length) { report(problems); chip('.install-chip', 'Not found', 'bad'); }
  else reloadIntoSetup();
});

for (const input of dialog.querySelectorAll<HTMLInputElement>('input.copy')) {
  input.addEventListener('focus', () => input.select());
  input.addEventListener('click', () => {
    input.select();
    void navigator.clipboard.writeText(input.value).then(() => {
      input.classList.add('copied');
      setTimeout(() => input.classList.remove('copied'), 1200);
    });
  });
}
$('.copy-import').addEventListener('click', async () => {
  const button = $('.copy-import');
  await navigator.clipboard.writeText($<HTMLInputElement>('.import input').value);
  button.textContent = 'Copied';
  setTimeout(() => { button.textContent = 'Copy'; }, 1500);
});

$('.back').addEventListener('click', () => { const steps = wizardSteps(chatSource()); go(steps[steps.indexOf(step) - 1]!); });
$('.next').addEventListener('click', () => { const steps = wizardSteps(chatSource()); go(steps[steps.indexOf(step) + 1]!); });
const finish = () => { localStorage.setItem(DONE_KEY, '1'); dialog.close(); };
$('.finish').addEventListener('click', finish);
$('.trial').addEventListener('click', () => { finish(); lent?.trial(); });
dialog.addEventListener('close', () => { clearInterval(painting); painting = undefined; stopCheck(); });

$<HTMLInputElement>('input[name=extension]').addEventListener('change', (e) => {
  localStorage.setItem(EXTENSION_KEY, (e.target as HTMLInputElement).checked ? 'on' : 'off');
  reloadIntoSetup();
});

for (const button of dialog.querySelectorAll('.twitch-login')) button.addEventListener('click', async () => {
  const code = button.closest('section')!.querySelector<HTMLElement>('.twitch-code')!;
  // Opened before the await, while the click still counts: browsers block a popup opened later.
  const popup = open('', 'twitch-login', 'popup,width=520,height=760');
  try {
    const login = await loginTwitch();
    // Twitch's link carries the code, so the window goes straight to Activate, then the scopes to authorize.
    if (popup) popup.location.href = login.uri;
    code.innerHTML = `${popup ? 'In the Twitch window, click Activate, then Authorize. No window? ' : ''}On any device, open <b>twitch.tv/activate</b> and enter <b></b>`;
    code.querySelector('b:last-child')!.textContent = login.code;
    code.hidden = false;
    await login.done;
    popup?.close();
    reloadIntoSetup();
  } catch (err) {
    popup?.close();
    code.textContent = String((err as Error).message ?? err);
    code.hidden = false;
  }
});

for (const button of dialog.querySelectorAll('.twitch-logout')) button.addEventListener('click', async () => {
  stopCheck();
  await logoutTwitch();
  reloadIntoSetup(); // stops Twitch-direct chat, which still holds the login
});

/** Rewards Twitch refused to create this start, for the title of a reward the game didn't make (#284). */
const refused = new Set<Reward>();
/** Whether the operator put the new-reward popup off until the next start; a delete in setup asks again. */
let rewardsLater = false;
/** How each reward's last change went, shown until the next one: `bad` when it failed. */
const rewardNotes: Partial<Record<Reward, { text: string; bad: boolean }>> = {};
const refusal = (event: Reward, err: unknown, what: 'create' | 'change' | 'delete') => {
  const { title } = REWARDS[event]!;
  if (!(err instanceof HelixError)) return chatSource() === 'twitch' ? `Couldn't reach Twitch (${(err as Error).message ?? err}). Try again.` : String((err as Error).message ?? err);
  return what === 'create' && err.status === 400
    ? `Twitch refused it: the channel may already have a reward titled ${title} that the game didn't make. Delete or rename it on Twitch, then try again.`
    : `Twitch refused to ${what} it (${err.status}). Try again.`;
};
/** The Channel-point rewards section (#284), in the chat source's step: each reward's state and cost, which can be edited. */
const rewardBox = document.createElement('div');
rewardBox.className = 'reward-box';
/** What the section last painted, so the 1 s repaint leaves a cost being typed alone unless something changed. */
let paintedRewards: string | undefined;
function paintRewards() {
  const source = chatLink, twitch = chatSource() === 'twitch';
  const missing = source?.missingRewards?.(), costs = source?.rewardCosts?.() ?? {};
  const key = JSON.stringify([!!source?.rewardCosts, missing, costs, [...refused], rewardNotes]);
  if (key === paintedRewards) return;
  paintedRewards = key;
  if (!rewards.length || !source?.rewardCosts) return rewardBox.replaceChildren();
  rewardBox.innerHTML = `<h3>Channel-point rewards</h3>
    <p class="hint">${twitch ? 'Only the cost can be changed; the game sets the rest and shows them only while a race runs.'
      : `Only the cost can be changed, and only with the ${SETTLE_ACTION} action imported above. Streamer.bot doesn't tell the game the cost, so this shows the one last set here.`}</p>
    <div class="reward-rows"></div>`;
  const rows = rewardBox.querySelector('.reward-rows')!;
  for (const event of Object.keys(REWARDS) as Reward[]) {
    const { title, cost: offered } = REWARDS[event]!, made = missing !== undefined && !missing.includes(event), known = costs[event];
    const row = document.createElement('div');
    row.className = 'reward-row';
    const state = !twitch ? '' : missing === undefined ? 'Asking Twitch…' : made ? 'Created' : refused.has(event) ? 'Blocked: Twitch refused it' : 'Not created yet';
    row.innerHTML = `<b></b><span class="state">${state}</span>
      <input type="number" name="cost" min="1" max="1000000000" step="1" required aria-label="Cost">
      <button type="button" class="set"></button>${twitch && made ? '<button type="button" class="delete">Delete</button>' : ''}
      <p class="report bad" hidden></p>`;
    row.querySelector('b')!.textContent = title;
    const price = row.querySelector<HTMLInputElement>('input')!, set = row.querySelector<HTMLButtonElement>('.set')!, noteLine = row.querySelector<HTMLElement>('.report')!;
    const create = twitch && !made;
    price.value = known === undefined ? (create ? String(offered) : '') : String(known);
    if (!twitch && known === undefined) price.placeholder = 'Unknown';
    price.disabled = set.disabled = twitch && missing === undefined;
    set.textContent = create ? 'Create' : twitch ? 'Save cost' : 'Send cost';
    const note = rewardNotes[event];
    if (note) Object.assign(noteLine, { hidden: false, textContent: note.text, className: note.bad ? 'report bad' : 'report' });
    const act = async (what: 'create' | 'change' | 'delete', run: () => Promise<void>, done = '') => {
      for (const button of row.querySelectorAll('button')) button.disabled = true;
      try {
        await run();
        if (done) rewardNotes[event] = { text: done, bad: false };
        else delete rewardNotes[event];
      } catch (err) {
        if (what === 'create' && err instanceof HelixError && err.status === 400) refused.add(event);
        // Repainted from what the source knows, so the field never keeps a cost Twitch didn't take.
        rewardNotes[event] = { text: refusal(event, err, what), bad: true };
      }
      paintedRewards = undefined;
      paintRewards();
    };
    set.onclick = () => {
      if (!price.checkValidity()) return price.reportValidity();
      const cost = Number(price.value);
      if (create) void act('create', async () => { await source.makeReward!(event, cost); refused.delete(event); });
      else void act('change', () => source.setRewardCost!(event, cost), twitch ? '' : `Sent to Streamer.bot. Check the cost on Twitch: the game can't tell whether it changed, and an action imported before this version ignores it.`);
    };
    const remove = row.querySelector<HTMLButtonElement>('.delete');
    if (remove) remove.onclick = () => {
      if (confirm(`Delete the ${title} reward from your channel? Its waiting redemptions are refunded first. The game offers to make it again between races.`)) void act('delete', async () => { await source.deleteReward!(event); rewardsLater = false; });
    };
    rows.append(row);
  }
}

/** Opens setup on `at` (default: the install step if it has `problems`, else the step last shown), listing what's wrong with the install. */
export function showSetup(problems: string[] = [], at?: Step) {
  if (!dialog.isConnected) document.body.append(dialog);
  pathInput.value = savedPath();
  installFound = !problems.length;
  step = at ?? (installFound ? step : 'install');
  chip('.install-chip', installFound ? 'Found' : 'Not found', installFound ? 'ok' : 'bad');
  const source = chatSource();
  for (const input of chatInputs) input.checked = input.value === source;
  $<HTMLInputElement>('input[name=show-chat]').checked = showChat();
  $<HTMLInputElement>('input[name=extension]').checked = extensionOn();
  const login = twitchLogin(), missing = missingRewards();
  for (const button of dialog.querySelectorAll<HTMLElement>('.twitch-logout')) button.hidden = !login;
  for (const loggedOut of dialog.querySelectorAll<HTMLElement>('.extension-login :is(.logged-out, .twitch-login)')) loggedOut.hidden = !!login;
  $('.extension-status').textContent = login ? `Logged in as ${login}: the extension uses the same Twitch login as Twitch direct. Logging out also stops Twitch-direct chat.`
    : 'Log in once as the channel that streams, so the game can prove it speaks for your channel.';
  if (!login) chip('.twitch-chip', 'Not logged in', 'bad');
  else if (missing.length) chip('.twitch-chip', `${login} · rewards missing`, 'bad');
  else chip('.twitch-chip', `Logged in as ${login}`, 'ok');
  $('.twitch-status').textContent = !login ? `Log in once as the channel that streams.${rewards.length ? ` The game then asks the price of each of its channel-point rewards and creates it.` : ''}`
    : missing.length ? `Logged in as ${login}. Rewards not created yet: ${missing.join(', ')}. Create them below, or the game asks their price between races.`
    : `Logged in as ${login}.${rewards.length ? ` The game's rewards are created: change their cost below. The game shows them only while a race runs.` : ''}`;
  if (login) $('.twitch-status').textContent += ' Logging out also stops Twitch-direct chat.';
  report(problems);
  render();
  painting ??= setInterval(paintChat, 1000);
  if (!dialog.open) dialog.showModal();
}

/** `F2` reopens setup, while `allowed()` (not during a race); so does a reload setup asked for, on its step. */
export function bindSetupKey(allowed: () => boolean) {
  addEventListener('keydown', (e) => {
    if (e.key === 'F2' && allowed()) showSetup();
  });
  const url = new URL(location.href), at = url.searchParams.get('setup');
  if (at !== null) {
    url.searchParams.delete('setup');
    history.replaceState(null, '', url);
    showSetup([], (Object.keys(TITLES) as Step[]).find((s) => s === at));
  }
}

/**
 * The new-reward popup (#226): while `source` says one of the game's rewards is missing from the channel, and not during a
 * race or setup, it names the reward and asks its price. Twitch direct creates it at that price; with Streamer.bot the
 * operator makes it by hand, then says so. Later dismisses it until the next start.
 */
export function offerRewards(source: ChatSource, betweenRaces: () => boolean) {
  const popup = document.createElement('dialog');
  popup.className = 'panel setup reward-popup';
  popup.setAttribute('aria-label', 'New channel-points reward');
  const twitch = chatSource() === 'twitch';
  const offer = (event: Reward) => {
    const { title, prompt, cost } = REWARDS[event]!;
    popup.innerHTML = `<div class="inner"><header><img class="mark" src="${mark}" alt=""><h1>New reward</h1></header><div class="scroll"><section>
      <h2>${title}</h2>
      <p>A new channel-points reward: <b>${title}</b>. Viewers see:</p><p class="hint prompt"></p>
      <label class="field"><span>Price</span><input type="number" name="cost" min="1" max="1000000000" step="1" value="${cost}" required></label>
      ${twitch ? `<p>The game creates it on your channel at this price. Change its cost later in setup (<kbd>F2</kbd>), under Channel-point rewards.</p>`
        : `<ol class="how"><li>In Streamer.bot, click Create Reward (rewards made in Twitch's dashboard can't be refunded).</li><li>Title exactly <b>${title}</b>, cost the price above, and this prompt. Click a field to copy it.</li></ol>
        <div class="pairs"><input class="copy" readonly value="${title}"><input class="copy" readonly></div>`}
      <p class="report bad" hidden></p>
      <div class="row"><button type="button" class="primary make">${twitch ? 'Create reward' : 'Done, I made it'}</button><button type="button" class="later">Later</button></div>
    </section></div></div>`;
    popup.querySelector('.prompt')!.textContent = prompt;
    const copyPrompt = popup.querySelector<HTMLInputElement>('.pairs input:last-child');
    if (copyPrompt) copyPrompt.value = prompt;
    for (const input of popup.querySelectorAll<HTMLInputElement>('input.copy')) input.addEventListener('click', () => { input.select(); void navigator.clipboard.writeText(input.value); });
    const price = popup.querySelector<HTMLInputElement>('[name=cost]')!, error = popup.querySelector<HTMLElement>('.report')!, make = popup.querySelector<HTMLButtonElement>('.make')!;
    make.onclick = async () => {
      if (!price.checkValidity()) return price.reportValidity();
      make.disabled = true;
      try {
        await source.makeReward!(event, Number(price.value));
        refused.delete(event);
        popup.close();
      } catch (err) {
        if (err instanceof HelixError && err.status === 400) refused.add(event);
        error.hidden = false;
        error.textContent = refusal(event, err, 'create');
      } finally { make.disabled = false; }
    };
    popup.querySelector<HTMLButtonElement>('.later')!.onclick = () => { rewardsLater = true; popup.close(); };
    popup.showModal();
  };
  document.body.append(popup);
  const check = setInterval(() => {
    if (rewardsLater || popup.open || dialog.open || !betweenRaces() || source.online() !== true) return;
    const missing = source.missingRewards?.();
    if (missing?.length) offer(missing[0]!);
  }, 1000);
}
