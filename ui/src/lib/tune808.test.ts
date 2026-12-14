import { describe, expect, it } from 'vitest';
import { aimFor, noteText, plan } from './tune808';

describe('808 tuner', () => {
  it('names notes with cents', () => {
    expect(noteText(28.38)).toBe('E1 +38 c');
    expect(noteText(29)).toBe('F1');
    expect(noteText(28.8)).toBe('F1 −20 c');
  });

  it('aims for the home note only when every note sits on the root', () => {
    expect(aimFor([60, 60, 60], 60)).toBe('home');
    expect(aimFor([60, 63, 58], 60)).toBe('true');
    expect(aimFor([], 60)).toBe('true');
  });

  it('makes written notes play true: an E1 +38 c sample on root C4 shifts by the smallest step', () => {
    const p = plan(28.38, 60, 0, 0, 5, 'true');
    // C is 8 semitones above E +38 c, or 4.38 below: down is smaller
    expect(p.semi).toBe(-4);
    expect(p.fine).toBe(-38);
    expect(p.offCents).toBe(-438);
  });

  it('puts a step 808 on the song key home note', () => {
    const p = plan(28.38, 60, 0, 0, 5, 'home'); // F minor
    expect(p.target).toBe(65);
    expect(p.semi).toBe(1);
    expect(p.fine).toBe(-38);
    // already applied: nothing left to fix
    expect(plan(28.38, 60, 1, -38, 5, 'home').offCents).toBe(0);
  });
});
