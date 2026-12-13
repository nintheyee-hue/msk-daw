// The opening screen's open/closed state (views/StartScreen.tsx): open at every launch and after
// every Project › New; any choice on it, or Escape, closes it.
import { createSignal } from '../lib/reactive';

const [startClosed, setStartClosed] = createSignal(false);
export { startClosed };
/** Close the opening screen. */
export const closeStart = () => setStartClosed(true);
/** Show the opening screen (a new project, View › Layout › Opening screen). */
export const openStart = () => setStartClosed(false);
