// The Infinite Canvas breadcrumb in the top bar (drawings 3 and 4: "Song / Hook / Lead vocal"): the
// Playlist says which section it is zoomed into; the track's inside says which track is open.
import { createSignal } from '../lib/reactive';

const [focusName, setFocusName] = createSignal<string | null>(null);
/** The section the Playlist is zoomed into (null = the whole song). */
export { focusName, setFocusName };
