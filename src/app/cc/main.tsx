import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { CcPage } from "./CcPage.tsx";
import { LiveTour } from "../tour/LiveTour.tsx";
import "../styles.css";

/** A fault while drawing says what it was instead of leaving a blank page. */
class Fault extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 24 }}>
        <p className="bad"><strong>The page met a fault and stopped:</strong> {String(this.state.error.message || this.state.error)}</p>
        <pre className="sub" style={{ whiteSpace: "pre-wrap" }}>{this.state.error.stack}</pre>
        <p>Nothing was saved or changed. <button onClick={() => location.reload()}>Reload the page</button> and open the records again; please note which record and which step did this.</p>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Fault>
      <CcPage />
    </Fault>
    <LiveTour />
  </StrictMode>,
);
