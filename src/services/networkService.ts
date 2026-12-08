import { formatSampleTime } from '@/engine/networkSimulator';
import type { NetworkTelemetrySample } from '@/types/synapse';

interface NetworkInformationLike {
  downlink?: number;
  rtt?: number;
  effectiveType?: string;
}

function getBrowserConnection(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
}

/**
 * Sample genuine browser connectivity signals when running in LIVE mode.
 * Uses navigator.onLine, Network Information API (if exposed by browser),
 * and an optional lightweight same-origin HEAD timing probe.
 */
export async function measureLiveNetworkSample(
  probeUrl = '/',
): Promise<NetworkTelemetrySample> {
  const timestamp = Date.now();
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const conn = getBrowserConnection();

  if (!online) {
    return {
      id: `live-${timestamp}`,
      timestamp,
      label: formatSampleTime(timestamp),
      latencyMs: 0,
      throughputKbps: 0,
      failureRate: 1,
      jitterMs: 0,
      online: false,
      source: 'live',
      profile: 'disconnected',
    };
  }

  let measuredRtt = typeof conn?.rtt === 'number' && conn.rtt > 0 ? conn.rtt : 25;
  let failureRate = 0;

  try {
    const start = performance.now();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    const res = await fetch(probeUrl, {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    const elapsed = Math.max(1, Math.round(performance.now() - start));
    measuredRtt = typeof conn?.rtt === 'number' && conn.rtt > 0 ? Math.round((conn.rtt + elapsed) / 2) : elapsed;
    if (!res.ok) {
      failureRate = 0.25;
    }
  } catch {
    // Probe failed while navigator.onLine was true -> elevated failure indicator
    failureRate = 1.0;
    measuredRtt = 0;
  }

  const downlinkMbps = typeof conn?.downlink === 'number' && conn.downlink > 0 ? conn.downlink : 10;
  const throughputKbps = failureRate === 1.0 ? 0 : Math.round(downlinkMbps * 1000);

  return {
    id: `live-${timestamp}`,
    timestamp,
    label: formatSampleTime(timestamp),
    latencyMs: measuredRtt,
    throughputKbps,
    failureRate,
    jitterMs: Math.round(measuredRtt * 0.12),
    online: failureRate < 1.0,
    source: 'live',
    profile: failureRate >= 1.0 ? 'disconnected' : measuredRtt > 350 ? 'high-latency' : 'normal',
  };
}
