import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OutageSimulatorPanel } from '@/components/OutageSimulatorPanel';
import { createInitialSimulatorState } from '@/engine/networkSimulator';

describe('OutageSimulatorPanel', () => {
  it('triggers 15s outage countdown and profile selections on click', () => {
    const onTriggerOutage = vi.fn();
    const onApplyProfile = vi.fn();

    render(
      <OutageSimulatorPanel
        simulator={createInitialSimulatorState()}
        onToggleMode={vi.fn()}
        onApplyProfile={onApplyProfile}
        onTriggerOutage={onTriggerOutage}
        onCancelOutage={vi.fn()}
        onSetAutoReconnect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Simulate outage in 15 seconds/i }));
    expect(onTriggerOutage).toHaveBeenCalledWith(15, 10);

    fireEvent.click(screen.getByRole('button', { name: /High Latency/i }));
    expect(onApplyProfile).toHaveBeenCalledWith('high-latency');
  });
});
