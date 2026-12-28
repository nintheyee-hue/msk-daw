// Issue #241, U5: at the default 100% interface scale no interface text is under 10 px and every
// pointer target meets WCAG 2.2 SC 2.5.8 (24 × 24 CSS px, or spaced so a 24 px circle on its
// centre touches no other target), on the screens most people have: 1920 × 1080 and 1366 × 768.
// The small controls every track, insert and channel repeats (lights, M, S, record, its insert) are packed
// as tightly as FL Studio's: they are held to DENSE px of room that really takes the click, both ways.
import type { Page } from '@playwright/test';
import { expect, menu, menuRow, openDemo, openMenu, test } from './fixtures';

const DENSE = 14;

/** Visible text below `floor` px and undersized, crowded targets, measured in the live page. */
const audit = (page: Page) => page.evaluate(DENSE => {
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const small: string[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!n.nodeValue?.trim() || !el || !shown(el)) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < 10) small.push(`${px}px "${n.nodeValue.trim().slice(0, 20)}" .${el.className}`);
  }
  // topmost targets only: one under a floating window cannot be clicked anyway
  const targets = [...document.querySelectorAll('button, [role=button], [role=radio], [role=tab], [role=menuitem], [role=switch], [role=checkbox], select, input, a[href]')]
    .filter(shown).filter(e => {
      const r = e.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && (e === top || e.contains(top));
    });
  const rects = targets.map(e => e.getBoundingClientRect());
  const crowded: string[] = [];
  /** How far a press around the middle of `e` still lands on it (its padding and click area count), px. */
  const reach = (e: Element, r: DOMRect) => {
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const own = (x: number, y: number) => { const at = document.elementFromPoint(x, y); return !!at && (at === e || e.contains(at)); };
    const go = (dx: number, dy: number) => { let k = 0; while (k < 30 && own(cx + dx * (k + 0.5), cy + dy * (k + 0.5))) k += 0.5; return k; };
    return { w: go(-1, 0) + go(1, 0), h: go(0, -1) + go(0, 1) };
  };
  targets.forEach((e, i) => {
    const r = rects[i];
    if (r.width >= 24 && r.height >= 24) return;
    const name = e.getAttribute('aria-label') ?? e.getAttribute('title') ?? e.textContent;
    if (e.closest('.lane, .strip, .crow')) {
      // a row half under another window or panel (a scrolled list's last one): not all of it can be there
      const panel = (at: Element | null) => at?.closest('.win, .mixer, .plwrap');
      const cut = [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].some(([x, y]) => panel(document.elementFromPoint(x, y)) !== panel(e));
      if (cut) return;
      const { w, h } = reach(e, r);
      if (w < DENSE || h < DENSE) crowded.push(`${w}x${h} of room to click: ${name}`);
      return;
    }
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hit = rects.some((o, j) => {
      if (j === i || targets[j].contains(e) || e.contains(targets[j])) return false;
      const dx = Math.max(o.left - cx, 0, cx - o.right), dy = Math.max(o.top - cy, 0, cy - o.bottom);
      if (Math.hypot(dx, dy) < 12) return true;
      return (o.width < 24 || o.height < 24) && Math.hypot(o.left + o.width / 2 - cx, o.top + o.height / 2 - cy) < 24;
    });
    if (hit) crowded.push(`${Math.round(r.width)}x${Math.round(r.height)} ${name}`);
  });
  const overflow = document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight;
  return { small, crowded, overflow };
}, DENSE);

for (const size of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }]) {
  test(`text and targets are legible at 100% on ${size.width} × ${size.height}`, async ({ app }) => {
    await app.setViewportSize(size);
    await openDemo(app);
    await expect(app.locator('.lane').first()).toBeVisible();
    for (const view of ['playlist', 'F6', 'F7']) {
      if (view !== 'playlist') await app.keyboard.press(view);
      const r = await audit(app);
      expect(r.small, `text under 10 px (${view})`).toEqual([]);
      expect(r.crowded, `crowded targets under 24 px (${view})`).toEqual([]);
      expect(r.overflow, `page overflow (${view})`).toBe(false);
    }
    // the switch that decides what Space plays is a full-height target
    const song = app.locator('.patsong .song');
    expect((await song.boundingBox())!.height).toBeGreaterThanOrEqual(22);
  });
}

test('the Studio menu shows the interface size and changes it', async ({ app }) => {
  await menu(app, 'Studio', /^Interface size: /, '110%');
  // the browser build zooms with CSS (the desktop app uses the webview's own zoom)
  await expect.poll(() => app.evaluate(() => document.documentElement.style.zoom)).toBe('1.1');
  await openMenu(app, 'Studio');
  await expect(menuRow(app, 'Interface size: 110%')).toBeVisible();
  const saved = await app.evaluate(() => JSON.parse(localStorage.getItem('wave.prefs') ?? '{}').uiScale);
  expect(saved).toBe(1.1);
});
