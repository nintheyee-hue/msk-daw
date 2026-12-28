// "Unsaved changes" question before New / Open / closing the window, and the offer to
// recover an unsaved project after a crash.
import { For, Show } from 'solid-js';
import { createSignal } from '../lib/reactive';
import { lang, t } from '../lib/i18n';
import { S } from '../state/store';
import { DialogBoundary } from './PanelBoundary';
import { modal } from './modal';

type Answer = 'save' | 'discard' | 'cancel';
const [ask, setAsk] = createSignal<{ what: string; done: (a: Answer) => void } | null>(null);

/** Resolves 'discard' straight away when nothing is unsaved. */
/** The unsaved-changes question is on screen. */
export const isAsking = () => !!ask();

export function confirmUnsaved(what: string): Promise<Answer | 'busy'> {
  if (ask()) return Promise.resolve('busy'); // keep the first confirmation actionable
  if (!S.dirty) return Promise.resolve('discard');
  return new Promise(res => setAsk({ what, done: a => { setAsk(null); res(a); } }));
}

/** `lastSave`: open the project's own file as last saved instead (a named project only). */
export type RecoverAnswer = 'restore' | 'discard' | 'later' | 'lastSave';
const [askRec, setAskRec] = createSignal<{ savedMs: number; openPath: string | null; project: string | null; done: (a: RecoverAnswer) => void } | null>(null);

/**
 * "Synkopa closed unexpectedly…": restore the project, delete it, or keep it for the next start.
 * `openPath`: the project file open now (e.g. the one just opened from Explorer), which a
 * restore replaces in this window; the question says so.
 */
/** `project`: the file the recovered changes belong to (null: a project that was never saved). */
export function confirmRecover(savedMs: number, openPath: string | null = null, project: string | null = null): Promise<RecoverAnswer> {
  return new Promise(res => setAskRec({ savedMs, openPath, project, done: a => { setAskRec(null); res(a); } }));
}

/** One plugin (or sound) of a dropped preset file that could not be loaded, and why. */
export interface MissingPlugin { name: string; why: string }
const [missing, setMissing] = createSignal<{ preset: string; loaded: string[]; list: MissingPlugin[] } | null>(null);
/** After a preset file was dropped: what loaded, and every plugin that is missing (FL-only, or a VST not installed here). */
export function showMissingPlugins(preset: string, loaded: string[], list: MissingPlugin[]) { setMissing({ preset, loaded, list }); }

