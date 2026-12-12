import React, { useEffect, useMemo, useState } from "react";
import type { DownloadTask, RuntimeManagerState, RuntimeRefreshOptions, RuntimeUiState } from "../types";
import {
  architectureLabel,
  availabilityLabel,
  formatDownloadPercent,
  formatRuntimeVersionTag,
  runtimeVersionTagger,
  formatUserError,
  resolveRuntimeNotice,
  sortInstalled
} from "../ui-helpers";
import { RefreshIcon, TrashIcon } from "../icons";
import { runtimeDefaultMenu, runtimeMakeDefaultChoice, runtimeOperationDefaults, runtimeRowDefaultable, runtimeDistinctLinks,
  runtimeCatalogPresentation, runtimeSummaryPresentation, runtimeManagementPresentation, runtimeRefreshFailure,
  runtimeRemovalPresentation, runtimeMinimumDetail, runtimeIncludedParts, runtimeInstallVersion, isRuntimeIncluded, isRuntimeSetupPending,
  translatorInstallBuild, translatorInstallRequirement } from "./runtime-tabs-model";
import { HelpTip } from "./HelpTip";
import { HelpList, helpItems } from "./HelpList";
import { PathDisplay } from "./PathDisplay";
import { RuntimeCatalogSources } from "./RuntimeCatalogSources";
import { RuntimeSetupSelector } from "./RuntimeSetupSelector";
import { RuntimeModelTable } from "./RuntimeModelTable";
import { installedRuntimeAvailability } from "../../../../core/runtime-install-availability.mjs";
import { componentSizeText } from "./components-model";
import { cpuLabel } from "../../../../core/cpu-labels.mjs";
import { ErrorText } from "./ErrorText";
import { StatusBadge } from "./StatusBadge";
import { RuntimeDefaultMenu } from "./RuntimeDefaultMenu";
import { DownloadProgress } from "./DownloadProgress";

export const EMPTY_RUNTIME_UI: RuntimeUiState[string] = {
  remoteOpen: {},
  installVersion: {},
  installVariant: {},
  installedSort: {},
  error: null
};

/** The actions every runtime panel calls, addressed by manager and section. */
export type RuntimeSectionHandlers = {
  getPathForFile?: (file: File) => string | null;
  updateRuntimeUiSection: (
    managerId: string,
    sectionId: string,
    key: "remoteOpen" | "installVersion" | "installVariant" | "installArchitecture" | "installedSort",
    value: any
  ) => void;
  onRuntimeRefresh: (managerId: string, sectionId: string, options?: RuntimeRefreshOptions) => void;
  onRuntimeInstall: (managerId: string, sectionId: string, version: string, variant?: string, architecture?: string) => unknown;
  onRuntimeImport?: (managerId: string, sectionId: string, version?: string) => void;
  onRuntimeRegister?: (managerId: string, sectionId: string, runtimePath?: string) => void;
  onRuntimeSetupAction?: (managerId: string, sectionId: string, setupActionId: string, toolVersion?: string) => void;
  onRuntimeInstalledAction?: (managerId: string, sectionId: string, version: string, installedActionId: string, architecture?: string) => void;
  onRuntimeSetDefault: (managerId: string, sectionId: string, version: string | null, variant?: string, selectionId?: string, architecture?: string) => void;
  onRuntimeUninstall: (managerId: string, sectionId: string, install: Record<string, any>) => unknown;
  onCancelDownload: (id: string) => void;
  onOpenSource?: (url: string) => void;
  /** Shows another runtime's panel, such as the runtime that installs this one's packages. */
  onOpenRuntime?: (managerId: string, sectionId: string) => void;
};

// The CPU an installed build is shown with names the Macs that can run its
// package. A catalog's declared build CPU or host requirement wins over the
// file's own CPU: a library that x86_64 Wine loads but whose package runs only
// on Apple Silicon is not tagged Intel. Two installations of one version from
// different build choices are told apart by that build choice. Only a build for
// another CPU than the automatic one carries a tag.
function buildArchitecture(install: Record<string, any>, section: Record<string, any>, installed: Record<string, any>[]): string | null {
  const slot = (row: Record<string, any>) => /^architecture:(.+)$/.exec(String(row.variant || ""))?.[1] || null;
  if (slot(install) && installed.some(row => row !== install && row.version === install.version && slot(row) && slot(row) !== slot(install)))
    return slot(install);
  const catalogs = section.catalog?.architectureCatalogs || {};
  const catalog = slot(install) && catalogs[slot(install) as string] ? catalogs[slot(install) as string] : section.catalog;
  const requirement = install.custom ? null : catalog?.versionRequirements?.[install.version];
  const hosts = (Array.isArray(requirement?.hostArchitectures) ? requirement.hostArchitectures : [])
    .map((value: string) => value === "x86_64" ? "x64" : value);
  const declared = requirement?.architecture || (hosts.length > 1 ? "universal" : hosts[0]) || null;
  return declared || install.architecture || null;
}

/** Everything one section's panel shows, read once for its Versions and Installed cards. */
export type RuntimeSectionModel = ReturnType<typeof useRuntimeSection>;

