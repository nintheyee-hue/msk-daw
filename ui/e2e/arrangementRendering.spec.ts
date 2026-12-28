import type { StateDto } from '../src/api/types';
import { booted, engine, expect, test } from './fixtures';

test('a sparse engine clip move paints the same grid and overlap markers as a full repaint', async ({ app }) => {
  // reading a canvas back makes the browser draw it another way from some later frame on (off the graphics
  // card), a shade different: draw them all that way from the start
  await app.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, k: string, o?: object) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, k: string, o?: object) { return get.call(this, k, k === '2d' ? { ...o, willReadFrequently: true } : o); } as never;
  });
  await app.reload();
  await booted(app);
  const dto = await engine(app);
  const a = dto.project.clips.find(c => c.kind === 'pat')!;
  const b = { ...a, id: dto.project.nextId++, start: 5, track: 0 };
  a.start = 0; a.track = 0; a.len = b.len = 4;
  dto.project.clips = [a, b];
  const result = await app.evaluate(async (state: StateDto) => {
    const url = '/src/state/store.ts';
    const { replaceState } = await import(/* @vite-ignore */ url);
    const frame = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const pixels = () => Array.from(document.querySelectorAll<HTMLCanvasElement>('.gridArea canvas.gridCanvas'),
      c => c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data);
    const apply = async () => { replaceState(structuredClone(state)); await frame(); };
    // every font is in: one that arrives later repaints the names
    await Promise.all([...document.fonts].map(f => f.load().catch(() => null)));
    await document.fonts.ready;
    await apply();
    await apply();
    const repaint = async () => { state.project.bpm++; await apply(); state.project.bpm--; await apply(); return pixels(); };
    const before = pixels();
    state.project.clips[1].start = 0;
    await apply();
    const sparse = pixels();
    // Two tempo changes force the grid to repaint and restore the exact same project.
    const full = await repaint();
    return {
      changed: sparse.map((s, i) => s.some((v, j) => v !== before[i][j])),
      // Chromium can round a clipped antialiased corner a level or two (of 255) differently.
      equivalent: full.map((s, i) => s.length === sparse[i].length && s.every((v, j) => Math.abs(v - sparse[i][j]) <= 2)),
    };
  }, dto);
  expect(result).toEqual({ changed: [true, true], equivalent: [true, true] });
});

test('the Browser pattern preview follows a local note edit and an engine restore of the same pattern', async ({ app }) => {
  const state = await engine(app);
  const index = state.project.patterns.findIndex(p => p.notes.length > 0);
  expect(index).toBeGreaterThanOrEqual(0);
  const preview = app.locator('.browser .pitem .pprev').nth(index);
  await expect(preview).toHaveAttribute('src', /^data:image\/png/);
  const original = await preview.getAttribute('src');
  await app.evaluate(async ({ pattern }) => {
    const url = '/src/state/store.ts';
    const { applyLocal } = await import(/* @vite-ignore */ url);
    applyLocal([{ op: 'putPattern', pattern: { ...pattern, notes: [] } }]);
  }, { pattern: state.project.patterns[index] });
  await expect(preview).not.toHaveAttribute('src', original!);
  await app.evaluate(async dto => {
    const url = '/src/state/store.ts';
    const { replaceState } = await import(/* @vite-ignore */ url);
    replaceState(dto);
  }, state);
  await expect(preview).toHaveAttribute('src', original!);
});

test('reordering drum channels updates the rows of an otherwise unchanged Browser preview', async ({ app }) => {
  const state = await engine(app);
  const [a, b] = state.project.channels!;
  const pattern = state.project.patterns[0];
  pattern.notes = [{ ch: a.id, step: 0, len: 1 }, { ch: b.id, step: 4, len: 1 }];
  const apply = () => app.evaluate(async dto => {
    const url = '/src/state/store.ts';
    const { replaceState } = await import(/* @vite-ignore */ url);
    replaceState(dto);
  }, state);
  const preview = app.locator('.browser .pitem .pprev').first();
  await apply();
  await expect(preview).toHaveAttribute('src', /^data:image\/png/);
  const original = await preview.getAttribute('src');
  const channels = state.project.channels!;
  [channels[0], channels[1]] = [b, a];
  await apply();
  await expect(preview).not.toHaveAttribute('src', original!);
  [channels[0], channels[1]] = [a, b];
  await apply();
  await expect(preview).toHaveAttribute('src', original!);
});
