import { readFileSync } from 'node:fs';
import { parseCopyBundle, type CopyBundle } from '@toolsmith/mcp';

/** The copy variants shipped in `apps/shopdesk/copy/`. `control` is also the base copy. */
export const COPY_NAMES = ['control', 'guided'] as const;
export type CopyName = (typeof COPY_NAMES)[number];

export function copyFileUrl(name: CopyName): URL {
  return new URL(`../../copy/${name}.json`, import.meta.url);
}

/** The copy bundle as a compact JSON string, ready to be a Flagsmith flag value. */
export function loadCopyText(name: CopyName): string {
  return JSON.stringify(JSON.parse(readFileSync(copyFileUrl(name), 'utf8')));
}

/** The copy bundle; throws if a file in the repo is not a valid bundle. */
export function loadCopy(name: CopyName): CopyBundle {
  const { bundle, warnings } = parseCopyBundle(loadCopyText(name));
  if (warnings.length > 0) throw new Error(`copy/${name}.json is not a valid copy bundle: ${warnings.join(' ')}`);
  return bundle;
}
