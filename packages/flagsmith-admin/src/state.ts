import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SetupState } from './setup';

/** Default location of the ids `toolsmith setup` created. */
export const DEFAULT_STATE_PATH = '.toolsmith/state.json';

export function readState(path: string = DEFAULT_STATE_PATH): SetupState | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as SetupState;
}

export function writeState(path: string, state: SetupState): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}
