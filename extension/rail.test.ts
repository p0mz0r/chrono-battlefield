import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../src/chat/gameLink.js';
import { hear, rail, type Action, type PersonalReply, type Rail } from './rail.js';

const snapshot = (over: Partial<Snapshot> = {}): Snapshot => ({
  show: true, phase: 'racing', countdown: 0, field: 10, interactions: ['boost', 'shield', 'missile', 'v3', 'tesla', 'bridge'],
  paid: ['kirov', 'desolator', 'chronosphere'], armed: false, racers: [], ...over,
});
const heard = (over: Partial<Snapshot> = {}, at = 1000) => ({ snapshot: snapshot(over), at, since: 0 });

describe('the rail', () => {
  it('draws nothing before the first snapshot', () => {
    expect(rail(undefined, '42', undefined, 1000)).toEqual({ state: 'none' });
  });

  it('draws nothing while the snapshot hides it: a trial race, or the game link gone offline', () => {
    expect(rail(heard({ show: false }), '42', undefined, 1000)).toEqual({ state: 'none' });
    expect(rail({ snapshot: { show: false } as Snapshot, at: 1000, since: 0 }, '42', undefined, 1000)).toEqual({ state: 'none' });
  });

  it('draws nothing after about 10 s without a snapshot', () => {
    expect(rail(heard({}, 1000), '42', undefined, 10_999).state).toBe('race');
    expect(rail(heard({}, 1000), '42', undefined, 11_000)).toEqual({ state: 'none' });
  });

  it('shows one between-races tile in race setup, at the results and after a cancelled race', () => {
    for (const phase of ['idle', 'results', 'cancelled'] as const) expect(rail(heard({ phase }), '42', undefined, 1000)).toEqual({ state: 'between' });
  });

  it('offers JOIN in the join window with the countdown and the field out of 10', () => {
    expect(rail(heard({ phase: 'join', countdown: 23, field: 6 }), '42', undefined, 1000))
      .toEqual({ state: 'join', countdown: 23, field: 6, max: 10, shared: true, join: true });
  });

  it('says ship rather than tank on a naval course, in the join window and the race (#285)', () => {
    expect(rail(heard({ phase: 'join', naval: true }), '42', undefined, 1000)).toMatchObject({ state: 'join', naval: true });
    expect(rail(heard({ naval: true }), '42', undefined, 1000)).toMatchObject({ state: 'race', naval: true });
    expect(rail(heard({ phase: 'join' }), '42', undefined, 1000)).not.toHaveProperty('naval');
  });

  it('knows when the viewer has not shared identity, so the card can say Twitch will ask', () => {
    expect(rail(heard({ phase: 'join', countdown: 23, field: 6 }), null, undefined, 1000)).toMatchObject({ state: 'join', shared: false, join: true });
    expect(rail(heard(), null, undefined, 1000)).toMatchObject({ state: 'race', shared: false });
  });

  it('drops JOIN for a viewer who already has a tank', () => {
    const racers = [{ id: '42', place: 1, progress: 0, colour: '#ff4fd8', finished: false }];
    expect(rail(heard({ phase: 'join', field: 1, racers }), '42', undefined, 1000)).toMatchObject({ state: 'join', join: false });
  });

  it('shows "race on" and the random-tank tiles to a viewer who is not racing', () => {
    expect(rail(heard(), '42', undefined, 1000))
      .toEqual({ state: 'race', field: 10, me: undefined, shared: true, ownTank: [], randomTank: ['boost', 'missile', 'tesla'], nuke: false, back: false, magnetron: false, bits: [] });
  });

  it("shows a racer's place, progress and house colour, with Shield, V3 and Boost for their own tank", () => {
    const me = { id: '42', place: 8, progress: 63, colour: '#ff4fd8', finished: false };
    expect(rail(heard({ racers: [{ id: '7', place: 1, progress: 90, colour: '#ff5050', finished: false }, me] }), '42', undefined, 1000))
      .toEqual({ state: 'race', field: 10, me, shared: true, ownTank: ['shield', 'v3', 'boost'], randomTank: ['missile', 'tesla'], nuke: false, back: false, magnetron: false, bits: [] });
  });

  it('moves Boost to the random-tank tiles and drops Shield and V3 once the racer has finished', () => {
    const me = { id: '42', place: 3, progress: 100, colour: '#ff4fd8', finished: true };
    expect(rail(heard({ racers: [me] }), '42', undefined, 1000)).toMatchObject({ me, ownTank: [], randomTank: ['boost', 'missile', 'tesla'] });
  });

  it('never matches a racer to a viewer who has not shared identity', () => {
    const racers = [{ id: '42', place: 8, progress: 63, colour: '#ff4fd8', finished: false }];
    expect(rail(heard({ racers }), null, undefined, 1000)).toMatchObject({ me: undefined, ownTank: [] });
  });

  it('shows the place but no tiles in the countdown, before interactions work', () => {
    const me = { id: '42', place: 4, progress: 0, colour: '#ff4fd8', finished: false };
    expect(rail(heard({ phase: 'countdown', racers: [me], armed: true }), '42', undefined, 1000)).toMatchObject({ me, ownTank: [], randomTank: [], nuke: false });
  });

  it("shows a failed press under the place with the game's reason, or the backend's own", () => {
    const me = { id: '42', place: 6, progress: 71, colour: '#ff4fd8', finished: false };
    const failed = (action: Action, reason: string) => rail(heard({ racers: [me] }), '42', { action, result: { ok: false, reason }, at: 1000 }, 2000);
    expect(failed('tesla', 'cooldown 12 s')).toMatchObject({ me, failure: 'Tesla failed: cooldown 12 s' });
    expect(failed('missile', 'target protected')).toMatchObject({ failure: 'Missile failed: target protected' });
    expect(failed('nuke', 'ignored')).toMatchObject({ failure: 'NUKE failed' });
    for (const reason of ['Game offline', 'No answer', "Twitch didn't answer"]) expect(failed('boost', reason)).toMatchObject({ failure: reason });
  });

  it('shows a failed JOIN under the join countdown', () => {
    expect(rail(heard({ phase: 'join', countdown: 20, field: 10 }), '42', { action: 'rhino', result: { ok: false, reason: 'Game offline' }, at: 1000 }, 2000))
      .toMatchObject({ state: 'join', failure: 'Game offline' });
  });

  it('shows no failure after a press that worked, and lets one fade after 8 s', () => {
    const reply = (ok: boolean) => ({ action: 'boost' as const, result: { ok, reason: ok ? 'boost Kane' : 'cooldown 3 s' }, at: 1000 });
    expect(rail(heard(), '42', reply(true), 2000)).toMatchObject({ failure: undefined });
    expect(rail(heard({}, 8000), '42', reply(false), 8999)).toMatchObject({ failure: 'Boost failed: cooldown 3 s' });
    expect(rail(heard({}, 8000), '42', reply(false), 9000)).toMatchObject({ failure: undefined });
  });

  it('offers a Bits tile for each big event switched on, cheapest first, while racing on a channel with Bits', () => {
    expect(rail(heard({ paid: ['chronosphere', 'kirov'] }), null, undefined, 1000, undefined, true)).toMatchObject({ state: 'race', bits: ['kirov', 'chronosphere'] });
    expect(rail(heard(), '42', undefined, 1000, undefined, true)).toMatchObject({ bits: ['desolator', 'kirov', 'chronosphere'] });
  });

  it('hides the Bits tiles on a channel without Bits, before racing and in a trial race', () => {
    expect(rail(heard(), '42', undefined, 1000, undefined, false)).toMatchObject({ bits: [] });
    expect(rail(heard({ phase: 'countdown' }), '42', undefined, 1000, undefined, true)).toMatchObject({ bits: [] });
    expect(rail(heard({ phase: 'join' }), '42', undefined, 1000, undefined, true)).not.toHaveProperty('bits');
    for (const phase of ['idle', 'results'] as const) expect(rail(heard({ phase }), '42', undefined, 1000, undefined, true)).toEqual({ state: 'between' });
    expect(rail(heard({ show: false }), '42', undefined, 1000, undefined, true)).toEqual({ state: 'none' });
  });

  it('shows a purchase the game never got under the place', () => {
    expect(rail(heard(), '42', { action: 'kirov', result: { ok: false, reason: 'Game offline' }, at: 1000 }, 2000, undefined, true)).toMatchObject({ failure: 'Game offline' });
  });

  it('shows only the interactions switched on, and the nuke only while the hype meter is armed', () => {
    const me = { id: '42', place: 2, progress: 40, colour: '#ff4fd8', finished: false };
    expect(rail(heard({ racers: [me], interactions: ['v3', 'tesla'], armed: true }), '42', undefined, 1000)).toMatchObject({ ownTank: ['v3'], randomTank: ['tesla'], nuke: true });
  });
});

