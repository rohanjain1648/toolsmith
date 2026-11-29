import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExternalProvider } from './types';

const BUILT_IN_TOOLS = 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite';

/**
 * Claude Code in headless mode as the agent: a real, unmodified MCP client
 * connecting to ShopDesk over HTTP with the run id as its identity header.
 */
export function createClaudeCodeProvider(model: string): ExternalProvider {
  return {
    kind: 'external',
    id: 'claude-code',
    model,
    run({ serverUrl, runId, prompt, system }) {
      const dir = mkdtempSync(join(tmpdir(), 'toolsmith-cc-'));
      const config = join(dir, 'mcp.json');
      writeFileSync(
        config,
        JSON.stringify({
          mcpServers: {
            shopdesk: {
              type: 'http',
              url: `${serverUrl.replace(/\/+$/, '')}/mcp`,
              headers: { 'x-agent-id': runId, 'x-agent-model': `claude-code:${model}` },
            },
          },
        }),
      );
      const args = [
        '-p',
        '--mcp-config', config,
        '--strict-mcp-config',
        '--allowedTools', 'mcp__shopdesk',
        '--disallowedTools', BUILT_IN_TOOLS,
        '--output-format', 'json',
        '--model', model,
      ];
      return new Promise((resolve, reject) => {
        const windows = process.platform === 'win32';
        const child = spawn(windows ? 'claude.cmd' : 'claude', args, { cwd: dir, shell: windows });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => (stdout += String(chunk)));
        child.stderr.on('data', (chunk) => (stderr += String(chunk)));
        child.on('error', reject);
        child.on('close', (code) => {
          // Windows can keep the folder busy for a moment after exit; a leftover temp dir is harmless.
          try {
            rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
          } catch {
            /* best effort */
          }
          try {
            const result = JSON.parse(stdout) as {
              result?: string;
              num_turns?: number;
              usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
            };
            const usage = result.usage ?? {};
            resolve({
              text: result.result ?? '',
              turns: result.num_turns ?? 0,
              usage: {
                input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
                output: usage.output_tokens ?? 0,
              },
            });
          } catch {
            reject(new Error(`claude exited with ${code}: ${(stderr || stdout).slice(0, 500)}`));
          }
        });
        child.stdin.end(`${system}\n\nRequest:\n${prompt}`);
      });
    },
  };
}
