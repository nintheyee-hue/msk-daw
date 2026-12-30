// Everything a panel can open over itself: menus, the effect and sound pickers, questions, dialogs. The main
// window and every detached window (views/Detached.tsx) show the same list, so what works on one screen works
// on the other: a Mixer in its own window used to open nothing when an empty slot was clicked, because the
// effect picker was only drawn in the main window.
import { Show } from 'solid-js';
import { t } from '../lib/i18n';
import { cancelCcLearn, ccLearning } from '../state/ccLearn';
import { U } from '../state/ui';
import { ConfirmDialog } from '../ui/Confirm';
import { ContextMenu } from '../ui/Menu';
import { SelectPopup } from '../ui/SelectPopup';
import { AudioMidiDialog } from './AudioMidiDialog';
import { Export } from './Export';
import { FxChainsHost } from './FxChains';
import { FxPickerHost } from './FxPicker';
import { LfoDialog } from './LfoDialog';
import { MidiImport } from './MidiImport';
import { MidiMapsDialog } from './MidiMapsDialog';
import { MusicDialog } from './MusicDialog';
import { NotebookHost } from './Notebook';
import { Notice } from './Notice';
import { PianoPop } from './PianoPop';
import { Settings, VstPicker } from './Settings';
import { SkullWheelHost } from './SkullWheel';
import { SpacePickerHost } from './SpacePicker';
import { StemsDialog } from './StemsDialog';
import { Help } from './Toolbar';

/** MIDI learn's armed banner (FL's link-to-controller prompt): what parameter the next
 * controller move binds, and that Esc cancels. The learn flow itself lives in ccLearn.ts. */
function CcLearnBanner() {
  return (
    <Show when={ccLearning()}>{arm => (
      <div class="ccharn" role="status">
        <span class="dot" aria-hidden="true" />
        {t('a.au.ccArmed', { label: arm().label })}
        <button class="smallbtn" onClick={() => cancelCcLearn()}>{t('a.ex.cancel')}</button>
      </div>
    )}</Show>
  );
}

export function Popups() {
  return (
    <>
      <NotebookHost />
      {/* the label beside a drag: from the Sound Vault, a file, or one coming in from another window */}
      <Show when={U.ghost}>{g => <div class="ghost" style={{ left: g().x + 'px', top: g().y + 'px', 'box-shadow': `inset 0 0 0 1px ${g().color},0 6px 16px rgba(0,0,0,.45)` }}>{g().name}</div>}</Show>
      <ContextMenu />
      <CcLearnBanner />
      <SelectPopup />
      <Help />
      <SpacePickerHost />
      <SkullWheelHost />
      <PianoPop />
      <ConfirmDialog />
      <Export />
      <Settings />
      <VstPicker />
      <FxPickerHost />
      <FxChainsHost />
      <MusicDialog />
      <StemsDialog />
      <AudioMidiDialog />
      <MidiMapsDialog />
      <MidiImport />
      <Notice />
      <LfoDialog />
    </>
  );
}
