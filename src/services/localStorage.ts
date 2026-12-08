import type { DecisionLogEntry, FieldInspectionReport, WorkTask } from '@/types/synapse';

const REPORTS_KEY = 'synapse.phase1.reports.v1';
const TASKS_KEY = 'synapse.phase1.tasks.v1';
const LOGS_KEY = 'synapse.phase1.logs.v1';

export function savePhase1Snapshot(payload: {
  reports: FieldInspectionReport[];
  tasks: WorkTask[];
  logs: DecisionLogEntry[];
}): boolean {
  try {
    localStorage.setItem(REPORTS_KEY, JSON.stringify(payload.reports));
    localStorage.setItem(TASKS_KEY, JSON.stringify(payload.tasks));
    localStorage.setItem(LOGS_KEY, JSON.stringify(payload.logs.slice(0, 80)));
    return true;
  } catch {
    return false;
  }
}

export function loadPhase1Snapshot(): {
  reports: FieldInspectionReport[] | null;
  tasks: WorkTask[] | null;
  logs: DecisionLogEntry[] | null;
} {
  try {
    const rawReports = localStorage.getItem(REPORTS_KEY);
    const rawTasks = localStorage.getItem(TASKS_KEY);
    const rawLogs = localStorage.getItem(LOGS_KEY);
    return {
      reports: rawReports ? (JSON.parse(rawReports) as FieldInspectionReport[]) : null,
      tasks: rawTasks ? (JSON.parse(rawTasks) as WorkTask[]) : null,
      logs: rawLogs ? (JSON.parse(rawLogs) as DecisionLogEntry[]) : null,
    };
  } catch {
    return { reports: null, tasks: null, logs: null };
  }
}

export function clearPhase1Snapshot(): void {
  try {
    localStorage.removeItem(REPORTS_KEY);
    localStorage.removeItem(TASKS_KEY);
    localStorage.removeItem(LOGS_KEY);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}
