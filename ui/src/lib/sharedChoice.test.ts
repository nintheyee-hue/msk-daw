import { describe, expect, it } from 'vitest';
import { SharedChoice, type Choice, type ChoiceMsg } from './sharedChoice';

/** Windows of one app: every message reaches the others `lag` ms later, in order. */
function app(lag = 3) {
  let clock = 1000, sent = 0;
  const line: { due: number; from: number; m: ChoiceMsg }[] = [];
  const wins: { choice: Choice; pats: number[]; chans: number[]; link: SharedChoice }[] = [];
  const open = (choice: Choice, guest = false, pats = [1, 2, 3]) => {
    const id = wins.length;
    const w = { choice, pats, chans: [10, 11, 12], link: null as unknown as SharedChoice };
    const pick = (c: Choice) => { w.choice = c; w.link.changed(); };
    w.link = new SharedChoice({
      guest, now: () => clock, read: () => w.choice,
      post: m => { sent++; line.push({ due: clock + lag, from: id, m }); },
      write: c => {
        const got = { pat: w.pats.includes(c.pat as number) ? c.pat : w.choice.pat, selCh: w.chans.includes(c.selCh as number) ? c.selCh : w.choice.selCh, ins: c.ins ?? w.choice.ins };
        if (JSON.stringify(got) !== JSON.stringify(w.choice)) pick(got);
        return got;
      },
    });
    wins.push(w);
    return { w, pick: (c: Partial<Choice>) => pick({ ...w.choice, ...c }) };
  };
  const run = (ms: number) => {
    for (const end = clock + ms; clock < end; clock++) {
      while (line.length && line[0].due <= clock) { const { from, m } = line.shift()!; wins.forEach((w, i) => { if (i !== from) w.link.hear(m); }); }
      if (sent > 200) throw new Error('the windows never stop answering each other');
    }
  };
  return { open, run, wins, sent: () => sent, all: () => wins.map(w => w.choice) };
}
const start: Choice = { pat: 1, selCh: 10, ins: 0 };

describe('what is picked is the same in every window', () => {
  it('a pick in one window is taken over by the others and is not sent back', () => {
    const a = app(), main = a.open(start); a.open(start); a.open(start);
    main.pick({ ins: 2 }); a.run(100);
    expect(a.all().map(c => c.ins)).toEqual([2, 2, 2]);
    expect(a.sent()).toBe(1);
  });

  it('two picks that cross settle on the newest, with no more messages', () => {
    const a = app(5), main = a.open(start), mixer = a.open(start); a.open(start);
    main.pick({ ins: 1 }); a.run(2); mixer.pick({ ins: 2 }); a.run(500);
    expect(a.all().map(c => c.ins)).toEqual([2, 2, 2]);
    expect(a.sent()).toBe(2);
  });

  it('two picks in the same millisecond settle on one of them', () => {
    const a = app(5), main = a.open(start), mixer = a.open(start), rack = a.open(start);
    main.pick({ ins: 1 }); mixer.pick({ ins: 2 }); rack.pick({ ins: 3 }); a.run(500);
    expect(new Set(a.all().map(c => c.ins)).size).toBe(1);
    expect(a.sent()).toBe(3);
  });

  it('the next pick still goes both ways after they crossed', () => {
    const a = app(5), main = a.open(start), mixer = a.open(start);
    main.pick({ ins: 1 }); mixer.pick({ ins: 2 }); a.run(200);
    main.pick({ selCh: 12 }); a.run(200);
    expect(a.all().map(c => c.selCh)).toEqual([12, 12]);
    mixer.pick({ pat: 3 }); a.run(200);
    expect(a.all().map(c => c.pat)).toEqual([3, 3]);
  });

  it('a window that opens takes the choice of the others instead of pushing its own', () => {
    const a = app(), main = a.open(start); main.pick({ pat: 3, selCh: 12, ins: 4 }); a.run(100);
    const fresh = a.open({ pat: 2, selCh: 10, ins: 0 }, true);
    fresh.pick({ pat: 1 }); // the first pattern, as the song loads in it
    main.w.link.tell(true); a.run(100);
    expect(a.all()).toEqual([{ pat: 3, selCh: 12, ins: 4 }, { pat: 3, selCh: 12, ins: 4 }]);
    fresh.pick({ ins: 1 }); a.run(100);
    expect(a.all().map(c => c.ins)).toEqual([1, 1]);
  });

  it('a new pattern picked before the other window knows it is picked there when it arrives', () => {
    const a = app(), main = a.open(start), rack = a.open(start);
    main.w.pats.push(4); main.pick({ pat: 4 }); a.run(100);
    expect(rack.w.choice.pat).toBe(1);
    rack.w.pats.push(4); rack.w.link.settle(); a.run(100);
    expect(a.all().map(c => c.pat)).toEqual([4, 4]);
    expect(a.sent()).toBe(1);
  });

  it('a pick made meanwhile is kept over a pattern that never arrives', () => {
    const a = app(), main = a.open(start), rack = a.open(start);
    main.w.pats.push(4); main.pick({ pat: 4 }); a.run(100);
    rack.pick({ pat: 2 }); a.run(100);
    expect(a.all().map(c => c.pat)).toEqual([2, 2]);
  });
});
