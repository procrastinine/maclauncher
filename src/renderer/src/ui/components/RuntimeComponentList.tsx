import React from "react";
import type { DownloadTask } from "../types";
import type { RuntimeTabSection } from "./runtime-tabs-model";
import { ChevronIcon } from "../icons";
import { DownloadProgress } from "./DownloadProgress";
import { SectionHelp, helpItems } from "./HelpList";
import { StatusBadge } from "./StatusBadge";
import { availabilityLabel } from "../ui-helpers";

/** One row of a component list. A row whose files MacLauncher manages carries
 * the runtime section it opens. */
export type RuntimeComponentRow = {
  id: string; label: string; version?: string | null; status: React.ReactNode; available?: boolean;
  help?: string; capabilities?: Array<{ id: string; label: string; available?: boolean }>;
  choice?: RuntimeTabSection | null; tasks?: DownloadTask[];
};

// A component list reads like Installed: one row per component with its
// version and state. A row whose files MacLauncher manages is a disclosure: the
// whole row opens its versions and installed copies in place, beneath it.
export function RuntimeComponentList({ label, title, description, rows, expandedId, onToggle, onCancel, renderPanel }: {
  label: string; title?: string; description?: string; rows: RuntimeComponentRow[]; expandedId: string | null;
  onToggle: (row: RuntimeComponentRow) => void; onCancel: (id: string) => void;
  renderPanel: (choice: RuntimeTabSection) => React.ReactNode;
}) {
  const help = helpItems(rows.map(row => ({ label: row.label, text: row.help })));
  return <section className="runtimeSectionCard runtimeComponentList" aria-label={label}>
    <div className="runtimeSectionHeader"><div>
      {/* One help button explains each component by name; each name keeps its explanation as a tooltip. */}
      <div className="runtimeSectionTitle">{title || "Components"}
        <SectionHelp label={`About ${(title || label).toLowerCase()}`} items={help}>{description && <p>{description}</p>}</SectionHelp>
      </div>
    </div></div>
    <ul className="runtimeComponents">
      {rows.map(row => {
        const expanded = Boolean(row.choice) && expandedId === row.choice!.id;
        const panelId = `runtime-component-panel-${encodeURIComponent(row.id)}`;
        const name = <>
          <span className="runtimeComponentName" title={row.help || undefined}>
            {row.choice && <span className="runtimeComponentChevron" aria-hidden="true"><ChevronIcon direction="right" size="12" /></span>}
            {row.label}
          </span>
          {row.version && <span className="runtimeComponentVersion">{row.version}</span>}
        </>;
        const status = <span className={`runtimeComponentStatus${row.available ? " available" : ""}`}>{row.status}</span>;
        return <li key={row.id} className={["runtimeComponent", row.choice ? "expandable" : "", expanded ? "expanded" : ""].filter(Boolean).join(" ")}>
          {row.choice
            ? <button type="button" className="runtimeComponentHeader" aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
              data-runtime-component={row.id} onClick={() => onToggle(row)}>
              <span className="runtimeComponentLabel">{name}</span>{status}
            </button>
            : <div className="runtimeComponentHeader" data-runtime-component={row.id}><span className="runtimeComponentLabel">{name}</span>{status}</div>}
          {row.capabilities && row.capabilities.length > 0 &&
            <ul className="runtimeComponentCapabilities" aria-label={`${row.label} models`}>
              {row.capabilities.map(item => <li key={item.id}>
                <span>{item.label}</span>
                <StatusBadge tone={item.available ? "positive" : "neutral"}>{availabilityLabel(item.available ? "installed" : "notInstalled")}</StatusBadge>
              </li>)}
            </ul>}
          {!expanded && (row.tasks || []).map(task => <DownloadProgress key={task.id} task={task} onCancel={onCancel} />)}
          {expanded && <div className="runtimeComponentPanel" id={panelId} role="region" aria-label={row.label}>{renderPanel(row.choice!)}</div>}
        </li>;
      })}
    </ul>
  </section>;
}
