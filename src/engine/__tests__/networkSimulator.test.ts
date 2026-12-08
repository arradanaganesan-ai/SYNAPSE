import { describe, expect, it } from 'vitest';
import {
  advanceSimulatorTick,
  createInitialSimulatorState,
  generateSimulatedSample,
} from '@/engine/networkSimulator';
import { evaluateNetworkRisk } from '@/engine/networkPredictor';
import type { NetworkSimulatorState } from '@/types/synapse';

describe('networkSimulator & Phase 1 risk evaluation', () => {
  it('tags simulated samples with source="simulated" and accurate profile metrics', () => {
    const state = {
      ...createInitialSimulatorState(),
      enabled: true,
      profile: 'disconnected' as const,
    };
    const sample = generateSimulatedSample(state, 1_700_000_000_000, 0.5);
    expect(sample.source).toBe('simulated');
    expect(sample.online).toBe(false);
    expect(sample.throughputKbps).toBe(0);
    expect(sample.failureRate).toBe(1);
  });

  it('progresses a 15-second scheduled outage through degradation stages to disconnection and recovery', () => {
    let sim: NetworkSimulatorState = {
      enabled: true,
      profile: 'low-bandwidth',
      scheduledOutage: {
        active: true,
        totalDurationSec: 15,
        remainingSec: 15,
        stage: 'warning',
        autoReconnectAfterSec: 3,
        offlineElapsedSec: 0,
      },
    };

    const seenStages = new Set<string>([sim.scheduledOutage.stage]);
    for (let i = 0; i < 15; i += 1) {
      const { nextState } = advanceSimulatorTick(sim, 1);
      sim = nextState;
      seenStages.add(sim.scheduledOutage.stage);
    }

    expect(seenStages.has('warning')).toBe(true);
    expect(seenStages.has('degrading')).toBe(true);
    expect(seenStages.has('critical')).toBe(true);
    expect(sim.scheduledOutage.stage).toBe('disconnected');
    expect(sim.profile).toBe('disconnected');

    // Advance 3s offline -> recovering, then 3s -> normal
    for (let i = 0; i < 6; i += 1) {
      sim = advanceSimulatorTick(sim, 1).nextState;
    }
    expect(sim.profile).toBe('normal');
    expect(sim.scheduledOutage.active).toBe(false);
  });

  it('computes elevated degradation probability and lead time during active outage ramp', () => {
    const sim = {
      enabled: true,
      profile: 'packet-loss' as const,
      scheduledOutage: {
        active: true,
        totalDurationSec: 15,
        remainingSec: 4,
        stage: 'critical' as const,
        autoReconnectAfterSec: 10,
        offlineElapsedSec: 0,
      },
    };
    const samples = [
      generateSimulatedSample(sim, 1000, 0.5),
      generateSimulatedSample(sim, 2000, 0.5),
      generateSimulatedSample(sim, 3000, 0.5),
    ];
    const prediction = evaluateNetworkRisk(samples, sim);
    expect(prediction.riskLevel).toBe('critical');
    expect(prediction.degradationProbability).toBeGreaterThan(0.7);
    expect(prediction.predictedOutageWindowSec).toBeGreaterThan(0);
    expect(prediction.predictedOutageWindowSec).toBeLessThanOrEqual(15);
    expect(prediction.explanation).toContain('Simulated telemetry');
  });
});
