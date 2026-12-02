import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function hoverHarness() {
  const source = readFileSync(new URL("../extension/content.js", import.meta.url), "utf8");
  const callbacks = new Map<number, () => void>();
  let serial = 0;
  const card = { hidden: true, getBoundingClientRect: () => ({ left: 100, right: 380, top: 128, bottom: 280 }) };
  const opened: unknown[] = [];
  const api = runInNewContext(source.slice(source.indexOf("  let hoverRegions"), source.indexOf("  function draw()")) + `
    hoverRegions = [{ suggestion: { original: 'teh' }, box: { x: 100, y: 100, width: 30, height: 20 } }];
    ({ move: onPointerMove, key: onKeyDown, hide: hideCard, enter: keepCard, leave: leaveCard });
  `, {
    card,
    setTimeout: (fn: () => void) => { callbacks.set(++serial, fn); return serial; },
    clearTimeout: (id: number) => callbacks.delete(id),
    showCard: (suggestion: unknown) => { opened.push(suggestion); card.hidden = false; },
  });
  const tick = () => { const pending = [...callbacks.values()]; callbacks.clear(); pending.forEach(fn => fn()); };
  const move = (x: number, y: number, buttons = 0) => api.move({ clientX: x, clientY: y, buttons });
  return { api, card, opened, tick, move };
}
test("hovering the word above its underline opens a suggestion without a click", () => {
  const h = hoverHarness(); h.move(110, 105);
  expect(h.card.hidden).toBe(true); h.tick();
  expect(h.opened).toHaveLength(1); expect(h.card.hidden).toBe(false);
});
test("crossing the gap into the card cancels delayed dismissal", () => {
  const h = hoverHarness(); h.move(110, 105); h.tick();
  h.move(110, 125); h.move(110, 160); h.tick();
  expect(h.card.hidden).toBe(false);
  h.move(500, 300); h.tick(); expect(h.card.hidden).toBe(true);
});
test("leaving before the hover delay prevents opening", () => {
  const h = hoverHarness(); h.move(110, 105); h.move(500, 300); h.tick();
  expect(h.opened).toHaveLength(0);
});
test("dragging, Escape, and invalidation cancel pending cards", () => {
  for (const cancel of [(h: ReturnType<typeof hoverHarness>) => h.move(110, 105, 1),
    (h: ReturnType<typeof hoverHarness>) => h.api.key({ key: "Escape" }),
    (h: ReturnType<typeof hoverHarness>) => h.api.hide()]) {
    const h = hoverHarness(); h.move(110, 105); cancel(h); h.tick();
    expect(h.opened).toHaveLength(0); expect(h.card.hidden).toBe(true);
  }
});

test("pressed pointer movement on a correction button keeps the card available for click", () => {
  const h = hoverHarness(); h.move(110, 105); h.tick();
  h.move(110, 160); h.move(111, 161, 1); h.tick();
  expect(h.card.hidden).toBe(false);
  h.move(111, 161, 0); h.tick(); expect(h.card.hidden).toBe(false);
});
