import { describe, expect, it } from 'vitest';
import { mergeEnvFile, parseEnvFile } from './config';

describe('parseEnvFile', () => {
  it('reads keys, ignores comments and blank lines, strips quotes', () => {
    expect(parseEnvFile('# comment\nA=1\n\nB="two words"\nC=\nexport D=4\n')).toEqual({ A: '1', B: 'two words', C: '', D: '4' });
  });
});

describe('mergeEnvFile', () => {
  it('replaces existing values in place and keeps comments', () => {
    const text = '# Flagsmith\nFLAGSMITH_ADMIN_KEY=\nPORT=3030\n';
    expect(mergeEnvFile(text, { FLAGSMITH_ADMIN_KEY: 'abc.def' })).toBe('# Flagsmith\nFLAGSMITH_ADMIN_KEY=abc.def\nPORT=3030\n');
  });

  it('appends keys that are not present yet', () => {
    expect(mergeEnvFile('PORT=3030\n', { FLAGSMITH_PROJECT_ID: '7' })).toBe('PORT=3030\nFLAGSMITH_PROJECT_ID=7\n');
    expect(mergeEnvFile('PORT=3030', { A: '1' })).toBe('PORT=3030\nA=1\n');
  });

  it('quotes values with spaces or hashes', () => {
    expect(mergeEnvFile('', { NAME: 'Tool smith', TAG: 'a#b' })).toBe('NAME="Tool smith"\nTAG="a#b"\n');
  });
});
