import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { getRepositoryStore } from '@renderer/features/projects/stores/project-selectors';
import { useTaskSettings } from '@renderer/features/tasks/hooks/useTaskSettings';
import { rpc } from '@renderer/lib/ipc';
import { log } from '@renderer/utils/logger';
import type { Branch } from '@shared/core/git/git';
import type { LinkedIssue } from '@shared/core/linked-issue';
import type { PullRequest } from '@shared/core/pull-requests/pull-requests';
import { getIssueTaskName } from './issue-task-name';
import { useBranchName } from './use-branch-name';
import { useBranchSelection } from './use-branch-selection';
import { useTaskName } from './use-task-name';

export type LinkedType = 'issue' | 'pr' | null;
export type CheckoutMode = 'checkout' | 'new-branch';

export type CreateTaskState = ReturnType<typeof useCreateTaskState>;

export function useCreateTaskState(
  projectId: string | undefined,
  defaultBranch: Branch | undefined,
  isUnborn: boolean,
  currentBranch: string | null,
  initialPR?: PullRequest,
  initialLinkedType: LinkedType = null
) {
  const { autoGenerateName, createBranchAndWorktree } = useTaskSettings();

  const [linkedType, setLinkedTypeRaw] = useState<LinkedType>(initialPR ? 'pr' : initialLinkedType);
  const [linkedIssue, setLinkedIssueRaw] = useState<LinkedIssue | null>(null);
  const [linkedPR, setLinkedPRRaw] = useState<PullRequest | null>(initialPR ?? null);
  const [checkoutMode, setCheckoutMode] = useState<CheckoutMode>('checkout');
  const [prevProjectId, setPrevProjectId] = useState(projectId);

  // Reset linked state when project changes.
  if (projectId !== prevProjectId) {
    setPrevProjectId(projectId);
    setLinkedTypeRaw(null);
    setLinkedIssueRaw(null);
    setLinkedPRRaw(null);
    setCheckoutMode('checkout');
  }

  // Stable random key for the "plain task" name generation — one per modal session.
  const randomKey = useMemo(() => crypto.randomUUID(), []);

  // Random name query — used when no issue/PR is selected yet.
  const hasLinkedEntity =
    (linkedType === 'issue' && linkedIssue !== null) || (linkedType === 'pr' && linkedPR !== null);
  const { data: randomName, isPending: isRandomPending } = useQuery({
    queryKey: ['generateTaskName', 'random', randomKey],
    queryFn: () => rpc.tasks.generateTaskName({}),
    enabled: autoGenerateName && !hasLinkedEntity,
    refetchOnWindowFocus: false,
  });

  // Jira issues follow a fixed flow: the name/branch is `SC-<key>-<slug>`, where the
  // slug is summarized from the issue by the local `claude` CLI. This runs regardless
  // of the autoGenerateName setting and replaces the generic heuristic for Jira.
  const jiraIssue = linkedType === 'issue' && linkedIssue?.provider === 'jira' ? linkedIssue : null;
  const { data: jiraSlug, isPending: isJiraSlugPending } = useQuery({
    queryKey: ['generateBranchSlug', jiraIssue?.identifier ?? null],
    queryFn: () =>
      rpc.tasks.generateBranchSlug({
        title: jiraIssue!.title,
        description: jiraIssue!.description,
      }),
    enabled: jiraIssue !== null,
    refetchOnWindowFocus: false,
  });
  const jiraComposedName =
    jiraIssue && jiraSlug ? `${jiraIssue.identifier}-${jiraSlug}` : undefined;

  // Issue-derived name (Linear can derive directly from branchName; others need AI)
  const directIssueTaskName = getIssueTaskName(linkedIssue);
  const shouldGenerateFromIssue =
    autoGenerateName &&
    linkedType === 'issue' &&
    linkedIssue !== null &&
    linkedIssue.provider !== 'jira' &&
    directIssueTaskName === null;
  const { data: issueGeneratedName, isPending: isIssuePending } = useQuery({
    queryKey: ['generateTaskName', linkedIssue?.title ?? null, linkedIssue?.description ?? null],
    queryFn: () =>
      rpc.tasks.generateTaskName({
        title: linkedIssue!.title,
        description: linkedIssue!.description,
      }),
    enabled: shouldGenerateFromIssue,
    refetchOnWindowFocus: false,
  });

  // PR-derived name
  const shouldGenerateFromPR = autoGenerateName && linkedType === 'pr' && linkedPR !== null;
  const { data: prGeneratedName, isPending: isPRPending } = useQuery({
    queryKey: ['generateTaskName', linkedPR?.title ?? null, linkedPR?.description ?? null],
    queryFn: () =>
      rpc.tasks.generateTaskName({
        title: linkedPR!.title,
        description: linkedPR!.description ?? undefined,
      }),
    enabled: shouldGenerateFromPR,
    refetchOnWindowFocus: false,
  });

  // Pick the effective generated name and pending state based on linked type + selection.
  const generatedName = (() => {
    if (linkedType === 'issue' && linkedIssue !== null) {
      if (linkedIssue.provider === 'jira') return jiraComposedName;
      return directIssueTaskName ?? (shouldGenerateFromIssue ? issueGeneratedName : undefined);
    }
    if (linkedType === 'pr' && linkedPR !== null) {
      return shouldGenerateFromPR ? prGeneratedName : undefined;
    }
    // No entity selected yet — fall back to random placeholder name.
    return autoGenerateName ? randomName : undefined;
  })();

  const isPending = (() => {
    if (linkedType === 'issue' && linkedIssue !== null) {
      if (linkedIssue.provider === 'jira') return isJiraSlugPending;
      return shouldGenerateFromIssue && isIssuePending;
    }
    if (linkedType === 'pr' && linkedPR !== null) return shouldGenerateFromPR && isPRPending;
    return autoGenerateName && isRandomPending;
  })();

  const taskName = useTaskName({
    generatedName,
    isPending,
    resetKey: projectId,
  });

  const branchSelection = useBranchSelection(
    projectId,
    defaultBranch,
    isUnborn,
    currentBranch,
    undefined,
    createBranchAndWorktree
  );

  const branchNameState = useBranchName({
    taskName: taskName.effectiveTaskName,
    linkedIssue: linkedType === 'issue' ? linkedIssue : null,
    projectId,
    resetKey: projectId,
  });

  // Fixed Jira flow: on selecting a Jira issue, force the base branch to
  // origin/development, enable the task branch + worktree, and disable push.
  // (Name/branch are handled above via generatedName + resolveTaskBranchName.)
  const repo = projectId ? getRepositoryStore(projectId) : undefined;
  const originDevelopment = repo?.remoteBranches.find(
    (b) => b.remote.name === 'origin' && b.branch === 'development'
  );
  const jiraIdentifier = jiraIssue?.identifier ?? null;
  const originDevelopmentKey = originDevelopment
    ? `${originDevelopment.remote.name}/${originDevelopment.branch}`
    : null;
  useEffect(() => {
    if (!jiraIdentifier) return;
    branchSelection.setCreateBranchAndWorktree(true);
    branchSelection.setPushBranch(false);
    if (originDevelopment) {
      branchSelection.setSelectedBranch(originDevelopment);
    } else {
      log.warn(
        'jira-autofill: origin/development not found in remote branches; keeping default base branch'
      );
    }
    // branchSelection setters are stable; re-run only when the issue or dev branch changes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [jiraIdentifier, originDevelopmentKey]);

  // Switching linked type clears the selection for the previous type.
  const setLinkedType = (type: LinkedType) => {
    setLinkedTypeRaw(type);
    if (type === 'issue' || type === null) setCheckoutMode('checkout');
  };

  const setLinkedIssue = (issue: LinkedIssue | null) => {
    setLinkedIssueRaw(issue);
  };

  const setLinkedPR = (pr: PullRequest | null) => {
    setLinkedPRRaw(pr);
    if (!pr) setCheckoutMode('checkout');
  };

  // Issue/PR selection is optional enrichment — not required for creation.
  // When PR tab is active but no PR is selected, fall back to branch-based creation.
  const isValid =
    taskName.effectiveTaskName.trim().length > 0 &&
    !taskName.isPending &&
    (linkedType === 'pr' && linkedPR !== null
      ? true
      : branchNameState.branchName.trim().length > 0 &&
        branchSelection.selectedBranch !== undefined);

  return {
    linkedType,
    setLinkedType,
    linkedIssue,
    setLinkedIssue,
    linkedPR,
    setLinkedPR,
    checkoutMode,
    setCheckoutMode,
    taskName,
    branchSelection,
    branchNameState,
    isValid,
  };
}
