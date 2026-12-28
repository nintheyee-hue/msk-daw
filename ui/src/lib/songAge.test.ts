import { beforeAll, describe, expect, it } from 'vitest';
import { setLang } from './i18n';
import { songAge } from './songAge';

beforeAll(() => setLang('en'));
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe('songAge: when a song was last saved, in the words people use', () => {
  const now = at(2026, 12, 28, 1);
  it('counts days by the calendar, not by 24 hours', () => {
    expect(songAge(at(2026, 12, 28, 0), now)).toBe('today');
    expect(songAge(at(2026, 12, 27, 23), now)).toBe('yesterday');
  });
  it('a weekday within the week, then the date, with the year once it is another one', () => {
    expect(songAge(at(2026, 12, 24), now)).toBe('Thursday');
    expect(songAge(at(2026, 12, 21), now)).toBe('Dec 21');
    expect(songAge(at(2025, 3, 2), now)).toBe('Mar 2, 2025');
  });
  it('a clock set back does not make a song come from the future, and no time says nothing', () => {
    expect(songAge(at(2026, 12, 30), now)).toBe('today');
    expect(songAge(0, now)).toBe('');
  });
});
