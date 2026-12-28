import { lang } from './i18n';

/** When a song was last saved, the way people say it: today, yesterday, the weekday this week, else the date. */
export function songAge(ms: number, now = Date.now()): string {
  if (!ms) return '';
  const day = (x: number) => { const d = new Date(x); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; };
  const ago = day(now) - day(ms), d = new Date(ms), rel = new Intl.RelativeTimeFormat(lang(), { numeric: 'auto' });
  if (ago <= 1) return rel.format(-Math.max(0, ago), 'day');
  if (ago < 7) return d.toLocaleDateString(lang(), { weekday: 'long' });
  return d.toLocaleDateString(lang(), d.getFullYear() === new Date(now).getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}
