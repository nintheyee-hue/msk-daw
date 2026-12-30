// Session DNA (Infinite Canvas look): the song's identity under its name in the top bar: genre,
// tempo, key, mic and a line of notes. Click it to edit (saved with the song, one undo step);
// "Save as template" keeps the whole setup as a starting point for new songs.
import { For, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import { createSignal } from '../lib/reactive';
import { commit } from '../state/edit';
import { S } from '../state/store';
import { openRename, say } from '../state/ui';
import { modal } from '../ui/modal';
import * as A from '../state/actions';
import { baseName } from '../lib/format';
import { NOTE_NAMES } from '../lib/pitch';
import { DNA_NOTES_MAX, DNA_SHORT_MAX, type SessionDna } from '../api/types';

const GENRES = ['Trap', 'R&B', 'Drill', 'Hip-hop', 'Boom bap', 'Afro', 'Pop', 'Lo-fi', 'House', 'Rock'];

const keyText = () => S.project.key == null ? '' : NOTE_NAMES[S.project.key] + ((S.project.scale ?? 1) === 2 ? ' minor' : ' major');

export function DnaLine() {
  const [edit, setEdit] = createSignal<{ x: number; y: number } | null>(null);
  const d = (): SessionDna => S.project.dna ?? {};
  const bits = () => [d().genre, Math.round(S.project.bpm) + ' bpm', keyText(), d().mic].filter(Boolean) as string[];
  const open = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setEdit({ x: r.left, y: r.bottom + 8 }); };
  return (
    <>
      <button type="button" class="dna-line" title="Session DNA: what this song is. Click to edit" onClick={open}>
        <For each={bits()}>{(b, i) => <><Show when={i() > 0}><i>·</i></Show><span>{b}</span></>}</For>
        <Show when={d().notes}><i>·</i><em>✎ {d().notes!.split('\n')[0]}</em></Show>
        <Show when={!d().genre && !d().mic && !d().notes}><i>·</i><em>+ Genre, mic, notes</em></Show>
      </button>
      <Show when={edit()}>{p => <DnaEditor x={p().x} y={p().y} close={() => setEdit(null)} />}</Show>
    </>
  );
}

function DnaEditor(props: { x: number; y: number; close: () => void }) {
  const cur = S.project.dna ?? {};
  const [genre, setGenre] = createSignal(cur.genre ?? '');
  const [mic, setMic] = createSignal(cur.mic ?? '');
  const [notes, setNotes] = createSignal(cur.notes ?? '');
  const save = () => {
    const dna: SessionDna = {};
    if (genre().trim()) dna.genre = genre().trim().slice(0, DNA_SHORT_MAX);
    if (mic().trim()) dna.mic = mic().trim().slice(0, DNA_SHORT_MAX);
    if (notes().trim()) dna.notes = notes().trim().slice(0, DNA_NOTES_MAX);
    void commit([{ op: 'setDna', dna }], 'Session DNA');
    say('Session DNA saved with the song');
    props.close();
  };
  const template = () => {
    save();
    const suggested = S.path ? baseName(S.path).replace(/\.(msk|synkopa|wave)$/i, '') : (genre() || 'My template');
    openRename(24, 40, suggested, v => void A.templateSave(v), 'Save as template');
  };
  return (
    <Portal mount={document.body}>
      <div class="dna-back" onPointerDown={props.close} />
      <div class="dna-pop" role="dialog" aria-label="Session DNA" ref={el => modal(el, { close: props.close })} style={{ left: Math.min(props.x, window.innerWidth - 420) + 'px', top: props.y + 'px' }}
        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); }}>
        <div class="dna-h">Session DNA<small>saved with this song</small></div>
        <label>Genre</label>
        <div class="dna-chips">
          <For each={GENRES}>{g => <button type="button" class={{ on: genre() === g }} onClick={() => setGenre(genre() === g ? '' : g)}>{g}</button>}</For>
        </div>
        <input type="text" value={genre()} maxlength={DNA_SHORT_MAX} placeholder="or type your own" onInput={e => setGenre(e.currentTarget.value)} />
        <label>Mic / input</label>
        <input type="text" value={mic()} maxlength={DNA_SHORT_MAX} placeholder="e.g. SM7B → Larp In 1" onInput={e => setMic(e.currentTarget.value)} />
        <label>Notes</label>
        <textarea rows={4} value={notes()} maxlength={DNA_NOTES_MAX} placeholder="e.g. hook needs doubles, 808 slide on bar 8" onInput={e => setNotes(e.currentTarget.value)} />
        <div class="dna-meta">Tempo {Math.round(S.project.bpm)} bpm · Key {keyText() || 'none'} (change them in the bottom bar / Piano roll)</div>
        <div class="dna-acts">
          <button type="button" class="dna-ghost" onClick={template} title="Save this song's whole setup (tracks, mixer, effects, DNA) as a template for new songs">Save as template</button>
          <span style={{ flex: '1' }} />
          <button type="button" class="dna-ghost" onClick={props.close}>Cancel</button>
          <button type="button" class="dna-save" onClick={save}>Save</button>
        </div>
      </div>
    </Portal>
  );
}
