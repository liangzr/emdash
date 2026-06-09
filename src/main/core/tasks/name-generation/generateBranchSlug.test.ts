import { execFile } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateBranchSlug } from './generateBranchSlug';
import { generateTaskName } from './generateTaskName';

vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
}));

vi.mock('@main/lib/logger', () => ({
  log: { warn: vi.fn() },
}));

const execFileMock = vi.mocked(execFile);

/** Drive the execFile mock to invoke its trailing callback with (error, stdout). */
function mockClaude(error: Error | null, stdout: string) {
  execFileMock.mockImplementation(((...args: unknown[]) => {
    const cb = args[args.length - 1] as (e: Error | null, out: string, err: string) => void;
    cb(error, stdout, '');
    return undefined as never;
  }) as never);
}

describe('generateBranchSlug', () => {
  beforeEach(() => {
    execFileMock.mockReset();
  });

  it('sanitizes the claude output into a kebab-case slug', async () => {
    mockClaude(null, 'Toronto Event App Downloads\nsome trailing noise');
    const slug = await generateBranchSlug({ title: 'Report app downloads' });
    // First line only, lowercased, non-alphanumerics collapsed to single hyphens.
    expect(slug).toBe('toronto-event-app-downloads');
  });

  it('strips surrounding punctuation and quotes from the model output', async () => {
    mockClaude(null, '"fix-login-bug!"');
    const slug = await generateBranchSlug({ title: 'Fix login bug' });
    expect(slug).toBe('fix-login-bug');
  });

  it('falls back to the heuristic when claude fails', async () => {
    mockClaude(new Error('claude not found'), '');
    const slug = await generateBranchSlug({ title: 'Fix login bug' });
    // Identical to the deterministic heuristic for the same input.
    expect(slug).toBe(generateTaskName({ title: 'Fix login bug' }));
  });

  it('falls back to the heuristic when claude returns an empty slug', async () => {
    mockClaude(null, '   \n  ');
    const slug = await generateBranchSlug({ title: 'Fix login bug' });
    expect(slug).toBe(generateTaskName({ title: 'Fix login bug' }));
  });

  it('does not invoke claude when there is no title', async () => {
    const slug = await generateBranchSlug({});
    expect(execFileMock).not.toHaveBeenCalled();
    expect(slug).toMatch(/^[a-z0-9-]+$/);
  });
});
