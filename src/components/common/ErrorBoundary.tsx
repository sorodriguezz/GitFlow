import { Component, type ReactNode } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { translate } from "../../state/languageStore";
import { buttonClass } from "./Button";

/** Without one, a render that throws leaves an empty window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <TriangleAlert size={22} className="text-[var(--cf-danger)]" />
        <p className="text-[13px] font-medium">{translate("app.crash.title")}</p>
        <pre className="max-h-40 max-w-xl overflow-auto whitespace-pre-wrap text-[12px] text-[var(--cf-text-muted)]">
          {this.state.error.message}
        </pre>
        <button type="button" className={buttonClass({ variant: "primary" })} onClick={() => window.location.reload()}>
          <RefreshCw size={14} />
          {translate("app.crash.reload")}
        </button>
      </div>
    );
  }
}
