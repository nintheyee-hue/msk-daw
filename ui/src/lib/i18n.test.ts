import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/en';
import { pl } from '../i18n/pl';
import { initPrefs, prefs } from '../state/prefs';
import { lang, setLang, t, tName } from './i18n';

vi.mock('../state/actions', () => ({ projectSave: vi.fn() }));
// the saved zoom waits for the backend, which never comes up here (the mock needs a window)
vi.mock('../api/backend', () => ({ getBackend: () => new Promise(() => {}), be: () => ({}) }));

afterEach(() => { setLang('en'); vi.unstubAllGlobals(); });

describe('localization', () => {
  it('has matching dictionary keys', () => {
    expect(Object.keys(pl).sort()).toEqual(Object.keys(en).sort());
  });
  it('defaults to English and interpolates values', () => {
    expect(lang()).toBe('en');
    expect(t('startup.failed', { error: 'test' })).toBe('Infinite Audios: failed to start UI\ntest');
  });
  it('passes unknown names through', () => {
    expect(tName('User preset')).toBe('User preset');
  });
  it('shows the names of the engine in the interface language, and a preset by its own name in every language', () => {
    expect(tName('Clean')).toBe('Clean');
    expect(tName('Klawisze')).toBe('Keys'); // categories stay Polish in the engine
    setLang('pl');
    expect(tName('Clean')).toBe('Czysty');
    expect(tName('Pixel Arp')).toBe('Pixel Arp');
    expect(tName('Klawisze')).toBe('Klawisze');
  });
  it('loads the saved language and updates the document', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{"lang":"pl"}' });
    const documentElement = { lang: '' };
    vi.stubGlobal('document', { documentElement });
    initPrefs();
    expect(prefs().lang).toBe('pl');
    expect(lang()).toBe('pl');
    expect(documentElement.lang).toBe('pl');
  });
});
