import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { BenchmarkPage } from '@/pages/BenchmarkPage';
import type { BenchmarkExperimentRun } from '@/types/synapse';

function BenchmarkHarness() {
  const [runs, setRuns] = useState<BenchmarkExperimentRun[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeRun = runs.find((r) => r.runId === activeId) ?? runs[0] ?? null;

  return (
    <BenchmarkPage
      activeRun={activeRun}
      runHistory={runs}
      onRunCompleted={(run) => {
        setRuns((prev) => [run, ...prev]);
        setActiveId(run.runId);
      }}
      onSelectRun={setActiveId}
      onResetRuns={() => {
        setRuns([]);
        setActiveId(null);
      }}
    />
  );
}

describe('BenchmarkPage UI', () => {
  it('displays no fabricated metrics initially, executes a real benchmark run, and resets cleanly', () => {
    render(<BenchmarkHarness />);

    expect(screen.getByText(/No Benchmark Run Executed Yet/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Run Benchmark/i }));

    expect(screen.getByText(/Mode 1 — Baseline/i)).toBeInTheDocument();
    expect(screen.getByText(/Mode 2 — Reactive/i)).toBeInTheDocument();
    expect(screen.getByText(/Mode 3 — SYNAPSE Predictive/i)).toBeInTheDocument();
    expect(screen.getByText(/Session Experiment History/i)).toBeInTheDocument();
    expect(screen.getByText(/Event Timeline/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    expect(screen.getByText(/No Benchmark Run Executed Yet/i)).toBeInTheDocument();
  });
});
