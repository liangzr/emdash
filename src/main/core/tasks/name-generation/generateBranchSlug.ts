import { execFile } from 'node:child_process';
import { log } from '@main/lib/logger';
import { buildExternalToolEnv } from '@main/utils/childProcessEnv';
import { generateTaskName } from './generateTaskName';

const MAX_SLUG_LENGTH = 48;
const CLAUDE_TIMEOUT_MS = 25_000;

// Locations the `claude` CLI commonly lives in that a GUI-launched app's PATH
// may miss. Prepended so resolution still works in a packaged (non-terminal) build.
const EXTRA_PATH_DIRS = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  `${process.env.HOME ?? ''}/.local/bin`,
  `${process.env.HOME ?? ''}/.bun/bin`,
  `${process.env.HOME ?? ''}/.npm-global/bin`,
].filter((dir) => !dir.startsWith('/.'));

function sanitizeSlug(raw: string): string {
  return (raw.trim().split('\n')[0] ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '');
}

function buildEnvWithExtraPath(): NodeJS.ProcessEnv {
  const env = buildExternalToolEnv();
  const merged = [...EXTRA_PATH_DIRS, env.PATH ?? ''].filter(Boolean).join(':');
  return { ...env, PATH: merged };
}

function runClaudeSlug(title: string, description?: string): Promise<string> {
  const context = description ? `${title}\n\n${description}` : title;
  const prompt =
    'Summarize the following issue into a concise git branch slug: ' +
    '2-5 lowercase English words, kebab-case (hyphen-separated), no leading prefix, ' +
    'no issue keys, no quotes, no explanation. Output ONLY the slug.\n\n' +
    context;

  return new Promise((resolve, reject) => {
    execFile(
      'claude',
      ['-p', prompt, '--model', 'haiku'],
      { timeout: CLAUDE_TIMEOUT_MS, maxBuffer: 1024 * 1024, env: buildEnvWithExtraPath() },
      (error, stdout) => {
        if (error) return reject(error);
        const slug = sanitizeSlug(stdout ?? '');
        if (!slug) return reject(new Error('claude returned an empty slug'));
        resolve(slug);
      }
    );
  });
}

/**
 * Generate a concise kebab-case branch slug from an issue title/description.
 *
 * Uses the locally-installed `claude` CLI in headless print mode (`-p`, haiku
 * model), reusing the user's existing Claude Code auth — no API key required.
 * Falls back to the deterministic nbranch heuristic when `claude` is unavailable,
 * times out, or returns nothing, so task creation is never blocked.
 */
export async function generateBranchSlug(params: {
  title?: string;
  description?: string;
}): Promise<string> {
  const { title, description } = params;
  const heuristic = () => generateTaskName({ title, description });

  if (!title || title.trim().length === 0) return heuristic();

  try {
    return await runClaudeSlug(title.trim(), description?.trim());
  } catch (error) {
    log.warn('generateBranchSlug: claude unavailable, falling back to heuristic', {
      error: error instanceof Error ? error.message : String(error),
    });
    return heuristic();
  }
}
