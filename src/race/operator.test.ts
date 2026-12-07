import { expect, it, onTestFinished, vi } from 'vitest';
import { readChoices } from './operator.js';

it('reads chaos choices back, defaulting to all on, switching on options added since the save, and drops the old cheer price', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  expect(readChoices()).toMatchObject({ chaos: ['hype', 'chronosphere', 'kirov', 'desolator', 'magnetron', 'warFactory'] });
  // Saved before the Magnetron and war factories: both come on, what was switched off stays off.
  storage.set('rhino-race-setup', JSON.stringify({ chaos: ['kirov', 'bogus'], cheerBits: 100 }));
  expect(readChoices()).toMatchObject({ chaos: ['kirov', 'magnetron', 'warFactory'] });
  expect(readChoices()).not.toHaveProperty('cheerBits');
  storage.set('rhino-race-setup', JSON.stringify({ chaos: [], chaosKnown: ['hype', 'chronosphere', 'kirov', 'desolator', 'magnetron', 'warFactory'] }));
  expect(readChoices()).toMatchObject({ chaos: [] });
  // Saved after the Magnetron, before war factories: only they come on.
  storage.set('rhino-race-setup', JSON.stringify({ chaos: ['hype'], chaosKnown: ['hype', 'kirov', 'desolator', 'magnetron'] }));
  expect(readChoices()).toMatchObject({ chaos: ['hype', 'chronosphere', 'warFactory'] });
});

it('pans the overview the RA2 way unless grab was saved (#309)', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  expect(readChoices()).toMatchObject({ drag: 'scroll' });
  storage.set('rhino-race-setup', JSON.stringify({ drag: 'grab' }));
  expect(readChoices()).toMatchObject({ drag: 'grab' });
  storage.set('rhino-race-setup', JSON.stringify({ drag: 'bogus' }));
  expect(readChoices()).toMatchObject({ drag: 'scroll' });
});
