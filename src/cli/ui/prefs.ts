/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/ui/prefs.ts (Settings -> TUI: interface switches every screen reads)
 *
 * The values live in router.json (RouterConfig.ui); App copies them here on every render, so Menu,
 * chromeFor and the screens read one module-level object instead of threading a prop through each. */

export interface UiPrefs {
  disableBadges: boolean;
  disableNotes: boolean;
  hideDesktop: boolean;
}

export const uiPrefs: UiPrefs = { disableBadges: false, disableNotes: false, hideDesktop: false };

export function setUiPrefs(p: Partial<UiPrefs>) {
  uiPrefs.disableBadges = p.disableBadges === true;
  uiPrefs.disableNotes = p.disableNotes === true;
  uiPrefs.hideDesktop = p.hideDesktop === true;
}
