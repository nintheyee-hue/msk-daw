// Which screens rest (Layers, views/LayersStage.tsx): closed, lying in the small stack as a picture
// (views/sheetMini.ts). Their panels stay built, with their scroll, zoom and selection, but the browser
// does not render them and they draw nothing until they are opened. Empty in a detached window.
import { createSignal } from '../lib/reactive';
import type { SheetId } from '../lib/layers';

const [rest, setRest] = createSignal<readonly SheetId[]>([]);
export const resting = (id: SheetId) => rest().includes(id);
export const setResting = (ids: readonly SheetId[]) => { if (ids.join() !== rest().join()) setRest([...ids]); };
