import { describe, expect, it } from 'vitest';
import {
  areDependenciesSatisfied,
  getNextRunnableTask,
  getRunnableTasks,
  isPlanComplete,
  replaceRemainingTasks,
  updateTaskInPlan,
  validatePlanDependencies,
} from '@/agent/planner';
import { parsePlanFromGeminiResponse } from '@/gemini/gemini-response-parser';

describe('Autonomous Task Planner & Plan Parser', () => {
  it('parses structured execution plans from Gemini markdown/JSON output and respects dependencies', () => {
    const raw = `Here is your plan:
\`\`\`json
{
  "objective": "Solve GUVI problem and verify",
  "targetWebsites": ["https://www.guvi.in/code-kata/"],
  "requiredResources": ["GUVI practice tab"],
  "constraints": ["Do not auto-submit"],
  "completionConditions": ["Solution code tested cleanly"],
  "tasks": [
    {
      "id": "task-001",
      "description": "Inspect GUVI problem page",
      "priority": "high",
      "dependencies": [],
      "executionMethod": "browser_action",
      "completionCriteria": "Problem details read"
    },
    {
      "id": "task-002",
      "description": "Insert generated code into editor",
      "priority": "medium",
      "dependencies": ["task-001"],
      "executionMethod": "code_generation",
      "completionCriteria": "Editor contains solution"
    },
    {
      "id": "task-003",
      "description": "Independent documentation check",
      "priority": "low",
      "dependencies": [],
      "executionMethod": "browser_action",
      "completionCriteria": "Docs inspected"
    }
  ]
}
\`\`\``;

    const plan = validatePlanDependencies(parsePlanFromGeminiResponse(raw, 'Fallback'));
    expect(plan.tasks).toHaveLength(3);
    expect(isPlanComplete(plan)).toBe(false);

    // task-002 is blocked on task-001; task-001 (high) and task-003 (low) are runnable
    const runnable = getRunnableTasks(plan);
    expect(runnable.map((t) => t.id)).toEqual(['task-001', 'task-003']);
    expect(getNextRunnableTask(plan)?.id).toBe('task-001');
    expect(areDependenciesSatisfied(plan.tasks[1]!, plan)).toBe(false);

    const afterFirst = updateTaskInPlan(plan, 'task-001', { status: 'completed' });
    expect(getNextRunnableTask(afterFirst)?.id).toBe('task-002');

    const afterSecond = updateTaskInPlan(afterFirst, 'task-002', { status: 'completed' });
    const afterThird = updateTaskInPlan(afterSecond, 'task-003', { status: 'completed' });
    expect(isPlanComplete(afterThird)).toBe(true);
    expect(getNextRunnableTask(afterThird)).toBeNull();
  });

  it('detects circular dependencies and throws INVALID_PLAN', () => {
    const cyclicRaw = JSON.stringify({
      objective: 'Cyclic test',
      tasks: [
        { id: 't1', description: 'A', dependencies: ['t2'] },
        { id: 't2', description: 'B', dependencies: ['t1'] },
      ],
    });
    const plan = parsePlanFromGeminiResponse(cyclicRaw, 'Cyclic test');
    expect(() => validatePlanDependencies(plan)).toThrow(/circular/i);
  });

  it('replaces remaining tasks during dynamic replanning while preserving completed tasks', () => {
    const initial = parsePlanFromGeminiResponse(
      JSON.stringify({
        objective: 'Multi step goal',
        tasks: [
          { id: 'task-001', description: 'Done step', dependencies: [] },
          { id: 'task-002', description: 'Old pending step', dependencies: ['task-001'] },
        ],
      }),
      'Multi step goal'
    );
    const withDone = updateTaskInPlan(initial, 'task-001', { status: 'completed' });
    const replanned = replaceRemainingTasks(withDone, [
      {
        id: 'task-002',
        description: 'New adaptive step',
        dependencies: ['task-001'],
        completionCriteria: 'Verified',
      },
    ]);
    expect(replanned.tasks[0]?.status).toBe('completed');
    expect(replanned.tasks[1]?.description).toBe('New adaptive step');
    expect(replanned.tasks[1]?.status).toBe('pending');
  });
});
