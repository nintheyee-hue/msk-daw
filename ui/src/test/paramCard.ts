import { render } from '@solidjs/testing-library';
import { settle } from './settle';

/** A button of the value card in a knob's right-click menu (state/automation.ts `paramMenu`),
 *  by its text: Automate, LFO, MIDI learn, Reset. The card is an element in the menu's items, so
 *  it is drawn here; undefined when the menu has no card or the card no such button. */
export function cardButton(items: readonly unknown[] | undefined, text: string): HTMLButtonElement | undefined {
  const card = (items ?? []).find(i => (i as { t?: string }).t === 'el') as { el: () => unknown } | undefined;
  if (!card) return undefined;
  const { container } = render(() => card.el() as never);
  settle();
  return [...container.querySelectorAll<HTMLButtonElement>('.pcard-btn')].find(b => b.textContent === text);
}
