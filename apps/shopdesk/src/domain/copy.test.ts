import { MAX_COPY_CHARS, parseCopyBundle, toListing, type ToolDefinition } from '@toolsmith/mcp';
import { describe, expect, it } from 'vitest';
import { COPY_NAMES, loadCopy, loadCopyText } from './copy';
import { createShopdeskTools } from './tools';

const listings = createShopdeskTools().map((tool) => toListing(tool as ToolDefinition<never>));

describe('copy variants', () => {
  for (const name of COPY_NAMES) {
    it(`${name} covers every tool and param`, () => {
      const bundle = loadCopy(name);
      expect(Object.keys(bundle.tools).sort()).toEqual(listings.map((listing) => listing.name).sort());
      for (const listing of listings) {
        const copy = bundle.tools[listing.name]!;
        expect(copy.description?.trim().length).toBeGreaterThan(0);
        expect(Object.keys(copy.params ?? {}).sort()).toEqual(Object.keys(listing.inputSchema.properties).sort());
        for (const text of Object.values(copy.params ?? {})) expect(text.trim().length).toBeGreaterThan(0);
      }
    });

    it(`${name} parses without warnings and fits the flag value limit`, () => {
      const text = loadCopyText(name);
      expect(text.length).toBeLessThanOrEqual(MAX_COPY_CHARS);
      expect(parseCopyBundle(text).warnings).toEqual([]);
    });
  }

  it('guided tool descriptions stay within 900 chars', () => {
    for (const copy of Object.values(loadCopy('guided').tools)) {
      expect(copy.description!.length).toBeLessThanOrEqual(900);
    }
  });

  it('guided differs from control for every tool', () => {
    const control = loadCopy('control');
    const guided = loadCopy('guided');
    for (const name of Object.keys(control.tools)) {
      expect(guided.tools[name]!.description).not.toBe(control.tools[name]!.description);
    }
  });
});