export function useRuntimeSection({ manager, section, ui, downloadTasks }: {
  manager: RuntimeManagerState; section: Record<string, any>; ui: RuntimeUiState[string]; downloadTasks: DownloadTask[];
}) {
  const versionTag = useMemo(() => runtimeVersionTagger(section), [section]);
  const management = runtimeManagementPresentation(section);
  const sectionId = String(section.id);
  // An Operation menu narrows a long list to the rows that serve one operation.
  const [itemGroup, setItemGroup] = useState<{ section: string; id: string }>({ section: "", id: "all" });
  const groupKey = `${manager.id}:${sectionId}`;
  const itemGroups: Array<Record<string, any>> = Array.isArray(section.itemGroups) ? section.itemGroups : [];
  const selectedItemGroup = itemGroup.section === groupKey && itemGroups.some(row => row.id === itemGroup.id) ? itemGroup.id : "all";
  const matchesItemGroup = (row: Record<string, any>) => selectedItemGroup === "all" || row.itemGroup === selectedItemGroup ||
    itemGroups.find(group => group.id === selectedItemGroup)?.operations?.some((operation: string) => (row.compatibleMethods || [row.operation || row.method]).includes(operation));
  const notice = resolveRuntimeNotice(section);
  const installVersion = runtimeInstallVersion(section, ui.installVersion[sectionId]);
  const supportsLatestOnly = Boolean(section.catalog?.supportsLatestOnly);
  const pendingAction = ui.pendingActions?.[sectionId] || null;
  const refreshing = management.local && (pendingAction === "refreshCatalog" || section.catalog?.status === "loading");
  const busy = Boolean(pendingAction && pendingAction !== "refreshCatalog") || refreshing;
  const message = ui.messages?.[sectionId] || null;
  const setupActions: Array<Record<string, any>> = (section.setupActions || manager.setupActions || []).filter(matchesItemGroup);
  const installed: Array<Record<string, any>> = [
    ...(Array.isArray(section.installed) ? section.installed : []),
    ...(Array.isArray(section.references) ? section.references : [])
  ].filter(matchesItemGroup);
  const variants: Array<Record<string, any>> = !section.architectureVariants && Array.isArray(section.variants) ? section.variants : [];
  const hasVariants = variants.length > 0;
  const hasMultipleVariants = variants.length > 1;
  const supportsDefault = section.supportsDefault !== false;
  const chosenSort = ui.installedSort[sectionId] || "default";
  const installedSort = !supportsDefault && chosenSort === "default" ? "newest" : chosenSort;
  const resolvedVariant = hasVariants ? ui.installVariant[sectionId] || section.defaultVariant || variants[0]?.id || "" : "";
  const catalogPresentation = runtimeCatalogPresentation(section.catalog, installVersion, resolvedVariant);
  const summary = runtimeSummaryPresentation(section, installVersion, message);
  const installedSorted = sortInstalled(installed, installedSort, supportsDefault ? section.defaultVersion || null : null,
    hasVariants ? section.defaultVariant || null : null);
  const defaultSelections: Array<Record<string, any>> | null = Array.isArray(section.defaultSelections) ? section.defaultSelections : null;
  if (installedSort === "default" && defaultSelections) {
    const preferred = new Set(defaultSelections.map(row => row.version));
    installedSorted.sort((a, b) => Number(preferred.has(b.version)) - Number(preferred.has(a.version)));
  }
  const downloads = useMemo(() => downloadTasks.filter(task => task.managerId === manager.id && task.sectionId === sectionId),
    [downloadTasks, manager.id, sectionId]);
  // Each installed version shows its size on disk; the backend measures the
  // shown manager's folders inside the profile while the section is open.
  const [installSizes, setInstallSizes] = useState<Record<string, { bytes: number; complete: boolean }>>({});
  const installDirs = installed.map(install => install.installDir).filter(Boolean).join("\n");
  useEffect(() => {
    const api = typeof window === "undefined" ? undefined : window.MacLauncher?.launcher;
    if (!installDirs || !api?.componentAction) return;
    let current = true;
    api.componentAction("sizes", { managerId: manager.id })
      .then(result => { if (current) setInstallSizes(previous => ({ ...previous, ...result?.sizes })); }).catch(() => {});
    return () => { current = false; };
  }, [manager.id, installDirs]);
  const defaultVariantLabel = hasMultipleVariants
    ? variants.find(variant => variant.id === section.defaultVariant)?.label || section.defaultVariant || "" : "";
  const subtitle = [summary.showDefaultVersion && section.defaultVersion ? `Default ${versionTag(section.defaultVersion)}` : "",
    summary.showDefaultVersion ? defaultVariantLabel : ""].filter(Boolean).join(" · ");
  // A default chosen in Runtimes stays until it is changed there; an automatic
  // one follows MacLauncher's choice.
  const savedDefault = section.defaultSource === "saved";
  // Each installed row's presentation, shared by the list and the Default menu.
  const automaticArchitecture = section.automaticArchitecture || section.launcherArchitecture;
  const preferredArchitecture = section.defaultArchitecture || automaticArchitecture;
  const installArchitecture = (row: Record<string, any>) => buildArchitecture(row, section, installedSorted);
  const installedRows = installedSorted.map(inst => {
    const peOnly = inst.translator?.files?.some((file: any) => file.format === "pe") && !inst.translator.files.some((file: any) => file.format === "macho");
    const installBuild = peOnly ? null : installArchitecture(inst);
    // Translator views name every build, so two builds of one version read as two labeled rows.
    const translatorBuild = manager.ui?.cpuBuildLabels === true
      ? translatorInstallBuild(inst, translatorInstallRequirement(inst, section)) : "";
    const otherBuild = !translatorBuild && manager.ui?.cpuBuildLabels !== false && installBuild && installBuild !== "universal" &&
      automaticArchitecture && installBuild !== automaticArchitecture ? installBuild : "";
    const defaultFor: string[] = defaultSelections?.filter(row => row.version === inst.version).map(row => row.label) || [];
    const isDefault = supportsDefault && (!inst.reference || runtimeRowDefaultable(inst)) && (
      defaultSelections ? defaultFor.length > 0 : inst.version === section.defaultVersion &&
      // A version installed only for another CPU, such as an Intel-only
      // build on Apple Silicon, is still the default.
      (!installArchitecture(inst) || installArchitecture(inst) === "universal" || !preferredArchitecture || installArchitecture(inst) === preferredArchitecture ||
        !installedSorted.some(row => row.version === inst.version && row.ready !== false && [preferredArchitecture, "universal"].includes(installArchitecture(row)))) &&
      (section.defaultVariant ? inst.variant === section.defaultVariant : true));
    const variantLabel = hasMultipleVariants && inst.variant
      ? variants.find(variant => variant.id === inst.variant)?.label || inst.variant : "";
    const label = [versionTag(inst.version), translatorBuild ? cpuLabel(translatorBuild) : otherBuild ? architectureLabel(otherBuild) : "",
      variantLabel, inst.custom ? "Custom" : ""].filter(Boolean).join(" · ");
    return { install: inst, isDefault, defaultFor, translatorBuild, otherBuild, variantLabel, label };
  });
  // A default shared by several sections can be installed in another one.
  // Only a downloaded runtime's default can be fetched later; a registered
  // application's list says only that none is registered.
  const defaultMissing = Boolean(supportsDefault && !defaultSelections && section.defaultVersion && !management.local &&
    ![section, ...(Array.isArray(manager.sections) ? manager.sections : [])]
      // A default can also be a copy that another runtime includes.
      .some((other: any) => ["installed", "references"].flatMap(key => Array.isArray(other?.[key]) ? other[key] : [])
        .some((inst: any) => inst.version === section.defaultVersion)));
  // Per-operation defaults keep their table's own choices.
  const defaultMenu = supportsDefault && !defaultSelections &&
    (installedRows.some(row => runtimeRowDefaultable(row.install)) || savedDefault)
    // The menu lists versions newest first, whatever order the list below uses.
    ? runtimeDefaultMenu(section, sortInstalled(installedSorted, "newest")
      .map(install => installedRows.find(row => row.install === install)!), versionTag) : null;
  return { manager, section, sectionId, ui, versionTag, management, itemGroups, selectedItemGroup, setItemGroup, groupKey, notice,
    installVersion, supportsLatestOnly, pendingAction, refreshing, busy, message, setupActions, installed, variants, hasVariants,
    supportsDefault, installedSort, resolvedVariant, catalogPresentation, summary, installedSorted, defaultSelections, downloads,
    installSizes, subtitle, savedDefault, installedRows, defaultMissing, defaultMenu,
    showInstalledSort: installed.length >= 4 };
}

