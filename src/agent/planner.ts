import { CodePilotError } from '@/shared/errors';
import type { AgentTask, ExecutionPlan, TaskPriority } from '@/shared/types';

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function validatePlanDependencies(plan: ExecutionPlan): ExecutionPlan {
  const byId = new Map<string, AgentTask>();
  for (const task of plan.tasks) {
    byId.set(task.id, task);
  }

  // Strip self-dependencies or nonexistent dependency IDs rather than crashing on minor LLM formatting quirks
  const sanitizedTasks: AgentTask[] = plan.tasks.map((task) => ({
    ...task,
    dependencies: [...new Set(task.dependencies.filter((dep) => dep !== task.id && byId.has(dep)))],
  }));

  // Detect dependency cycles via DFS
  const visitState = new Map<string, 'visiting' | 'visited'>();
  const taskMap = new Map(sanitizedTasks.map((t) => [t.id, t]));

  const visit = (id: string, trail: string[]) => {
    const state = visitState.get(id);
    if (state === 'visited') return;
    if (state === 'visiting') {
      throw new CodePilotError(
        'AGENT',
        'INVALID_PLAN',
        `Circular task dependency detected: ${[...trail, id].join(' -> ')}`
      );
    }
    visitState.set(id, 'visiting');
    const t = taskMap.get(id);
    if (t) {
      for (const dep of t.dependencies) {
        visit(dep, [...trail, id]);
      }
    }
    visitState.set(id, 'visited');
  };

  for (const t of sanitizedTasks) {
    visit(t.id, []);
  }

  return {
    ...plan,
    tasks: sanitizedTasks,
    updatedAt: Date.now(),
  };
}

export function areDependenciesSatisfied(task: AgentTask, plan: ExecutionPlan): boolean {
  if (task.dependencies.length === 0) return true;
  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  return task.dependencies.every((depId) => {
    const dep = byId.get(depId);
    return dep?.status === 'completed' || dep?.status === 'skipped';
  });
}

export function getRunnableTasks(plan: ExecutionPlan): AgentTask[] {
  const candidates = plan.tasks.filter(
    (t) => (t.status === 'in_progress' || t.status === 'pending') && areDependenciesSatisfied(t, plan)
  );
  return [...candidates].sort((a, b) => {
    // Resume active in_progress task before picking new pending task
    if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
    if (b.status === 'in_progress' && a.status !== 'in_progress') return 1;
    return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  });
}

export function getNextRunnableTask(plan: ExecutionPlan): AgentTask | null {
  return getRunnableTasks(plan)[0] ?? null;
}

export function isPlanComplete(plan: ExecutionPlan): boolean {
  return plan.tasks.every((t) => t.status === 'completed' || t.status === 'skipped');
}

export function hasBlockedOrFailedTasks(plan: ExecutionPlan): boolean {
  return plan.tasks.some((t) => t.status === 'failed' || t.status === 'blocked');
}

export function updateTaskInPlan(
  plan: ExecutionPlan,
  taskId: string,
  patch: Partial<AgentTask>
): ExecutionPlan {
  const now = Date.now();
  const tasks = plan.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t));
  return {
    ...plan,
    tasks,
    updatedAt: now,
  };
}

export function replaceRemainingTasks(
  plan: ExecutionPlan,
  newTasksRaw: Array<{
    id?: string;
    description: string;
    priority?: TaskPriority;
    dependencies?: string[];
    executionMethod?: AgentTask['executionMethod'];
    completionCriteria?: string;
  }>
): ExecutionPlan {
  const preserved = plan.tasks.filter(
    (t) => t.status === 'completed' || t.status === 'skipped'
  );
  const usedIds = new Set(preserved.map((t) => t.id));
  const replacements: AgentTask[] = newTasksRaw.map((item, idx) => {
    let candidateId = item.id?.trim() || `task-r${String(idx + 1).padStart(3, '0')}`;
    while (usedIds.has(candidateId)) {
      candidateId = `${candidateId}-${idx + 1}`;
    }
    usedIds.add(candidateId);
    return {
      id: candidateId,
      description: item.description.trim() || `Replanned task ${idx + 1}`,
      priority: item.priority ?? 'medium',
      dependencies: Array.isArray(item.dependencies) ? item.dependencies : [],
      status: 'pending',
      executionMethod: item.executionMethod ?? 'browser_action',
      completionCriteria:
        item.completionCriteria?.trim() || `Task "${item.description.trim()}" verified complete`,
      retryPolicy: {
        maxRetries: 3,
        backoffMs: 1000,
        attempts: 0,
      },
    };
  });

  if (replacements.length === 0) {
    return plan;
  }

  return validatePlanDependencies({
    ...plan,
    tasks: [...preserved, ...replacements],
    updatedAt: Date.now(),
  });
}
