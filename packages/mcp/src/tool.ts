import { z } from 'zod';

export type JsonSchema = Record<string, unknown>;

export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
}

/** What an agent sees for one tool in `tools/list`. */
export interface ToolListing {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
}

export interface ToolContext<C> {
  /** the Flagsmith identity of the agent session */
  identity: string;
  /** the copy variant this session was served */
  variant: string;
  /** host-provided per-session context, e.g. a data store */
  context: C;
}

/** A handler either succeeds or rejects the request with an agent-readable reason. */
export type ToolResult = { ok: true; data: unknown } | { ok: false; message: string };

export type AnyZodObject = z.ZodObject<z.ZodRawShape>;

export interface ToolDefinition<C> {
  readonly name: string;
  /** the base (fallback) description; variants override it through the flag */
  readonly description: string;
  /** the real contract, identical for every copy variant */
  readonly input: AnyZodObject;
  handler(args: unknown, ctx: ToolContext<C>): ToolResult | Promise<ToolResult>;
}

export function defineTool<C, S extends AnyZodObject>(definition: {
  name: string;
  description: string;
  input: S;
  handler: (args: z.infer<S>, ctx: ToolContext<C>) => ToolResult | Promise<ToolResult>;
}): ToolDefinition<C> {
  return definition as ToolDefinition<C>;
}

/** The base listing for a tool: its description plus the JSON Schema of its contract. */
export function toListing(definition: ToolDefinition<never>): ToolListing {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(definition.input, { io: 'input' }) as Record<
    string,
    unknown
  >;
  const inputSchema: ToolInputSchema = {
    ...schema,
    type: 'object',
    properties: (schema.properties ?? {}) as Record<string, JsonSchema>,
    additionalProperties: false,
  };
  return { name: definition.name, description: definition.description, inputSchema };
}
