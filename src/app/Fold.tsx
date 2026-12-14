// A section that folds to one line: its title and a summary of what is inside.
// What is inside stays mounted while folded, so nothing typed or paged is lost.

import { useState, type ReactNode } from "react";

export function Fold(p: {
  title: ReactNode;
  /** Shown beside the title, and all that is shown while folded. */
  summary?: ReactNode;
  /** Open to start with (default), unless `open` is given, which then decides. */
  startOpen?: boolean;
  open?: boolean;
  onOpen?: (open: boolean) => void;
  /** Controls that stay on the title line and do not fold it. */
  tools?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [own, setOwn] = useState(p.startOpen ?? true);
  const open = p.open ?? own;
  const toggle = () => {
    setOwn(!open);
    p.onOpen?.(!open);
  };
  return (
    <section className={`card fold${open ? " open" : ""}${p.className ? ` ${p.className}` : ""}`}>
      <div className="fold-head">
        <button type="button" className="fold-toggle" aria-expanded={open} onClick={toggle}>
          <span className="caret">{open ? "▾" : "▸"}</span> <span className="fold-title">{p.title}</span>
        </button>
        {p.summary !== undefined && <span className="sub fold-sum">{p.summary}</span>}
        {p.tools && <span className="fold-tools">{p.tools}</span>}
      </div>
      <div className="fold-body" style={{ display: open ? undefined : "none" }}>{p.children}</div>
    </section>
  );
}