describe('the cooldown ring', () => {
  const me = { id: '42', place: 8, progress: 63, colour: '#ff4fd8', finished: false };
  const ring = (r: Rail) => r.state === 'race' ? r.cooldown : undefined;
  const reply = (action: PersonalReply['action'], ok: boolean, reason: string, at = 2000): PersonalReply => ({ action, result: { ok, reason }, at });

  it('folds the five personal tiles into a ring for the cooldown of a successful press, captioned with what was used', () => {
    expect(rail(heard({ racers: [me] }, 13_000), '42', undefined, 14_000, reply('missile', true, 'missile Seth')))
      .toMatchObject({ ownTank: [], randomTank: [], cooldown: { used: 'missile', left: 18_000, total: 30_000 } });
  });

  it('offers the Magnetron free while switched on, Bits or not, folding it alone for its global cooldown and with the personal tiles for theirs', () => {
    const on = heard({ racers: [me], paid: ['kirov', 'magnetron'] }, 13_000);
    expect(rail(on, '42', undefined, 14_000)).toMatchObject({ magnetron: true, bits: [] });
    expect(rail(heard({ racers: [me] }, 13_000), '42', undefined, 14_000)).toMatchObject({ magnetron: false });
    expect(rail(on, '42', undefined, 14_000, reply('magnetron', true, 'queued')))
      .toMatchObject({ magnetron: false, randomTank: ['missile', 'tesla'], cooldown: { used: 'magnetron', reward: 'magnetron', left: 18_000, total: 30_000 } });
    expect(rail(on, '42', undefined, 14_000, reply('boost', true, 'boost Seth'))).toMatchObject({ magnetron: false });
  });

  it('keeps the free Tesla tile, though chat can only redeem it now, folding only it for the 30 s global cooldown', () => {
    expect(rail(heard({ racers: [me] }, 3000), '42', undefined, 3000, reply('tesla', true, 'tesla Seth')))
      .toMatchObject({ ownTank: ['shield', 'v3', 'boost'], randomTank: ['missile'], cooldown: { used: 'tesla', reward: 'tesla', left: 29_000, total: 30_000 } });
    expect(rail(heard({ racers: [me], interactions: ['boost', 'missile'] }), '42', undefined, 1000)).toMatchObject({ randomTank: ['missile'] });
  });

  it('starts the ring from a bounce off a cooldown started in chat, with nothing to name as used', () => {
    expect(rail(heard({ racers: [me] }, 3000), '42', undefined, 3000, reply('boost', false, 'cooldown 12 s')))
      .toMatchObject({ ownTank: [], randomTank: [], cooldown: { used: undefined, left: 11_000, total: 12_000 } });
  });

  it.each(['tesla', 'magnetron'] as const)('shows the ring for the global cooldown a %s press bounced off, folding only that tile', (action) => {
    const r = rail(heard({ racers: [me], paid: ['magnetron'] }, 3000), '42', undefined, 3000, reply(action, false, 'cooldown 12 s'));
    expect(r).toMatchObject({ ownTank: ['shield', 'v3', 'boost'], magnetron: action !== 'magnetron', cooldown: { used: undefined, reward: action, left: 11_000, total: 12_000 } });
    expect(r.state === 'race' && r.randomTank.includes('tesla')).toBe(action !== 'tesla');
  });

  it('leaves the tiles alone after a press that failed for any other reason', () => {
    expect(rail(heard({ racers: [me] }, 3000), '42', undefined, 3000, reply('tesla', false, 'target protected')))
      .toEqual(rail(heard({ racers: [me] }, 3000), '42', undefined, 3000));
  });

  it('drops a running ring as soon as the snapshot enters a new race, as the game clears every cooldown', () => {
    const tesla = reply('tesla', true, 'tesla Seth', 2000);
    let h = hear(undefined, snapshot({ racers: [me] }), 1000);
    h = hear(h, snapshot({ racers: [me] }), 3000);
    expect(ring(rail(h, '42', undefined, 3000, tesla))).toMatchObject({ used: 'tesla' });
    h = hear(h, snapshot({ phase: 'results' }), 5000);
    h = hear(h, snapshot({ phase: 'join', countdown: 10 }), 6000);
    h = hear(h, snapshot({ phase: 'countdown', racers: [me] }), 8000);
    h = hear(h, snapshot({ racers: [me] }), 9000);
    expect(rail(h, '42', undefined, 9000, tesla)).toMatchObject({ ownTank: ['shield', 'v3', 'boost'], randomTank: ['missile', 'tesla'] });
    expect(ring(rail(h, '42', undefined, 9000, tesla))).toBeUndefined();
  });

  it('keeps the ring across snapshots of the same race', () => {
    const h = hear(hear(undefined, snapshot({ phase: 'countdown', racers: [me] }), 1000), snapshot({ racers: [me] }), 4000);
    expect(ring(rail(h, '42', undefined, 4000, reply('boost', true, 'boost Seth', 2000)))).toEqual({ used: 'boost', left: 18_000, total: 20_000 });
  });

  it('never holds the Nuke or the Bits tiles', () => {
    expect(rail(heard({ racers: [me], armed: true }, 3000), '42', undefined, 3000, reply('shield', true, 'shield Eva'), true))
      .toMatchObject({ nuke: true, bits: ['desolator', 'kirov', 'chronosphere'], cooldown: { used: 'shield' } });
  });

  it('brings the tiles back with a short flash when the ring closes, counting real seconds', () => {
    const v3 = reply('v3', true, 'v3 Eva', 2000), at = (now: number) => rail(heard({ racers: [me] }, now), '42', undefined, now, v3);
    expect(ring(at(21_999))).toMatchObject({ left: 1 });
    expect(at(22_000)).toMatchObject({ ownTank: ['shield', 'v3', 'boost'], randomTank: ['missile', 'tesla'], back: true });
    expect(at(22_599)).toMatchObject({ back: true });
    expect(at(22_600)).toMatchObject({ back: false });
  });

  it('keeps the ring through a game link blip mid-race, when the backend broadcasts an offline snapshot', () => {
    let h = hear(undefined, snapshot({ racers: [me] }), 1000);
    h = hear(h, { show: false } as Snapshot, 3000);
    h = hear(h, snapshot({ racers: [me] }), 4000);
    expect(ring(rail(h, '42', undefined, 4000, reply('missile', true, 'missile Seth', 2000)))).toMatchObject({ used: 'missile' });
  });
});
