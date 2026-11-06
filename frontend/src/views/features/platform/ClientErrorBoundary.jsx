import React from "react";
import { reportClientError } from "./api";

/**
 * The error boundary of the application.
 *
 * It catches every unhandled render error and reports it to the backend
 * (`POST /api/v1/client-errors`) with the message, the stack, the route, the
 * user and the tenant. The tenant and the user are taken from the session by
 * the backend, so nothing has to be sent from the browser.
 *
 * Mount it around the application (one line in `src/App.jsx`):
 *
 *   <ClientErrorBoundary><App /></ClientErrorBoundary>
 */
export default class ClientErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    const route =
      (typeof window !== "undefined" && window.location && window.location.pathname) || null;

    const payload = {
      message: error?.message || String(error),
      stack: error?.stack || null,
      route,
      component: info?.componentStack ? String(info.componentStack).slice(0, 2000) : null,
      level: "error",
    };

    // The report must never break the application.
    Promise.resolve(reportClientError(payload)).catch((reportError) => {
      console.error("[client-error] the report could not be sent:", reportError);
    });
  }

  render() {
    const { error } = this.state;
    const { children, fallback } = this.props;

    if (!error) return children;
    if (fallback) {
      return typeof fallback === "function" ? fallback(error) : fallback;
    }

    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-8 text-center">
        <h2 className="text-xl font-semibold text-restro-text">Something went wrong</h2>
        <p className="max-w-md text-sm text-restro-gray">{error.message}</p>
        <button
          type="button"
          onClick={() => this.setState({ error: null })}
          className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover"
        >
          Try again
        </button>
      </div>
    );
  }
}
