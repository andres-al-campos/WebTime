// Who holds the page's blur and keyboard.
//
// The pause screen, the two popups and the nudge share one blur layer, and the
// dialogs sit inside it. Each used to hide the layer as it closed, taking
// whatever else was up with it: an average popup left unseen, still holding the
// clock and swallowing the end-session shortcut. So each now takes a hold, and
// the layer goes only with the last one.

export type DialogName = 'gate' | 'end-session' | 'average-popup';

/** The nudge blurs the page too, but asks nothing and leaves the keyboard alone. */
export type Holder = DialogName | 'nudge';

/**
 * One dialog at a time: the dialogs `next` closes as it opens, or null if it
 * must not open. The pause screen means there is no session, so it replaces
 * whatever was asking about one. Anything else waits its turn by not opening.
 */
export function dialogsToClose(next: DialogName, open: readonly DialogName[]): DialogName[] | null {
  const others = open.filter(d => d !== next);
  if (next === 'gate') return others;
  return open.length ? null : [];
}

export interface ScreenEffects {
  show(): void;
  /** `resumeMedia`: whether what the blur paused plays again. */
  hide(resumeMedia: boolean): void;
  blockKeys(blocked: boolean): void;
}

export function createScreen(effects: ScreenEffects) {
  const holders = new Set<Holder>();
  const dialogs = () => [...holders].filter((h): h is DialogName => h !== 'nudge');

  return {
    /** The dialogs up now. */
    dialogs,
    hold(holder: Holder): void {
      holders.add(holder);
      effects.show();
      if (holder !== 'nudge') effects.blockKeys(true);
    },
    release(holder: Holder, resumeMedia = true): void {
      if (!holders.delete(holder)) return;
      if (!dialogs().length) effects.blockKeys(false);
      if (!holders.size) effects.hide(resumeMedia);
    },
  };
}
