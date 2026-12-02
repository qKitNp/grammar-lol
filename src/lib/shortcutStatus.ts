export type ShortcutStatus =
  | { state: "permissions_missing"; accessibility: boolean; input_monitoring: boolean }
  | { state: "listener_unavailable" }
  | { state: "ready" };

export function shortcutWarning(status: ShortcutStatus) {
  if (status.state === "ready") return undefined;
  if (status.state === "listener_unavailable") {
    return {
      title: "Keyboard shortcut unavailable",
      description: "The global keyboard listener could not start. This does not mean permissions are missing. Automatic live suggestions run separately from the shortcut.",
    };
  }
  if (status.accessibility) return undefined;
  return {
    title: "macOS is denying Accessibility access",
    description: "This running copy is denied Accessibility access. If the switch is already on, the saved permission may belong to another or rebuilt copy. A separate Input Monitoring grant is not required.",
  };
}
