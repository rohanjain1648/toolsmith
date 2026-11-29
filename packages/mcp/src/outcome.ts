import type { z } from 'zod';

/** How a tool call ended, from the agent's point of view. */
export type Outcome =
  /** the call did what was asked */
  | 'ok'
  /** the arguments broke the tool's contract (types, formats, unknown keys) */
  | 'invalid_arguments'
  /** the arguments were well-formed but the request was refused by a business rule */
  | 'rejected'
  /** the agent called a tool that does not exist */
  | 'unknown_tool'
  /** the tool crashed */
  | 'exception';

/** An agent-readable summary of every contract violation, naming each field. */
export function describeZodError(error: z.ZodError): string {
  const parts = error.issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  return `Invalid arguments: ${parts.join('; ')}`;
}
