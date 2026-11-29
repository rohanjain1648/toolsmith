import type { ToolListing } from './tool';

/** Agent-facing copy for one tool. Anything omitted keeps the base copy. */
export interface ToolCopy {
  description?: string;
  params?: Record<string, string>;
}

/** The value of a copy flag: copy for any subset of a server's tools. */
export interface CopyBundle {
  version: 1;
  tools: Record<string, ToolCopy>;
}

/** Flagsmith's default limit for a string flag value (FEATURE_VALUE_LIMIT). */
export const MAX_COPY_CHARS = 20_000;

function emptyBundle(): CopyBundle {
  return { version: 1, tools: {} };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read a copy bundle from a flag value. Never throws: anything unusable falls
 * back to the base copy (an empty bundle) and is reported as a warning, so a
 * bad flag edit can never take an MCP server down.
 */
export function parseCopyBundle(raw: unknown): { bundle: CopyBundle; warnings: string[] } {
  const fail = (warning: string) => ({ bundle: emptyBundle(), warnings: [warning] });

  let value: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_COPY_CHARS) {
      return fail(`Copy bundle is ${raw.length} chars; the limit is ${MAX_COPY_CHARS}. Using base copy.`);
    }
    try {
      value = JSON.parse(raw);
    } catch {
      return fail('Copy bundle is not valid JSON; using base copy.');
    }
  } else if (isPlainObject(raw)) {
    const size = JSON.stringify(raw).length;
    if (size > MAX_COPY_CHARS) {
      return fail(`Copy bundle is ${size} chars; the limit is ${MAX_COPY_CHARS}. Using base copy.`);
    }
  }

  if (!isPlainObject(value)) return fail('Copy bundle must be a JSON object; using base copy.');
  if (value.version !== 1) {
    return fail(`Unsupported copy bundle version ${JSON.stringify(value.version)}; using base copy.`);
  }
  if (!isPlainObject(value.tools)) return fail('Copy bundle has no "tools" object; using base copy.');

  const warnings: string[] = [];
  const tools: Record<string, ToolCopy> = {};
  for (const [name, entry] of Object.entries(value.tools)) {
    if (!isPlainObject(entry)) {
      warnings.push(`Copy for tool "${name}" must be an object; ignored.`);
      continue;
    }
    const copy: ToolCopy = {};
    if (entry.description !== undefined) {
      if (typeof entry.description === 'string') copy.description = entry.description;
      else warnings.push(`Description for tool "${name}" must be a string; ignored.`);
    }
    if (entry.params !== undefined) {
      if (!isPlainObject(entry.params)) {
        warnings.push(`Params for tool "${name}" must be an object; ignored.`);
      } else {
        const params: Record<string, string> = {};
        for (const [param, text] of Object.entries(entry.params)) {
          if (typeof text === 'string') params[param] = text;
          else warnings.push(`Description for parameter "${param}" on tool "${name}" must be a string; ignored.`);
        }
        if (Object.keys(params).length > 0) copy.params = params;
      }
    }
    tools[name] = copy;
  }
  return { bundle: { version: 1, tools }, warnings };
}

/**
 * Overlay a copy bundle onto base listings: tool descriptions and parameter
 * descriptions only. Schemas (types, required fields) are never changed, so
 * every variant shares the same real contract. `base` is not mutated.
 */
export function applyCopy(
  base: readonly ToolListing[],
  bundle: CopyBundle,
): { tools: ToolListing[]; warnings: string[] } {
  const warnings: string[] = [];
  const known = new Set(base.map((tool) => tool.name));
  for (const name of Object.keys(bundle.tools)) {
    if (!known.has(name)) warnings.push(`Copy names unknown tool "${name}"; ignored.`);
  }

  const tools = base.map((tool): ToolListing => {
    const copy = bundle.tools[tool.name];
    const properties = Object.fromEntries(
      Object.entries(tool.inputSchema.properties).map(([key, schema]) => [key, { ...schema }]),
    );
    for (const [param, text] of Object.entries(copy?.params ?? {})) {
      const property = properties[param];
      if (property === undefined) {
        warnings.push(`Copy names unknown parameter "${param}" on tool "${tool.name}"; ignored.`);
        continue;
      }
      property.description = text;
    }
    const inputSchema = { ...tool.inputSchema, properties };
    if (tool.inputSchema.required) inputSchema.required = [...tool.inputSchema.required];
    return { name: tool.name, description: copy?.description ?? tool.description, inputSchema };
  });
  return { tools, warnings };
}
