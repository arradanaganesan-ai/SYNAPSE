import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Rendered when a descendant throws. */
  fallback?: ReactNode;
  /** Called once per error, for logging. */
  onError?: (error: Error, info: ErrorInfo) => void;
  /** Changing this value resets the boundary — pass the route key. */
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/**
 * Guards lazily-loaded and third-party surfaces (3D scenes, charts) so a single
 * render failure degrades to a static fallback instead of blanking the page.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) return this.props.fallback;
      return (
        <div
          role="alert"
          className="panel flex min-h-40 flex-col items-center justify-center gap-3 rounded-2xl p-6 text-center"
        >
          <p className="label-mono">Visualisation unavailable</p>
          <p className="max-w-sm text-[13px] leading-relaxed text-ash">
            This view could not be rendered. The underlying data and controls remain
            available in the dashboard.
          </p>
          <button
            type="button"
            onClick={this.handleReset}
            className="rounded-sm border border-hairline-strong px-3 py-1.5 font-display text-[12px] text-warmgrey transition hover:border-mint-dim hover:bg-graphite"
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
