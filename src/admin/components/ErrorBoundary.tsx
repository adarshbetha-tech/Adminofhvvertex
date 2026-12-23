import React, { type ReactNode, type ErrorInfo } from "react";
import { AlertTriangle } from "lucide-react";

export interface ErrorBoundaryProps {
  children?: ReactNode;
}

export interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

/**
 * Enterprise React Error Boundary
 * Catches unhandled runtime exceptions during rendering to prevent
 * silent blank white screen crashes and provides immediate user recovery options.
 */
export default class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.setState({ errorInfo });
    // Log to console for developer diagnostics
    console.error("VERTEX Admin Portal Runtime Error:", error, errorInfo);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleResetSession = (): void => {
    try {
      localStorage.removeItem("vertex_standalone_admin_session");
      localStorage.removeItem("vertex_admin_user_session");
    } catch {
      // ignore
    }
    window.location.href = "/";
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#f8fafc",
            color: "#0f172a",
            fontFamily: "'Barlow', system-ui, sans-serif",
            padding: 24,
            boxSizing: "border-box",
          }}
          role="alert"
        >
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e2e8f0",
              borderRadius: 6,
              padding: "32px",
              maxWidth: 580,
              width: "100%",
              boxShadow:
                "0 10px 25px -5px rgba(0, 0, 0, 0.08), 0 8px 10px -6px rgba(0, 0, 0, 0.03)",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: "50%",
                background: "#fee2e2",
                color: "#dc2626",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "1.6rem",
                margin: "0 auto 16px",
              }}
              aria-hidden="true"
            >
              <AlertTriangle size={24} />
            </div>

            <h1
              style={{
                fontSize: "1.3rem",
                fontWeight: 800,
                color: "#0f172a",
                fontFamily: "'Archivo', sans-serif",
                margin: "0 0 8px",
              }}
            >
              VERTEX Admin Portal Error
            </h1>

            <p
              style={{
                fontSize: "0.88rem",
                color: "#64748b",
                lineHeight: 1.5,
                margin: "0 0 20px",
              }}
            >
              An unexpected runtime error occurred while rendering the administration interface. The
              application recovered safely without crashing the browser session.
            </p>

            {this.state.error && (
              <div
                style={{
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  borderRadius: 6,
                  padding: "12px 16px",
                  textAlign: "left",
                  fontSize: "0.78rem",
                  color: "#b91c1c",
                  fontFamily: "'JetBrains Mono', Menlo, Consolas, monospace",
                  wordBreak: "break-word",
                  marginBottom: 24,
                  maxHeight: 120,
                  overflowY: "auto",
                }}
              >
                <strong>Error:</strong> {this.state.error.toString()}
              </div>
            )}

            <div
              style={{
                display: "flex",
                gap: 12,
                justifyContent: "center",
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  background: "var(--adm-primary, #16A34A)",
                  color: "#ffffff",
                  border: "1px solid var(--adm-primary, #16A34A)",
                  borderRadius: 6,
                  padding: "10px 18px",
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 1px 3px rgba(22, 163, 74, 0.25)",
                }}
              >
                Reload Console
              </button>

              <button
                type="button"
                onClick={this.handleResetSession}
                style={{
                  background: "#f1f5f9",
                  color: "#0f172a",
                  border: "1px solid #cbd5e1",
                  borderRadius: 6,
                  padding: "10px 18px",
                  fontSize: "0.85rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Reset Session &amp; Sign In
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
