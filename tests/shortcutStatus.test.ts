import { expect, test } from "bun:test";
import { shortcutWarning } from "../src/lib/shortcutStatus";

test("Accessibility is sufficient without a separate Input Monitoring grant", () => {
  const warning = shortcutWarning({ state: "permissions_missing", accessibility: true, input_monitoring: false });
  expect(warning).toBeUndefined();
});

test("listener failure does not claim permissions are missing", () => {
  expect(shortcutWarning({ state: "listener_unavailable" })?.title).toBe("Keyboard shortcut unavailable");
});

test("ready or fully granted status clears warnings", () => {
  expect(shortcutWarning({ state: "ready" })).toBeUndefined();
  expect(shortcutWarning({ state: "permissions_missing", accessibility: true, input_monitoring: true })).toBeUndefined();
});

test("missing Accessibility still blocks correction even with Input Monitoring", () => {
  expect(shortcutWarning({ state: "permissions_missing", accessibility: false, input_monitoring: true })?.title).toBe("macOS is denying Accessibility access");
});