// What the version list says about itself: its description, default, latest
// versions, counts, last check and notice. Shown in the Versions header's help.
function SectionDetails({ model, heading, onOpenSource }: { model: RuntimeSectionModel; heading?: string; onOpenSource?: (url: string) => void }) {
  const { section, summary, management, versionTag, catalogPresentation, notice } = model;
  return <div className="runtimeCatalogDetails">
    {heading && <div className="runtimeCatalogDetailsHeading">{heading}</div>}
    {section.description && <p>{section.description}</p>}
    {model.subtitle && <div>{model.subtitle}</div>}
    {summary.latestAvailableVersion && <div>Latest available {versionTag(summary.latestAvailableVersion)}</div>}
    {summary.latestInstalledVersion && <div>Latest installed {versionTag(summary.latestInstalledVersion)}</div>}
    <div>{summary.versionCount} {management.localFiles
      ? summary.versionCount === 1 ? "file" : "files" : management.local
      ? summary.versionCount === 1 ? "application" : "applications"
      : summary.versionCount === 1 ? "version" : "versions"}
      {summary.includedCount > 0 && ` · ${summary.includedCount} included`}
      {!management.local && summary.installedCount > 0 && ` · ${summary.installedCount} installed`}
    </div>
    {summary.checkedAt && <div>Last checked {new Date(summary.checkedAt).toLocaleString()}</div>}
    {!summary.checkedAt && summary.actionDetail && <div>{summary.actionDetail}</div>}
    {catalogPresentation.installLabel === "Build" && catalogPresentation.installHelpUrl && onOpenSource &&
      <a className="runtimeSourceLink" href={catalogPresentation.installHelpUrl} title={catalogPresentation.installHelpUrl}
        onClick={event => { event.preventDefault(); onOpenSource(catalogPresentation.installHelpUrl!); }}>Setup instructions</a>}
    {notice && <div className="runtimeNotice">
      <div className="runtimeNoticeTitle">{notice.title}</div>
      {notice.lines.map((line, index) => <div key={`${notice.title}-${index}`}
        className={["runtimeNoticeLine", line.mono ? "mono" : ""].filter(Boolean).join(" ")}>{line.text}</div>)}
    </div>}
  </div>;
}

