import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SetupState } from './setup';
import { readState, writeState } from './state';

const state: SetupState = {
  apiUrl: 'http://localhost:8000/api/v1/',
  projectId: 1,
  environmentKey: 'env',
  featureId: 2,
  flag: 'shopdesk_tool_copy',
  optionIds: { guided: 3 },
  metricIds: { 'Task success': 4 },
  primaryMetric: 'Task success',
  experimentId: 5,
  warehouseConnectionId: 6,
};

describe('setup state file', () => {
  it('returns null for a missing file', () => {
    expect(readState(join(mkdtempSync(join(tmpdir(), 'toolsmith-')), 'missing.json'))).toBeNull();
  });

  it('round-trips through a nested path it creates', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'toolsmith-')), 'deep', '.toolsmith', 'state.json');
    writeState(path, state);
    expect(readState(path)).toEqual(state);
  });
});
