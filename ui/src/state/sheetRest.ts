// Which screens rest (Layers, views/LayersStage.tsx): closed beside an open one. Their panels stay built, with their scroll, zoom and selection, but the browser
// does not render them and they draw nothing until they are opened. Empty in a detached window.
import { createSignal } from '../lib/reactive';
import type { SheetId } from '../lib/layers';

const [rest, setRest] = createSignal<readonly SheetId[]>([]);
export const resting = (id: SheetId) => rest().includes(id);
export const setResting = (ids: readonly SheetId[]) => { if (ids.join() !== rest().join()) setRest([...ids]); };
