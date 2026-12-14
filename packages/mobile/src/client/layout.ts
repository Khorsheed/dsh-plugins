/** Window dimensions stay stable when only the visual keyboard viewport shrinks. */
export function fitsLibrary(win: Pick<Window, 'innerWidth' | 'innerHeight'>): boolean {
  return win.innerWidth >= 960 || (win.innerWidth >= 768 && win.innerHeight >= 600)
}

/** iPad Safari may advertise a Mac and a fine pointer with a trackpad attached. */
export function appleTouchDevice(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>): boolean {
  return /iPhone|iPad|iPod/i.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}
