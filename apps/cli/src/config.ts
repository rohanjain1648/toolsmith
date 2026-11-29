import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const ENTRY = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/** Parse KEY=VALUE lines; comments and blank lines are ignored, surrounding quotes stripped. */
export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const match = ENTRY.exec(line);
    if (match === null) continue;
    let value = (match[2] ?? '').trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[match[1]!] = value;
  }
  return values;
}

const formatValue = (value: string) => (/[\s#"']/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);

/** Set keys in an env file's text: existing lines are updated in place, new keys appended. */
export function mergeEnvFile(text: string, updates: Record<string, string>): string {
  const lines = text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/);
  const pending = new Map(Object.entries(updates));
  const merged = lines.map((line) => {
    if (/^\s*#/.test(line)) return line;
    const match = ENTRY.exec(line);
    const key = match?.[1];
    if (key === undefined || !pending.has(key)) return line;
    const value = pending.get(key)!;
    pending.delete(key);
    return `${key}=${formatValue(value)}`;
  });
  for (const [key, value] of pending) merged.push(`${key}=${formatValue(value)}`);
  return `${merged.join('\n')}\n`;
}

/** Write updates into `.env`, starting from `.env.example` when there is no `.env` yet. */
export function updateEnvFile(updates: Record<string, string>, path = '.env', templatePath = '.env.example'): void {
  const base = existsSync(path)
    ? readFileSync(path, 'utf8')
    : existsSync(templatePath)
      ? readFileSync(templatePath, 'utf8')
      : '';
  writeFileSync(path, mergeEnvFile(base, updates));
}

/** Values from `.env`, overridden by non-empty process environment variables. */
export function loadEnv(path = '.env'): Record<string, string | undefined> {
  const fromFile = existsSync(path) ? parseEnvFile(readFileSync(path, 'utf8')) : {};
  const fromProcess = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined && value !== ''));
  return { ...fromFile, ...fromProcess };
}