const fileName = (path: string) => path.split(/[\\/]/).pop()!;
const when = (ms: number) => new Date(ms).toLocaleString(lang() === 'pl' ? 'pl-PL' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export function ConfirmDialog() {
  return (<>
    <Show when={missing()}>
      {q => (
        <DialogBoundary name="Missing plugins" close={() => setMissing(null)} z={300}>
        <div class="overlay" style={{ 'z-index': 300 }} onPointerDown={() => setMissing(null)}>
          <div class="dialog dlgsm infpop warn" role="alertdialog" aria-labelledby="miss-hd" ref={el => modal(el, { close: () => setMissing(null) })} onPointerDown={e => e.stopPropagation()}>
            <div class="hd">
              <i class="ipic" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 16H3z M12 10v4 M12 17v.5" /></svg></i>
              <span id="miss-hd">{q().list.length === 1 ? '1 plugin is missing' : q().list.length + ' plugins are missing'}</span>
              <button aria-label={t('d.upd.btn.close')} onClick={() => setMissing(null)}>×</button>
            </div>
            <p class="dlgtext">
              From <b>{q().preset}</b>{q().loaded.length ? ', these loaded: ' + q().loaded.join(', ') + '.' : ', nothing could be loaded.'} {q().list.length === 1 ? 'This did not:' : 'These did not:'}
            </p>
            <div class="ipcard" style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'align-items': 'stretch' }}>
              <span class="iplab">MISSING</span>
              <For each={q().list}>{m => (
                <div style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
                  <b>{m.name}</b>
                  <span class="ipmeta">{m.why}</span>
                </div>
              )}</For>
            </div>
            <div class="dlgfoot">
              <span class="ipgrow" />
              <button class="smallbtn primary" data-autofocus onClick={() => setMissing(null)}>OK</button>
            </div>
          </div>
        </div>
        </DialogBoundary>
      )}
    </Show>
    <Show when={askRec()}>
      {q => (
        <DialogBoundary name={t('d.ui.recover')} close={() => q().done('later')} z={300}>
        <div class="overlay" style={{ 'z-index': 300 }}>
          <div class="dialog dlgsm infpop ok" role="alertdialog" aria-labelledby="rec-hd" ref={el => modal(el, { close: () => q().done('later') })}
            onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); q().done('restore'); } }}>
            <div class="hd">
              <i class="ipic" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg></i>
              <span id="rec-hd">{t('d.ui.recover')}</span>
              <button title={t('d.ui.recover.later.tip')} aria-label={t('d.upd.btn.close')} onClick={() => q().done('later')}>×</button>
            </div>
            <p class="dlgtext">
              {q().project ? t('d.ui.recover.bodyNamed', { when: when(q().savedMs), name: t('d.ui.named', { name: fileName(q().project!) }) }) : t('d.ui.recover.body', { when: when(q().savedMs) })}
              <Show when={q().openPath}>{p => <> {t('d.ui.recover.replaces', { name: t('d.ui.named', { name: fileName(p()) }) })}</>}</Show>
            </p>
            <div class="ipcard">
              <span class="iplab">BACKUP</span>
              <b>{q().project ? fileName(q().project!) : t('d.ui.unnamed')}</b>
              <span class="ipmeta">{when(q().savedMs)}</span>
            </div>
            <div class="dlgfoot">
              <button class="smallbtn danger quiet" onClick={() => q().done('discard')}>{t('d.ui.recover.discard')}</button>
              <span class="ipgrow" />
              <button class="smallbtn" title={t('d.ui.recover.later.tip')} onClick={() => q().done('later')}>{t('d.ui.recover.later')}</button>
              <Show when={q().project}>{p => (
                <button class="smallbtn" title={t('d.ui.recover.lastSave.tip', { name: fileName(p()) })} onClick={() => q().done('lastSave')}>{t('d.ui.recover.lastSave')}</button>
              )}</Show>
              <button class="smallbtn primary" data-autofocus onClick={() => q().done('restore')}>{t('d.ui.recover.restore')}</button>
            </div>
          </div>
        </div>
        </DialogBoundary>
      )}
    </Show>
    <Show when={ask()}>
      {q => (
        <DialogBoundary name={t('d.ui.unsaved')} close={() => q().done('cancel')} z={300}>
        <div class="overlay" style={{ 'z-index': 300 }} onPointerDown={() => q().done('cancel')}>
          <div class="dialog dlgsm infpop warn" role="alertdialog" aria-labelledby="unsaved-hd" ref={el => modal(el, { close: () => q().done('cancel') })} onPointerDown={e => e.stopPropagation()}
            onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); q().done('save'); } }}>
            <div class="hd"><i class="ipic" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h11l3 3v13H5z M8 4v5h8V4 M8 14h8 M8 17h5" /></svg></i><span id="unsaved-hd">{t('d.ui.unsaved')}</span><button aria-label={t('d.upd.btn.close')} onClick={() => q().done('cancel')}>×</button></div>
            <p class="dlgtext">
              {t('d.ui.unsaved.body', { name: S.path ? t('d.ui.named', { name: fileName(S.path) }) : t('d.ui.unnamed'), what: q().what })}
            </p>
            <div class="dlgfoot">
              <button class="smallbtn" onClick={() => q().done('cancel')}>{t('d.ui.cancel')}</button>
              <button class="smallbtn danger" onClick={() => q().done('discard')}>{t('d.ui.discard')}</button>
              <button class="smallbtn primary" data-autofocus onClick={() => q().done('save')}>{t('d.ui.save')}</button>
            </div>
          </div>
        </div>
        </DialogBoundary>
      )}
    </Show>
  </>);
}