/** The ways a section adds a version besides its download lists: its setup
 * actions, importing a copy and registering one in place. They read as one row
 * of buttons; each button's explanation is in the Versions header's help. */
function addActions(model: RuntimeSectionModel, handlers: RuntimeSectionHandlers) {
  const { manager, section, pendingAction, installVersion } = model;
  const catalog = section.catalog || {};
  const buttons = model.setupActions.filter(setup => !(setup.versions?.length > 0) && section.setupPresentation?.mode !== "table" &&
    !(section.setupPresentation?.mode === "select")).map(setup => ({
    id: `setup:${setup.id}`, label: setup.buttonLabel || setup.label || "Install", help: setup.description || "",
    pending: isRuntimeSetupPending(pendingAction, setup.id), pendingLabel: "Setting up…",
    disabled: Boolean(pendingAction) || setup.installed || setup.available === false,
    run: () => handlers.onRuntimeSetupAction?.(manager.id, model.sectionId, setup.id) }));
  if (catalog.importable && handlers.onRuntimeImport) buttons.push({ id: "import", label: catalog.importLabel || "Import runtime…",
    help: catalog.importDescription || "", pending: pendingAction === "import", pendingLabel: model.management.importBusyLabel,
    disabled: Boolean(pendingAction) || Boolean(catalog.importVersionRequired && !installVersion),
    run: () => handlers.onRuntimeImport!(manager.id, model.sectionId, catalog.importVersionRequired ? installVersion : undefined) });
  // A list of registered applications already has its own registration action,
  // such as Add CrossOver…, and a local-files source registers on its own card.
  const register = Boolean(section.customRuntime && handlers.onRuntimeRegister &&
    !(catalog.delivery === "local" && catalog.importable) &&
    !catalog.sources?.some((source: Record<string, any>) => source.delivery === "local-files" && source.registrationLabel));
  if (register) buttons.push({ id: "register", label: section.registrationPresentation?.label || "Register custom…",
    help: section.registrationPresentation?.description || "Registers a compatible executable, application or runtime folder in this list. Its files stay where they are and are not copied.",
    pending: pendingAction === "registerCustom", pendingLabel: "Registering…", disabled: model.busy,
    run: () => handlers.onRuntimeRegister!(manager.id, model.sectionId) });
  return buttons.filter(button => !(button.id.startsWith("setup:") && !handlers.onRuntimeSetupAction));
}

/** Versions: where versions come from. Each section's download lists, then one
 * row of every other way to add a version. Several sections, such as a
 * runtime's MacLauncher Builds package beside its upstream releases, share the
 * card with each source named. */
export function RuntimeVersionsCard({ models, handlers, identity, runtimeManagers, title }: {
  models: RuntimeSectionModel[]; handlers: RuntimeSectionHandlers; identity: string; runtimeManagers: RuntimeManagerState[]; title?: string;
}) {
  const several = models.length > 1;
  const single = several ? null : models[0];
  const heading = title || (single ? single.management.title : "Versions");
  const actions = models.map(model => ({ model, buttons: addActions(model, handlers) }));
  const help = helpItems(actions.flatMap(row => row.buttons.map(button => ({ label: button.label.replace(/…$/, ""), text: button.help }))));
  return <section className="runtimeSectionCard" aria-label={heading}>
    <div className="saveSectionTitle runtimeInstalledHeader">
      <div>
        <div className="runtimeSectionTitle">{heading}<HelpTip label={`About ${heading.toLowerCase()}`}>
          {models.map(model => <SectionDetails key={model.groupKey} model={model} onOpenSource={handlers.onOpenSource}
            heading={several ? model.manager.ui?.familySourceLabel || model.manager.ui?.sectionLabel || model.manager.label : undefined} />)}
          {help.length > 0 && <HelpList items={help} />}
        </HelpTip></div>
      </div>
      {/* Small controls keep this header the height of the Installed header. */}
      {single?.management.local && <LocalRefresh model={single} handlers={handlers} />}
    </div>
    <div className="runtimeSectionBody">
      {models.map(model => <VersionsBody key={model.groupKey} model={model} handlers={handlers} identity={identity}
        named={several} runtimeManagers={runtimeManagers} />)}
      {actions.some(row => row.buttons.length > 0) && <div className="runtimeAddActions" role="group" aria-label="Add a version">
        {actions.flatMap(row => row.buttons.map(button => <button key={`${row.model.groupKey}:${button.id}`} type="button" className="btn small"
          disabled={button.disabled} title={button.help || undefined} onClick={button.run}>
          {button.pending ? button.pendingLabel : button.label}
        </button>))}
      </div>}
    </div>
  </section>;
}

