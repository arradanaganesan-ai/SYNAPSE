import type { StorageDiagnostics } from '@/types/synapse';

export function isServiceWorkerSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!('serviceWorker' in navigator)) return false;
  const isLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  return window.isSecureContext || isLocalhost;
}

export async function registerSynapseServiceWorker(
  onStatusChange?: (state: StorageDiagnostics['serviceWorkerState']) => void,
): Promise<StorageDiagnostics['serviceWorkerState']> {
  if (!isServiceWorkerSupported()) {
    onStatusChange?.('unsupported');
    return 'unsupported';
  }

  try {
    onStatusChange?.('registering');
    const registration = await navigator.serviceWorker.register('/service-worker.js', {
      scope: '/',
    });

    if (registration.active) {
      onStatusChange?.('active');
      return 'active';
    }

    await navigator.serviceWorker.ready;
    onStatusChange?.('active');
    return 'active';
  } catch {
    onStatusChange?.('error');
    return 'error';
  }
}
