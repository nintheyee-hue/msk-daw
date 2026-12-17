// The other side takes the whole window behind a warp: it says what it is getting ready, a key or a
// click skips it, the worlds appear only once you are through, and leaving fades out.
import { fireEvent, render } from '@solidjs/testing-library';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../../api/mock';
import { syncEngine } from '../../test/engine';
import { nextTask, settle } from '../../test/settle';

vi.mock('../../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later' }));

beforeAll(() => { vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} }); });
afterAll(() => vi.unstubAllGlobals());

let OS: typeof import('./OtherSide');
beforeEach(async () => {
  const backend = await import('../../api/backend');
  const mock = (await backend.getBackend()) as MockBackend;
  const store = await import('../../state/store');
  const edit = await import('../../state/edit');
  OS = await import('./OtherSide');
  await syncEngine(mock, store, edit);
});
const breathe = async () => { for (let i = 0; i < 4; i++) { await nextTask(); settle(); } };

describe('The other side', () => {
  it('opens through a warp that names what it loads, a key skips it, Esc-less leaving fades out', async () => {
    render(() => <OS.OtherSide />);
    OS.openWorld('flight');
    await breathe();
    expect(document.querySelector('.os-warp')).not.toBeNull();
    expect(document.querySelector('.os-flight')).toBeNull(); // the world waits for the arrival
    const steps = [...document.querySelectorAll('.os-warp-steps li')].map(li => li.textContent);
    expect(steps[0]).toMatch(/^your song · \d+ tracks?, \d+ sounds? in the rack$/);
    await vi.waitFor(() => expect(document.querySelector('.os-warp-steps li:nth-child(2)')?.textContent).toMatch(/sounds in your library$/));

    fireEvent.keyDown(window, { key: 'a' });
    await breathe();
    expect(document.querySelector('.os-warp')).toBeNull();
    expect(document.querySelector('.os-inner.arrived')).not.toBeNull();
    expect(document.querySelector('.os-flight')).not.toBeNull();
    expect([...document.querySelectorAll('.os-tab')].map(b => b.textContent)).toEqual(['The Stage', 'Gravity', 'Song Flight', 'Constellation']);

    vi.useFakeTimers();
    try {
      OS.closeOtherSide();
      await Promise.resolve(); settle();
      expect(document.querySelector('.otherside.leaving')).not.toBeNull();
      expect(OS.otherSideOpen()).toBe(true);
      vi.advanceTimersByTime(300);
      settle();
      expect(OS.otherSideOpen()).toBe(false);
    } finally { vi.useRealTimers(); }
    await breathe();
    expect(document.querySelector('.otherside')).toBeNull();
  });
  it('Esc does not skip the warp: the studio handles it to turn back', async () => {
    render(() => <OS.OtherSide />);
    OS.openWorld('stage');
    await breathe();
    fireEvent.keyDown(window, { key: 'Escape' });
    await breathe();
    expect(document.querySelector('.os-warp')).not.toBeNull();
    fireEvent.pointerDown(document.querySelector('.os-warp')!);
    await breathe();
    expect(document.querySelector('.os-warp')).toBeNull();
  });
});