function LocalRefresh({ model, handlers }: { model: RuntimeSectionModel; handlers: RuntimeSectionHandlers }) {
  const { manager, sectionId, refreshing, busy, management, supportsLatestOnly } = model;
  const label = refreshing ? management.refreshingLabel : management.refreshLabel;
  const allLabel = refreshing ? "Refreshing all versions" : "All versions";
  const refresh = (options: RuntimeRefreshOptions) => {
    handlers.updateRuntimeUiSection(manager.id, sectionId, "remoteOpen", true);
    handlers.onRuntimeRefresh(manager.id, sectionId, options);
  };
  return <div className="runtimePanelHeaderActions">
    <button className={`btn small iconOnly runtimeRefresh${refreshing ? " refreshing" : ""}`} disabled={busy} aria-busy={refreshing}
      onClick={() => refresh(supportsLatestOnly ? { latestOnly: true } : {})} title={label} aria-label={label}>
      <RefreshIcon />
    </button>
    {supportsLatestOnly && <button className="btn small" disabled={busy} onClick={() => refresh({ latestOnly: false })}
      title={allLabel} aria-label={allLabel}>All versions</button>}
  </div>;
}

function VersionsBody({ model, handlers, identity, named, runtimeManagers }: {
  model: RuntimeSectionModel; handlers: RuntimeSectionHandlers; identity: string; named: boolean; runtimeManagers: RuntimeManagerState[];
}) {
  const { manager, section, sectionId, management, summary, itemGroups, pendingAction } = model;
  const [setupVersions, setSetupVersions] = useState<Record<string, string>>({});
  const versionedSetup = model.setupActions.filter(setup => setup.versions?.length > 0 && section.setupPresentation?.mode !== "table" &&
    section.setupPresentation?.mode !== "select");
  const links = runtimeDistinctLinks(section.sourceLinks || []);
  return <>
    {/* The Operation menu is laid out as the Version row below it: a muted label and a small menu sized to its choices. */}
    {itemGroups.length > 0 && <div className="runtimeSourceRow runtimeItemGroupRow"><label htmlFor={`runtime-item-group-${encodeURIComponent(model.groupKey)}`} className="runtimeSourceName">Operation</label>
      <select id={`runtime-item-group-${encodeURIComponent(model.groupKey)}`} className="input inputSmall runtimeVersionSelect runtimeItemGroup" value={model.selectedItemGroup}
        onChange={event => model.setItemGroup({ section: model.groupKey, id: event.target.value })}>
        <option value="all">All operations</option>{itemGroups.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
      </select></div>}
    {management.local && section.catalog?.description && <p className="dim">{section.catalog.description}</p>}
    {/* A download source shows the section's links beside its own; other lists show them here. */}
    {(management.local || section.catalog?.packagesFrom) && links.length > 0 && <div className="runtimeSourceLinks">
      {links.map(link => <a key={link.url} href={link.url} className="runtimeSourceLink" title={link.url}
        onClick={event => { event.preventDefault(); handlers.onOpenSource?.(link.url); }}>{link.label}</a>)}
    </div>}
    {model.refreshing && <div className="runtimeMeta"><span className="dim" role="status">{management.refreshingLabel}…</span></div>}
    {summary.actionMessage && (management.local || !model.message?.startsWith("Versions updated")) &&
      <div className="dim runtimeActionStatus" role="status">{summary.actionMessage}</div>}
    {management.local && section.catalog?.status === "error" &&
      <div className="dim runtimeAvailability runtimeRefreshFailure" role="alert">{runtimeRefreshFailure(section.catalog, section.catalog.error)}</div>}
    {/* A runtime whose packages another runtime installs names that runtime instead of an empty download list. */}
    {!management.local && section.catalog?.packagesFrom && (() => {
      const from = section.catalog.packagesFrom;
      const target = runtimeManagers.find(item => item.id === from.managerId);
      const label = from.label || target?.label || from.managerId;
      return <div className="runtimeMeta runtimePackagesFrom">
        <span className="dim">{label} installs these versions, and its panel lists their downloads and updates.</span>
        {target && handlers.onOpenRuntime && <button type="button" className="btn small"
          onClick={() => handlers.onOpenRuntime!(target.id, from.sectionId || target.sections?.[0]?.id || "default")}>Open {label}</button>}
      </div>;
    })()}
    {!management.local && !section.catalog?.packagesFrom && <RuntimeCatalogSources managerId={manager.id} section={section}
      identity={identity} links={section.sourceLinks} named={named} registration={manager.ui?.registration}
      cpuBuildLabels={manager.ui?.cpuBuildLabels === true}
      ui={model.ui} busy={model.busy} variant={model.resolvedVariant}
      downloads={model.downloads} onOpenSource={handlers.onOpenSource}
      onRegister={section.customRuntime && handlers.onRuntimeRegister ? runtimePath => handlers.onRuntimeRegister!(manager.id, sectionId, runtimePath) : undefined}
      pathForFile={handlers.getPathForFile}
      onRefresh={options => handlers.onRuntimeRefresh(manager.id, sectionId, options)}
      onSelect={(key, field, value) => handlers.updateRuntimeUiSection(manager.id, key, field, value)}
      onInstall={(version, variant, architecture) => architecture ? handlers.onRuntimeInstall(manager.id, sectionId, version, variant, architecture) : handlers.onRuntimeInstall(manager.id, sectionId, version, variant)} />}
    {section.setupPresentation?.mode === "table" && <RuntimeModelTable actions={model.setupActions} installed={model.installedSorted} section={section} busy={model.busy}
      onInstall={id => handlers.onRuntimeSetupAction?.(manager.id, sectionId, id)}
      onRemove={row => handlers.onRuntimeUninstall(manager.id, sectionId, row)}
      onDefault={(row, selectionId) => handlers.onRuntimeSetDefault(manager.id, sectionId, row.version, row.variant, selectionId)} />}
    {section.setupPresentation?.mode === "select" && model.setupActions.length > 0 && handlers.onRuntimeSetupAction &&
      model.setupActions.every(row => !row.versions?.length) &&
      <RuntimeSetupSelector key={model.groupKey} id={`runtime-setup-selection-${encodeURIComponent(model.groupKey)}`} actions={model.setupActions as any[]}
        label={section.setupPresentation.label || "Install"} searchLabel={section.setupPresentation.searchLabel} busy={Boolean(pendingAction)}
        onAction={id => handlers.onRuntimeSetupAction!(manager.id, sectionId, id)} />}
    {/* A tool installed with a version of its own, such as GameMaker's Igor, keeps its version menu beside its action. */}
    {versionedSetup.length > 0 && handlers.onRuntimeSetupAction && versionedSetup.map(setup => {
      const key = JSON.stringify([manager.id, sectionId, setup.id]);
      const selected = setup.versions?.includes(setupVersions[key]) ? setupVersions[key] : setup.selectedVersion || setup.version;
      const installed = setup.installed && (!setup.installedVersion || setup.installedVersion === selected);
      const versionInstalled = installed || setup.installedVersions?.includes(selected);
      const label = setup.toolLabel || setup.label;
      return <div className="runtimeSourceRow runtimeSetupRow" key={setup.id}>
        <label className="runtimeSourceName" htmlFor={`runtime-setup-${encodeURIComponent(key)}`}>{label}</label>
        <select id={`runtime-setup-${encodeURIComponent(key)}`} className="input inputSmall runtimeVersionSelect" aria-label={`${label} version`}
          value={selected} disabled={Boolean(pendingAction)} onChange={event => setSetupVersions(current => ({ ...current, [key]: event.target.value }))}>
          {setup.versions.map((version: string) => <option key={version} value={version} title={version}>{formatRuntimeVersionTag(version, setup)}</option>)}
        </select>
        <button className="btn small primary" disabled={Boolean(pendingAction) || installed || setup.available === false} title={setup.description || undefined}
          onClick={() => handlers.onRuntimeSetupAction!(manager.id, sectionId, setup.id, selected)}>
          {isRuntimeSetupPending(pendingAction, setup.id) ? "Setting up…" : installed ? "Installed" : versionInstalled ? "Use version" : setup.buttonLabel || setup.label || "Install"}
        </button>
      </div>;
    })}
  </>;
}

/** Installed: every installed, included and registered row, the Default menu
 * and the sort menu. Several sections listed together, such as a runtime's
 * MacLauncher Builds package and its upstream releases, each keep their own
 * default, so each is a group under its source's name. */
export function RuntimeInstalledCard({ groups, handlers }: {
  groups: Array<{ model: RuntimeSectionModel; label?: string }>; handlers: RuntimeSectionHandlers;
}) {
  const shown = groups.filter(group => group.model.section.setupPresentation?.mode !== "table");
  if (!shown.length) return null;
  const several = shown.length > 1;
  const single = several ? null : shown[0].model;
  const listed = several ? shown.filter(group => group.model.installedRows.length > 0 || group.model.defaultMissing) : shown;
  return <section className="saveSection runtimeSection" aria-label="Installed">
    <div className="saveSectionTitle runtimeInstalledHeader">
      <span>Installed</span>
      {single && <InstalledControls model={single} handlers={handlers} />}
    </div>
    {listed.length === 0 ? <div className="empty">{shown[0].model.management.emptyLabel}</div>
      : listed.map(group => <React.Fragment key={group.model.groupKey}>
        {several && <div className="runtimeInstalledGroup">
          <span className="runtimeInstalledGroupName">{group.label || group.model.manager.label}</span>
          <InstalledControls model={group.model} handlers={handlers} />
        </div>}
        <InstalledRows model={group.model} handlers={handlers} />
      </React.Fragment>)}
  </section>;
}

function InstalledControls({ model, handlers }: { model: RuntimeSectionModel; handlers: RuntimeSectionHandlers }) {
  const { manager, sectionId, defaultMenu, showInstalledSort, supportsDefault, installedSort, busy } = model;
  if (!defaultMenu && !showInstalledSort) return null;
  return <span className="runtimeInstalledHeaderRight">
    {defaultMenu && <RuntimeDefaultMenu id={`runtime-default-${encodeURIComponent(manager.id)}-${encodeURIComponent(sectionId)}`}
      ariaLabel="Default version" menu={defaultMenu} disabled={busy}
      onChoose={choice => handlers.onRuntimeSetDefault(manager.id, sectionId, choice.version, choice.variant, undefined, choice.architecture)} />}
    {showInstalledSort && <select className="input inputSmall" aria-label="Sort installed items" value={installedSort}
      onChange={event => handlers.updateRuntimeUiSection(manager.id, sectionId, "installedSort", event.target.value)}>
      {supportsDefault && <option value="default">Default first</option>}
      <option value="newest">Newest first</option>
      <option value="oldest">Oldest first</option>
      <option value="path">Path</option>
    </select>}
  </span>;
}

function InstalledRows({ model, handlers }: { model: RuntimeSectionModel; handlers: RuntimeSectionHandlers }) {
  const { manager, section, sectionId, installedRows, versionTag, busy, supportsDefault, defaultSelections, savedDefault, installSizes } = model;
  // An empty list says only that its default is not installed yet, in the empty line's place.
  const missing = model.defaultMissing && <div className={installedRows.length ? "dim runtimeAvailability runtimeDefaultMissing" : "empty runtimeDefaultMissing"}
    data-runtime-default-missing="true">
    The default version, {versionTag(section.defaultVersion)}, is not installed. MacLauncher asks before downloading it when a game needs it.
  </div>;
  if (!installedRows.length) return missing || <div className="empty">{model.management.emptyLabel}</div>;
  return <>
    {missing}
    <div className="saveList">
      {installedRows.map(({ install: inst, isDefault, defaultFor, translatorBuild, otherBuild, variantLabel, label }) => {
        // Make default beside each usable row keeps the Default menu's choice one
        // click away, and makes the automatic default a chosen one.
        const makeDefault = runtimeMakeDefaultChoice({ install: inst, isDefault, label },
          { supportsDefault, perOperation: Boolean(defaultSelections), saved: savedDefault });
        // A runtime with a default per operation offers Make default for each operation the row serves.
        const operationDefaults = supportsDefault && defaultSelections
          ? runtimeOperationDefaults(inst, defaultSelections).filter(scope => scope.makeDefault) : [];
        const installDetail = typeof inst.detail === "string" && inst.detail.trim() ? inst.detail.trim() : "";
        const apis = (Array.isArray(inst.apis) ? inst.apis : Array.isArray(inst.translator?.apis) ? inst.translator.apis : [])
          .filter((api: unknown): api is string => typeof api === "string").sort((a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }));
        // Where the row comes from is on hover over its name.
        const about = [inst.platformKey, installDetail,
          (!isRuntimeIncluded(inst) || inst.reference) && !inst.custom ? inst.installDir : ""].filter(Boolean).join("\n");
        // A library installed with this version, such as a Ren'Py SDK's Live2D, reads as its own line:
        // its summary, otherwise the version of a working library.
        const libraries = Object.entries(inst.libraries || {}).flatMap(([id, library]: [string, any]) => {
          const summary = typeof library?.summary === "string" && library.summary ? library.summary
            : library?.ready ? String(library.version || library.apiProfile || "") : "";
          return summary ? [{ id, text: `${library.label || id}: ${summary}`,
            title: library.ready ? "" : String(library.detail || library.reason || "") }] : [];
        });
        const removal = runtimeRemovalPresentation(inst, section);
        return <div className="saveRow" key={`${inst.version}-${inst.platformKey}-${inst.variant}-${inst.architecture}`}>
          <div className="saveRowMain">
            <div className="saveName">
              <span title={about || undefined}>{versionTag(inst.version)}</span>
              {translatorBuild ? <span className="badge" data-cpu-build={translatorBuild} title="CPU build">{cpuLabel(translatorBuild)}</span>
                : otherBuild && <span className="badge">{architectureLabel(otherBuild)}</span>}
              {/* A chosen default reads Default; one MacLauncher chose reads Automatic default and can change after updates. */}
              {isDefault && <span className="badge badgeAccent" data-runtime-default={defaultSelections || savedDefault ? "saved" : "automatic"}
                title={defaultFor.length ? `Automatic for ${defaultFor.join(", ")}` : savedDefault ? undefined
                  : "MacLauncher chose this version. It can choose another after updates until a default is chosen."}>
                {defaultSelections || savedDefault ? "Default" : "Automatic default"}
              </span>}
              {inst.ready === false && <StatusBadge tone="warning">{availabilityLabel(installedRuntimeAvailability(inst) || "needsRepair")}</StatusBadge>}
              {isRuntimeIncluded(inst) && <StatusBadge>{availabilityLabel("included")}</StatusBadge>}
              {inst.custom && <span className="badge">Custom</span>}
              {variantLabel && <span className="badge">{variantLabel}</span>}
            </div>
            {/* A registration is told apart from an installed copy of the same release by its own folder. */}
            {inst.custom && (inst.installDir || inst.version) && <div className="dim mono runtimeRegisteredPath"><PathDisplay path={inst.installDir || inst.version} /></div>}
            {inst.installDir && installSizes[inst.installDir] && <div className="dim" data-runtime-size="true">
              {componentSizeText({ path: inst.installDir, bytes: installSizes[inst.installDir].bytes, sizeComplete: installSizes[inst.installDir].complete })}</div>}
            {runtimeMinimumDetail(inst.minimumMacOS) && <div className="dim">{runtimeMinimumDetail(inst.minimumMacOS)}</div>}
            {apis.length > 0 && <div className="dim">{apis.join(", ")}</div>}
            {runtimeIncludedParts(inst.componentSummary).length > 0 &&
              <div className="dim" data-runtime-components="true">Includes {runtimeIncludedParts(inst.componentSummary).map((part, index) =>
                <React.Fragment key={index}>{index ? " · " : ""}<span className="runtimeIncludedPart">{part}</span></React.Fragment>)}</div>}
            {libraries.map(library => <div className="dim" data-runtime-library={library.id} key={library.id} title={library.title || undefined}>{library.text}</div>)}
            {inst.error && <div className="dim">{formatUserError(inst.error)}</div>}
          </div>
          {(!inst.reference || makeDefault) && <div className="saveRowActions">
            {makeDefault && <button type="button" className="btn small" disabled={busy} title={`Make ${makeDefault.label} the default`}
              onClick={() => handlers.onRuntimeSetDefault(manager.id, sectionId, makeDefault.version, makeDefault.variant, undefined, makeDefault.architecture)}>Make default</button>}
            {operationDefaults.map(scope => <button type="button" className="btn small" key={scope.id} disabled={busy}
              title={`Make ${label} the default for ${scope.label}`}
              onClick={() => handlers.onRuntimeSetDefault(manager.id, sectionId, inst.version, inst.variant, scope.id)}>
              Make default for {scope.label}</button>)}
            {/* An included copy offers Make default only; it is never repaired or removed here. */}
            {handlers.onRuntimeInstalledAction && !inst.reference && (inst.actions || []).filter((action: any) => action.available !== false && action.hidden !== true).map((action: any) =>
              <button className="btn small" key={action.id} disabled={busy}
                onClick={() => handlers.onRuntimeInstalledAction!(manager.id, sectionId, inst.version, action.id, inst.architecture)}>
                {action.label}
              </button>)}
            {!inst.reference && inst.removable !== false && <button className="btn small iconOnly danger" disabled={busy}
              title={removal.label} aria-label={removal.label} onClick={() => handlers.onRuntimeUninstall(manager.id, sectionId, inst)}>
              <TrashIcon />
            </button>}
          </div>}
        </div>;
      })}
    </div>
  </>;
}

