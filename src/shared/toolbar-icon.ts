// The toolbar icon's files. The open ones are named in full because
// test/packaging.test.mjs reads them here to know they're loaded.
export const OPEN_ICON = {
  16: 'images/icon16-open.png',
  32: 'images/icon32-open.png',
  48: 'images/icon48-open.png',
};

/**
 * Full addresses for setIcon. Firefox's getManifest hands back the manifest's
 * icon paths as full moz-extension:// addresses and Chrome's as written, so each
 * is resolved against the extension's root, which leaves a full one alone.
 */
export function iconPaths(files: Record<string, string>, root: string, suffix = ''): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([px, file]) => [px, new URL(file + suffix, root).href]));
}
