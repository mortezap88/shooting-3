import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  onRestart?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  stackPreview: string;
}

/**
 * Chapter 18: Runtime stability boundary around the WebGL simulation canvas.
 * Catches synchronous React render/lifecycle failures and offers a clean Restart card
 * without silent crashes or white screens.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    message: '',
    stackPreview: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const rawStack = typeof error?.stack === 'string' ? error.stack : '';
    const stackPreview = rawStack
      .split('\n')
      .slice(0, 6)
      .join('\n')
      .trim();
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error occurred.',
      stackPreview,
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  private readonly handleRestart = (): void => {
    this.setState({ hasError: false, message: '', stackPreview: '' });
    if (this.props.onRestart) {
      this.props.onRestart();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950 p-6 text-neutral-100"
      >
        <div className="w-full max-w-md border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
          <div className="font-mono-tech text-[10px] uppercase tracking-[0.22em] text-neutral-400">
            Simulation Halted
          </div>
          <h2 className="mt-2 font-mono-tech text-sm font-semibold uppercase tracking-[0.12em] text-white">
            Runtime Error
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-neutral-300">
            {this.state.message}
          </p>
          {this.state.stackPreview && (
            <pre className="mt-3 max-h-36 overflow-auto border border-neutral-800 bg-neutral-950 p-3 font-mono-tech text-[10px] leading-snug text-neutral-400 whitespace-pre-wrap break-words">
              {this.state.stackPreview}
            </pre>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={this.handleRestart}
              className="border border-neutral-200 bg-white px-4 py-2 font-mono-tech text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-950 hover:bg-neutral-200 transition-colors cursor-pointer"
            >
              Restart
            </button>
          </div>
        </div>
      </div>
    );
  }
}
