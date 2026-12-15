// Updates and "What's new" for the views: a signal over the UpdateController (state/updateCtl.ts).
import { createSignal } from '../lib/reactive';
import { be } from '../api/backend';
import { t } from '../lib/i18n';
import { parseChangelog } from '../lib/changelog';
import changelog from '../../../CHANGELOG.md?raw';
import { guardUnsaved } from './actions';
import { EMPTY_UPD, UpdateController, type UpdState } from './updateCtl';

const [upd, setUpd] = createSignal<UpdState>(EMPTY_UPD);
export { upd };

let ctl: UpdateController | null = null;
let releases: ReturnType<typeof parseChangelog> | null = null;
const log = () => (releases ??= parseChangelog(changelog));

/** The date (`YYYY-MM-DD`) the bundled CHANGELOG gives this exact version; null for a build it does not list (a dev build). */
export const releaseDateOf = (version: string) => log().find(r => r.version === version)?.date ?? null;

/**
 * First look for a new version a few seconds after start (the app is busy loading), then every 30 minutes
 * while it stays open, and when the user comes back to the window after 10 minutes or more away: a release
 * pops up within the session, mid-project, without reopening the app. A check is one small file
 * (latest.json) from GitHub's download servers.
 */
const FIRST_CHECK_MS = 8_000;
const EVERY_MS = 30 * 60_000;
const ON_RETURN_MS = 10 * 60_000;

export async function initUpdates(): Promise<void> {
  if (ctl) return;
  ctl = new UpdateController(be(), log(), { confirmRestart: () => guardUnsaved(t('d.upd.guard')) }, setUpd);
  await ctl.init();
  let last = Date.now();
  const auto = () => { if (!ctl?.state.autoUpdate) return; last = Date.now(); void ctl.check(false); };
  setTimeout(auto, FIRST_CHECK_MS);
  setInterval(auto, EVERY_MS);
  window.addEventListener('focus', () => { if (Date.now() - last >= ON_RETURN_MS) auto(); });
}

export const checkUpdates = (manual = true) => ctl?.check(manual);
export const startUpdate = () => ctl?.start();
export const installUpdate = () => ctl?.install();
export const updateNow = () => ctl?.update();
export const openUpdateDialog = () => ctl?.openDialog();
export const closeUpdateDialog = () => ctl?.closeDialog();
export const setAutoUpdate = (on: boolean) => ctl?.setAuto(on);
export const showWhatsNew = () => ctl?.showNotes();
export const closeWhatsNew = () => ctl?.closeNews();
export const offerWelcome = (untouched: boolean) => ctl?.offerWelcome(untouched);
export const closeWelcome = () => ctl?.closeWelcome();
export const openReleasePage = (version?: string | null) => ctl?.openReleasePage(version);
