import { render } from '@solidjs/web';
import { afterEach, describe, expect, it } from 'vitest';
import { sync } from '../lib/reactive';
import { DnaLine } from './SessionDna';
import { openSmartSession, SmartSession } from './SmartSession';
import { openVocalSuite, VocalSuite } from './VocalSuite';

let off: (() => void) | undefined;
const mount = (f: () => unknown) => { const el = document.createElement('div'); document.body.append(el); off = render(f as never, el); return el; };
const frame = () => new Promise(r => setTimeout(r, 30));
afterEach(() => { off?.(); off = undefined; document.body.innerHTML = ''; });

// Esc goes to the window: these used to listen on themselves only, and nothing in them had the focus
describe('Esc closes a pop-up wherever the focus is', () => {
  const dlg = (name: string) => document.querySelector(`[role=dialog][aria-label="${name}"]`);
  const check = async (name: string, open: () => void) => {
    open(); sync(); await frame();
    expect(dlg(name), name).toBeTruthy();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); sync(); await frame();
    expect(dlg(name), name).toBeNull();
  };
  it('Smart Session', async () => { mount(() => <SmartSession />); await check('Smart Session', openSmartSession); });
  it('Vocal Suite', async () => { mount(() => <VocalSuite />); await check('Vocal Suite', () => openVocalSuite(1)); });
  it('Session DNA', async () => { const el = mount(() => <DnaLine />); await check('Session DNA', () => (el.querySelector('.dna-line') as HTMLElement).click()); });
});
