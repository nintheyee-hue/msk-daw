import { flush } from 'solid-js';
import { afterEach, expect, it } from 'vitest';
import { hideMixer, showMixer } from './mixView';
import { setU, U } from './ui';

afterEach(() => { delete document.documentElement.dataset.skin; document.body.innerHTML = ''; });

it('hides the floating Mixer at once, without waiting for a closing animation', () => {
  document.documentElement.dataset.skin = 'canvas';
  document.body.innerHTML = '<div class="win mixwin"></div>';
  setU({ mixMin: false, mixView: false }); flush();
  hideMixer(); flush();
  expect(U.mixMin).toBe(true);
  showMixer(); flush();
  expect(U.mixMin).toBe(false);
});