/** A download summary for the panel header: one task by name and percent, several by count. */
export function runtimeDownloadSummary(downloads: DownloadTask[]) {
  if (downloads.length === 0) return null;
  if (downloads.length > 1) return `Downloading ${downloads.length} items`;
  const task = downloads[0];
  const percent = formatDownloadPercent(task);
  const label = task.detail || (task.version ? `v${task.version}` : task.label);
  return percent !== null ? `Downloading ${label} · ${percent}%` : `Downloading ${label}`;
}

/** One or several sections shown as one runtime: their downloads in progress,
 * the last action error, one Versions card and one Installed card. */
export function RuntimeSectionsPanel({ models, handlers, identity, runtimeManagers, showIdentity = false, showDownloads = true, id, lead }: {
  models: RuntimeSectionModel[]; handlers: RuntimeSectionHandlers; identity: string; runtimeManagers: RuntimeManagerState[];
  showIdentity?: boolean; showDownloads?: boolean; id?: string;
  /** Shown above Versions, such as the components a section lists. */
  lead?: React.ReactNode;
}) {
  const downloads = models.flatMap(model => model.downloads);
  const summary = runtimeDownloadSummary(downloads);
  return <div className="runtimeTabPanel" id={id}>
    <div className="runtimePanel">
      {(showIdentity || summary) && <div className="runtimePanelHeader">
        <div>{showIdentity && <div className="runtimePanelTitle">{identity}</div>}</div>
        <div className="runtimePanelHeaderActions">{summary && <div className="chip">{summary}</div>}</div>
      </div>}
      {models.map(model => <ErrorText key={model.groupKey} error={model.ui.error} inline className="runtimeError" />)}
      {showDownloads && downloads.map(task => <DownloadProgress key={task.id} task={task} onCancel={handlers.onCancelDownload} />)}
      {lead}
      <RuntimeVersionsCard models={models} handlers={handlers} identity={identity} runtimeManagers={runtimeManagers} />
      <RuntimeInstalledCard groups={models.map(model => ({ model,
        label: model.manager.ui?.familySourceLabel || model.manager.ui?.sectionLabel || model.manager.label }))} handlers={handlers} />
    </div>
  </div>;
}

type SectionInput = { key: string; manager: RuntimeManagerState; section: Record<string, any>; ui: RuntimeUiState[string] };

function SectionModelReader({ input, downloadTasks, children }: {
  input: SectionInput; downloadTasks: DownloadTask[]; children: (model: RuntimeSectionModel) => React.ReactNode;
}) {
  return <>{children(useRuntimeSection({ manager: input.manager, section: input.section, ui: input.ui, downloadTasks }))}</>;
}

/** The models of several sections, each read by a component of its own, so a
 * panel can list any number of sections together. */
export function RuntimeSectionModels({ inputs, downloadTasks, children, read = [] }: {
  inputs: SectionInput[]; downloadTasks: DownloadTask[]; children: (models: RuntimeSectionModel[]) => React.ReactNode; read?: RuntimeSectionModel[];
}): React.ReactElement {
  if (!inputs.length) return <>{children(read)}</>;
  const [first, ...rest] = inputs;
  return <SectionModelReader key={first.key} input={first} downloadTasks={downloadTasks}>
    {model => <RuntimeSectionModels inputs={rest} downloadTasks={downloadTasks} read={[...read, model]}>{children}</RuntimeSectionModels>}
  </SectionModelReader>;
}
