/**
 * Starred DICOM tags, kept per user in the browser's localStorage. Every storage access is guarded:
 * a browser without localStorage (private mode, blocked site data) just forgets the stars, it never
 * breaks the viewer.
 */

const KEY_PREFIX = 'mnh.dicomTags.favorites.';
const DEFAULT_FAVORITES = ['(0010,0010)', '(0010,0020)', '(0008,0020)', '(0008,0060)', '(0008,103E)'];

/** The signed-in user's name from the viewer login cookie (the JWT's subject), or 'anonymous'. */
export function currentUser(cookieString) {
  try {
    const match = /(?:^|;\s*)mri_viewer_token=([^;]+)/.exec(cookieString || '');
    const payload = match && match[1].split('.')[1];
    if (!payload) {
      return 'anonymous';
    }
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const subject = JSON.parse(json).sub;
    return typeof subject === 'string' && subject ? subject : 'anonymous';
  } catch {
    return 'anonymous';
  }
}

export const storageKey = user => KEY_PREFIX + user;

/** The user's starred tags ('(GGGG,EEEE)'); a few common ones until they star their own. */
export function loadFavorites(storage, user) {
  try {
    const stored = storage && storage.getItem(storageKey(user));
    if (stored === null || stored === undefined) {
      return DEFAULT_FAVORITES.slice();
    }
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(tag => typeof tag === 'string') : DEFAULT_FAVORITES.slice();
  } catch {
    return DEFAULT_FAVORITES.slice();
  }
}

export function saveFavorites(storage, user, favorites) {
  try {
    storage && storage.setItem(storageKey(user), JSON.stringify(favorites));
  } catch {
    // Storage full or unavailable: the stars last until the page is closed.
  }
}

/** The list with the tag added, or removed when it was already there. */
export function toggleFavorite(favorites, tag) {
  return favorites.includes(tag) ? favorites.filter(t => t !== tag) : [...favorites, tag];
}

/** localStorage, or null where reading it throws (sandboxed frames, blocked site data). */
export function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
