import type { LinkedIssue } from '@shared/core/linked-issue';

type ResolveTaskBranchNameInput = {
  rawBranch: string;
  branchPrefix: string;
  suffix: string;
  appendRandomSuffix: boolean;
  linkedIssue?: LinkedIssue;
  disableRandomSuffix?: boolean;
};

export function resolveTaskBranchName({
  rawBranch,
  branchPrefix,
  suffix,
  appendRandomSuffix,
  linkedIssue,
  disableRandomSuffix = false,
}: ResolveTaskBranchNameInput): string {
  const linearBranchName =
    linkedIssue?.provider === 'linear' ? linkedIssue.branchName?.trim() : undefined;

  if (linearBranchName) {
    return linearBranchName;
  }

  // Jira tasks use the auto-filled `SC-<key>-<slug>` name verbatim as the branch —
  // no prefix, no random suffix — so the branch matches the exact intended form.
  if (linkedIssue?.provider === 'jira') {
    return rawBranch;
  }

  const shouldAppendSuffix =
    appendRandomSuffix && !disableRandomSuffix && linkedIssue?.provider !== 'linear';
  const branch = shouldAppendSuffix ? `${rawBranch}-${suffix}` : rawBranch;
  return branchPrefix ? `${branchPrefix}/${branch}` : branch;
}
