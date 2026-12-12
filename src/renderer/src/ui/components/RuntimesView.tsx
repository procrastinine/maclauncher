import React, { useEffect, useMemo, useRef, useState } from "react";
import type { DownloadTask, LauncherState, RuntimeManagerState, RuntimeRefreshOptions, RuntimeUiState } from "../types";
import { resolveRuntimeSections, resolveRuntimeSection } from "../ui-helpers";
import { DownloadIcon } from "../icons";
import { renderRegistration } from "./RuntimeCatalogSources";
import { groupRuntimeManagers, splitRuntimeGroupsByHost, resolveRuntimeTabSelection, runtimeGroupSections, runtimeSectionTabs, runtimeChoiceForQuery, runtimeTabChoice, runtimeRequestPending,
  runtimeTabMovement, runtimeRemovalPresentation, runtimeInstallVersion, runtimeStateLoading,
  managedRuntimeSections, runtimePendingAction, runtimeRefreshPayload, runtimeSourceUiKey, runtimeManagementPresentation } from "./runtime-tabs-model";
import type { RuntimeTabGroup, RuntimeTabSection, RuntimeSectionTab } from "./runtime-tabs-model";
import { LauncherViewHeader } from "./LauncherViewHeader";
import { ScrollableTabStrip } from "./ScrollableTabStrip";
import { SearchableSidebar } from "./SearchableSidebar";
import { ShaderCollections } from "./ShaderLibraryFamily";
import { presentRuntimeManagers, runtimeCategories, withLauncherLibraries } from "../../../../modules/runtime-presentations";
import { PluginLibrary } from "./PluginLibrary";
import type { RuntimeSettingsApi } from "./RuntimeSettingsWindow";
import { ComponentsView } from "./ComponentsView";
import { PopoverButton } from "./Popover";
import { StatusBadge } from "./StatusBadge";
import { RuntimeComponentList } from "./RuntimeComponentList";
import type { RuntimeComponentRow } from "./RuntimeComponentList";
import { EMPTY_RUNTIME_UI, RuntimeSectionModels, RuntimeSectionsPanel } from "./RuntimeSectionPanel";
import type { RuntimeSectionHandlers } from "./RuntimeSectionPanel";
import { DownloadProgress } from "./DownloadProgress";
import { isolatedItem } from "./ItemBoundary";

import { confirmAction } from "../confirm-action";

type RuntimesViewProps = Omit<RuntimeSectionHandlers, "onOpenRuntime"> & {
  state?: LauncherState;
  settingsApi?: RuntimeSettingsApi;
  runtimeManagers: RuntimeManagerState[];
  runtimeUi: RuntimeUiState;
  runtimeManagerId: string | null;
  runtimeSectionId: string | null;
  navigationKey?: number;
  downloadTasks: DownloadTask[];
  setRuntimeManagerId: React.Dispatch<React.SetStateAction<string | null>>;
  setRuntimeSectionId: React.Dispatch<React.SetStateAction<string | null>>;
  onRuntimeSetDefault: (managerId: string, sectionId: string, version: string | null, variant?: string, selectionId?: string, architecture?: string) => void;
};

// A component's explanation: its description, then its requirements on a line of their own.
function componentHelpText(component: Record<string, any>) {
  return [component.description, component.requirements].filter(text => typeof text === "string" && text.trim()).join("\n");
}

export function RuntimesView(props: RuntimesViewProps) {
  const { state, settingsApi, runtimeManagers, runtimeUi, runtimeManagerId, runtimeSectionId, navigationKey, downloadTasks,
    setRuntimeManagerId, setRuntimeSectionId, updateRuntimeUiSection, onRuntimeRefresh, onRuntimeInstall, onRuntimeSetDefault,
    onRuntimeUninstall, onCancelDownload, onOpenSource } = props;
  const runtimeGroups = useMemo(() => splitRuntimeGroupsByHost(groupRuntimeManagers(presentRuntimeManagers(withLauncherLibraries(runtimeManagers)), runtimeCategories),
    resolveRuntimeSections), [runtimeManagers]);
  const [runtimeGroupId, setRuntimeGroupId] = useState<string | null>(null);
  const selection = useMemo(() => resolveRuntimeTabSelection(runtimeGroups, runtimeManagerId,
    runtimeSectionId, resolveRuntimeSections, runtimeGroupId), [runtimeGroups, runtimeManagerId, runtimeSectionId, runtimeGroupId]);
  const activeRuntimeGroup = selection.group;
  const activeRuntimeChoices = selection.sections;
  const componentGroup = Boolean(activeRuntimeGroup?.managers.some(manager => manager.ui?.componentGroup));
  const activeRuntimeChoice = selection.section;
  const sectionTabs = runtimeSectionTabs(activeRuntimeChoices);
  // A visible section tab names its panel.
  const tabStrip = !componentGroup && sectionTabs.length > 1;
  const activeSectionTab = sectionTabs.find(tab => tab.choices.some(choice => choice.id === activeRuntimeChoice?.id));
  const activeRuntimeManager = activeRuntimeChoice?.manager || null;
  const activeRuntimeSection = activeRuntimeChoice?.section || null;
  const shaderLibrary = activeRuntimeManager?.ui?.library === "shaders";
  const pluginLibrary = activeRuntimeManager?.ui?.library === "plugins";
  const componentLibrary = activeRuntimeManager?.ui?.library === "components";
  const remembered = useRef(new Map<string, { managerId: string; sectionId: string }>());
  const rememberedSections = useRef(new Map<string, string>());
  const activeRuntimeSectionId = activeRuntimeChoice?.sectionId || null;
  const uiFor = (managerId: string) => runtimeUi[managerId] || EMPTY_RUNTIME_UI;
  const activeRuntimeUi = activeRuntimeManager ? uiFor(activeRuntimeManager.id) : EMPTY_RUNTIME_UI;

  useEffect(() => {
    if (!activeRuntimeManager) return;
    if (!activeRuntimeSectionId) return;
    if (runtimeRequestPending(activeRuntimeGroup, activeRuntimeChoices, runtimeManagerId)) return;
    if (runtimeManagerId !== activeRuntimeManager.id) setRuntimeManagerId(activeRuntimeManager.id);
    if (runtimeSectionId !== activeRuntimeSectionId) setRuntimeSectionId(activeRuntimeSectionId);
    if (activeRuntimeGroup) remembered.current.set(activeRuntimeGroup.id,
      { managerId: activeRuntimeManager.id, sectionId: activeRuntimeSectionId });
    rememberedSections.current.set(activeRuntimeManager.id, activeRuntimeSectionId);
  }, [activeRuntimeManager, activeRuntimeGroup, activeRuntimeChoices, activeRuntimeSectionId, runtimeManagerId, runtimeSectionId, setRuntimeManagerId, setRuntimeSectionId]);
  // A choice made inside the shown entry keeps that entry; choosing an entry in
  // the sidebar names its own.
  function selectSection(choice: RuntimeTabSection, group: RuntimeTabGroup | null = activeRuntimeGroup) {
    const next = runtimeTabChoice(group, choice);
    setRuntimeGroupId(next.groupId);
    setRuntimeManagerId(next.managerId);
    setRuntimeSectionId(next.sectionId);
  }
  function selectSectionTab(tab: RuntimeSectionTab) {
    const next = tab.choices.find(choice => choice.sectionId === rememberedSections.current.get(choice.managerId)) || tab.choices[0];
    if (next) selectSection(next);
  }
  // A search that names one of the entry's tabs opens that tab; otherwise the
  // entry opens at the tab it last showed.
  function selectGroup(group: RuntimeTabGroup, query = "") {
    setRuntimeGroupId(group.id);
    const choices = runtimeGroupSections(group, resolveRuntimeSections);
    const prior = remembered.current.get(group.id);
    const next = runtimeChoiceForQuery(choices, query, group.label) ||
      choices.find(choice => choice.managerId === prior?.managerId && choice.sectionId === prior?.sectionId) || choices[0];
    if (next) selectSection(next, group);
  }
  // Opening Runtimes at a runtime chooses its entry anew: the automatic CPU's
  // entry when the runtime has one for each CPU.
  useEffect(() => { setRuntimeGroupId(null); }, [navigationKey]);
  // A component row opens in place. Opening Runtimes at a component's runtime,
  // such as from a game's graphics menu, opens its row.
  const [expandedId, setExpandedId] = useState<string | null>(() => runtimeManagerId ? activeRuntimeChoice?.id || null : null);
  const expandOnNavigation = useRef(true);
  useEffect(() => { expandOnNavigation.current = true; }, [navigationKey]);
  useEffect(() => {
    if (!expandOnNavigation.current || !activeRuntimeChoice || runtimeRequestPending(activeRuntimeGroup, activeRuntimeChoices, runtimeManagerId)) return;
    expandOnNavigation.current = false;
    if (runtimeManagerId) setExpandedId(activeRuntimeChoice.id);
  }, [activeRuntimeChoice, activeRuntimeGroup, activeRuntimeChoices, runtimeManagerId, navigationKey]);
  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, index: number, count: number, select: (index: number) => void) {
    const next = runtimeTabMovement(event.key, index, count);
    if (next === null) return;
    event.preventDefault(); select(next);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus({ preventScroll: true });
  }
  const handlers: RuntimeSectionHandlers = { ...props,
    onOpenRuntime: (managerId, sectionId) => { setRuntimeManagerId(managerId); setRuntimeSectionId(sectionId); } };
  const activeRuntimeIdentity = activeRuntimeManager?.label || activeRuntimeSection?.label || activeRuntimeGroup?.label || "Runtime";
  // A tab that holds several runtimes (ui.sectionGroupId) shows them together:
  // as a component list when one of them lists components, otherwise as one
  // runtime whose versions come from each of them.
  const sectionGroup = Boolean(activeRuntimeManager?.ui?.sectionGroupId);
  const groupChoices = sectionGroup ? activeSectionTab?.choices || [] : [];
  const componentsSection = groupChoices.find(choice => Array.isArray(choice.section.components))?.section || null;
  const familyGroup = sectionGroup && !componentsSection && groupChoices.length > 0;
  // A runtime of its own that lists components shows them above its versions.
  const ownComponents = !sectionGroup && !componentGroup && Array.isArray(activeRuntimeSection?.components) &&
    activeRuntimeSection.components.length > 0 ? activeRuntimeSection : null;
  const listedComponents = componentsSection || ownComponents;
  const showRuntimeIdentity = !shaderLibrary && !sectionGroup && !tabStrip && !(activeRuntimeChoices.length > 1 && activeRuntimeIdentity === activeRuntimeChoice?.label);
  const panel = (choices: RuntimeTabSection[], identity: string, options: { showIdentity?: boolean; showDownloads?: boolean; id?: string; lead?: React.ReactNode } = {}) =>
    choices.some(choice => runtimeStateLoading(choice.section))
      ? <div className="runtimeTabPanel" id={options.id}><div className="runtimePanel">
        {choices.map(({ manager, sectionId }) => manager.ui?.registration && renderRegistration({
          registration: manager.ui.registration, busy: Boolean(uiFor(manager.id).pendingActions?.[sectionId]),
          onOpenSource, pathForFile: props.getPathForFile,
          onRegister: props.onRuntimeRegister ? file => props.onRuntimeRegister!(manager.id, sectionId, file) : undefined
        }))}
        <div className="empty" role="status">{choices.some(choice => choice.manager.ui?.registration) ? "Reading installed versions…" : "Loading…"}</div>
      </div></div>
      : <RuntimeSectionModels key={choices.map(choice => choice.id).join("|")} downloadTasks={downloadTasks}
        inputs={choices.map(choice => ({ key: choice.id, manager: choice.manager, section: choice.section, ui: uiFor(choice.managerId) }))}>
        {models => <RuntimeSectionsPanel models={models} handlers={handlers} identity={identity} runtimeManagers={runtimeManagers} {...options} />}
      </RuntimeSectionModels>;
  // Rows of a component list: each runtime of a component group, or each
  // component a section lists, with the runtime that manages its files.
  const componentRows: RuntimeComponentRow[] = componentGroup ? activeRuntimeChoices.map(choice => {
    const ready = (choice.section.installed || []).some((row: Record<string, any>) => row.ready !== false);
    const tasks = downloadTasks.filter(task => task.managerId === choice.managerId && task.sectionId === choice.sectionId);
    return { id: choice.id, label: choice.label, choice, tasks, available: ready,
      status: <StatusBadge tone={ready ? "positive" : "neutral"}>{tasks.length ? "Preparing…" : ready ? "Installed" : "Automatic on Play"}</StatusBadge> };
  }) : listedComponents ? (listedComponents.components as Array<Record<string, any>>).map(component => {
    const choice = groupChoices.find(item => item.manager.ui?.componentId === component.id) || null;
    return { id: String(component.id), label: component.label, version: component.version, status: component.status, available: component.available,
      help: componentHelpText(component), capabilities: component.capabilities || choice?.section.capabilities, choice,
      tasks: choice ? downloadTasks.filter(task => task.managerId === choice.managerId && task.sectionId === choice.sectionId) : [] };
  }) : [];
  const componentList = (label: string, title: string, description?: string) => <div className="runtimePanel">{componentCard(label, title, description)}</div>;
  const componentCard = (label: string, title: string, description?: string) =>
    <RuntimeComponentList label={label} title={title} description={description} rows={componentRows} expandedId={expandedId} onCancel={onCancelDownload}
      onToggle={row => {
        if (!row.choice) return;
        if (expandedId === row.choice.id) { setExpandedId(null); return; }
        selectSection(row.choice); setExpandedId(row.choice.id);
      }}
      renderPanel={choice => panel([choice], choice.label, { showDownloads: true, id: `runtime-panel-${choice.managerId}-${choice.sectionId}` })} />;

  return (
    <main className="launcherView runtimesView" aria-labelledby="runtimes-title">
        <LauncherViewHeader title="Runtimes" titleId="runtimes-title" />
        <div className="launcherSidebarLayout">
          <SearchableSidebar label="Runtime groups" searchLabel="Search runtimes" selectedId={activeRuntimeGroup?.id || null}
            selectionKey={`${navigationKey ?? 0}:${activeRuntimeChoice?.id || ""}`}
            panelId={`runtime-group-panel-${activeRuntimeGroup?.id || "empty"}`}
            items={runtimeGroups.map(group => ({ id: group.id, label: group.label, heading: group.heading,
              keywords: [...group.managers.flatMap(manager => [manager.id, manager.label, manager.ui?.registration?.label || ""]),
                ...runtimeGroupSections(group, resolveRuntimeSections).map(choice => choice.label)] }))}
            accessory={<PopoverButton className="runtimeDownloadMenu" buttonClassName="btn iconOnly runtimeDownloadToggle"
              popoverClassName="menuPopover runtimeDownloadDropdown" ariaLabel="Downloads" title="Downloads"
              label={<><DownloadIcon />{downloadTasks.length > 0 && <span className="runtimeDownloadBadge">{downloadTasks.length}</span>}</>}>
              {downloadTasks.length === 0 ? (
                <div className="runtimeDownloadEmpty">
                  No active downloads.
                </div>
              ) : (
                downloadTasks.map(task => <DownloadProgress key={task.id} task={task} onCancel={onCancelDownload} />)
              )}
            </PopoverButton>}
            onSelect={(id, query) => { const group = runtimeGroups.find(group => group.id === id); if (group) selectGroup(group, query); }} />
          <div className="launcherSidebarContent">
          {tabStrip && <ScrollableTabStrip label={`${activeRuntimeGroup?.label || "Runtime"} sections`}
            className="runtimeLineTabs" tabsClassName="runtimeTabs"
            selectedTabId={activeSectionTab ? `runtime-section-tab-${encodeURIComponent(activeSectionTab.id)}` : null}>
            {sectionTabs.map((tab, index) => {
              const active = activeSectionTab?.id === tab.id;
              // The backend's own name, when it differs from the tab, is available on hover.
              const backend = tab.choices.length === 1 ? tab.choices[0].manager.label : "";
              return <button key={tab.id} type="button" id={`runtime-section-tab-${encodeURIComponent(tab.id)}`} role="tab" aria-selected={active}
                title={backend && backend !== tab.label ? backend : undefined}
                aria-controls={`runtime-section-panel-${encodeURIComponent(tab.id)}`} tabIndex={active ? 0 : -1}
                className={`runtimeTab${active ? " active" : ""}`} onClick={() => selectSectionTab(tab)}
                onKeyDown={event => moveTab(event, index, sectionTabs.length, next => selectSectionTab(sectionTabs[next]))}>
                {tab.label}
              </button>;
            })}
          </ScrollableTabStrip>}
        <div className="launcherViewBody runtimeViewBody" role="region" id={`runtime-group-panel-${activeRuntimeGroup?.id || "empty"}`}
          aria-label={activeRuntimeGroup?.label || "Runtime"}>
          <div role={tabStrip ? "tabpanel" : undefined}
            id={activeSectionTab ? `runtime-section-panel-${encodeURIComponent(activeSectionTab.id)}` : undefined}
            aria-labelledby={tabStrip && activeSectionTab ? `runtime-section-tab-${encodeURIComponent(activeSectionTab.id)}` : undefined}>
          {isolatedItem(activeSectionTab?.id || activeRuntimeGroup?.id || "runtimes", { label: activeSectionTab?.label || activeRuntimeGroup?.label || "Runtime", reset: navigationKey }, () =>
          componentGroup ? componentList(`${activeRuntimeGroup?.label || "Runtime"} components`, "Components",
            "Play checks required components. Missing downloads ask for approval, then preparation continues automatically.") :
          <ShaderCollections active={shaderLibrary} collections={activeRuntimeChoices.filter(choice => choice.manager.ui?.library === "shaders")} selectedId={activeRuntimeChoice?.id}
            onSelectCollection={selectSection}>
          {componentLibrary ? <ComponentsView navigationKey={navigationKey} /> : pluginLibrary && activeRuntimeManager ? <PluginLibrary key={activeRuntimeManager.id}
            manager={activeRuntimeManager} sections={activeRuntimeChoices.filter(choice => choice.managerId === activeRuntimeManager.id)}
            state={state} api={settingsApi} ui={activeRuntimeUi} downloads={downloadTasks}
            onInstall={onRuntimeInstall} onUninstall={onRuntimeUninstall} onOpenSource={onOpenSource}
            onRefresh={onRuntimeRefresh} onSetDefault={(managerId, sectionId, version) => onRuntimeSetDefault(managerId, sectionId, version)}
            onSelect={updateRuntimeUiSection} />
          : componentsSection ? componentList(`${activeSectionTab?.label || "Runtime"} components`, componentsSection.componentsTitle || "Components", componentsSection.componentsDescription)
          : familyGroup ? panel(groupChoices, activeSectionTab?.label || activeRuntimeIdentity, { showIdentity: !tabStrip && !shaderLibrary,
            id: `runtime-panel-${encodeURIComponent(activeSectionTab?.id || "")}` })
          : activeRuntimeManager && activeRuntimeSection
            ? panel([activeRuntimeChoice!], activeRuntimeIdentity, { showIdentity: showRuntimeIdentity,
              id: `runtime-panel-${activeRuntimeManager.id}-${activeRuntimeSection.id}`,
              lead: ownComponents ? componentCard(`${activeRuntimeIdentity} components`, ownComponents.componentsTitle || "Components", ownComponents.componentsDescription) : undefined })
            : <div className="empty">No runtime managers available.</div>}
          </ShaderCollections>)}
          </div>
        </div>
          </div>
        </div>
    </main>
  );
}

// Shared by the utility page and the library inspector's Install action.
export function useRuntimeManagement(api: NonNullable<Window["MacLauncher"]>["launcher"] | undefined, state: LauncherState | null, runtimesOpen: boolean, initialManager?: string) {
  const [runtimeManagerId, setRuntimeManagerId] = useState<string | null>(initialManager || null);
  const [runtimeSectionId, setRuntimeSectionId] = useState<string | null>(null);
  const [runtimeUi, setRuntimeUi] = useState<RuntimeUiState>({});
  const runtimeActionLocks = useRef(new Set<string>());
  const navigation = useRef<number | undefined>(undefined);
  if (runtimesOpen && state?.utilityWindow?.managerId && navigation.current !== state.utilityWindow.revision) {
    navigation.current = state.utilityWindow.revision;
    setRuntimeManagerId(state.utilityWindow.managerId);
    setRuntimeSectionId(null);
  }

  useEffect(() => {
    if (!runtimesOpen) return;
    if (!state?.runtimeManagers) return;

    setRuntimeUi(prev => {
      let didChange = false;
      const next = { ...prev };
      for (const manager of groupRuntimeManagers(Object.values(state.runtimeManagers)).flatMap(group => group.managers)) {
        const sections = managedRuntimeSections(manager, resolveRuntimeSections);
        const existing = next[manager.id];
        const current = existing || {
          remoteOpen: {},
          installVersion: {},
          installVariant: {},
          installedSort: {},
          error: null
        };
        let managerChanged = !existing;
        const installVersion = { ...current.installVersion };
        const installVariant = { ...current.installVariant };
        const installedSort = { ...current.installedSort };
        for (const section of sections) {
          const currentVersion = installVersion[section.id];
          const nextVersion = currentVersion || runtimeInstallVersion(section);
          if (installVersion[section.id] !== nextVersion) {
            installVersion[section.id] = nextVersion;
            managerChanged = true;
          }
        const variantOptions = (Array.isArray(section.variants)
          ? section.variants
          : []) as Array<{ id?: string } & Record<string, any>>;
          const hasMultipleVariants = variantOptions.length > 1;
          const currentVariant = installVariant[section.id];
          const fallbackVariant = hasMultipleVariants
            ? section.defaultVariant || variantOptions[0]?.id || ""
            : "";
          const nextVariant =
            hasMultipleVariants &&
            currentVariant &&
            variantOptions.some((opt: { id?: string }) => opt.id === currentVariant)
              ? currentVariant
              : fallbackVariant;
          if (installVariant[section.id] !== nextVariant) {
            installVariant[section.id] = nextVariant;
            managerChanged = true;
          }
          const nextSort = installedSort[section.id] || "default";
          if (installedSort[section.id] !== nextSort) {
            installedSort[section.id] = nextSort;
            managerChanged = true;
          }
        }
        if (managerChanged) {
          next[manager.id] = {
            ...current,
            installVersion,
            installVariant,
            installedSort
          };
          didChange = true;
        }
      }
      return didChange ? next : prev;
    });
  }, [runtimesOpen, state?.runtimeManagers]);

  function updateRuntimeUiSection(
    managerId: string,
    sectionId: string,
    key: "remoteOpen" | "installVersion" | "installVariant" | "installArchitecture" | "installedSort",
    value: any
  ) {
    setRuntimeUi(prev => {
      const current = prev[managerId] || {
        remoteOpen: {},
        installVersion: {},
        installVariant: {},
        installedSort: {},
        error: null
      };
      return {
        ...prev,
        [managerId]: {
          ...current,
          [key]: { ...current[key], [sectionId]: value }
        }
      };
    });
  }

  async function onRuntimeAction(
    managerId: string,
    action: string,
    payload: Record<string, any>
  ) {
    if (!api) return;
    const sectionId = payload.sectionId || "default";
    const sourceId = action === "refreshCatalog" && typeof payload.sourceId === "string" ? payload.sourceId : undefined;
    const sourceRefresh = action === "refreshCatalog" &&
      !runtimeManagementPresentation(resolveRuntimeSection(state?.runtimeManagers[managerId] || null, sectionId)).local;
    const actionKey = runtimeSourceUiKey(sectionId, sourceId);
    const key = JSON.stringify([managerId, actionKey]);
    if (runtimeActionLocks.current.has(key)) return;
    runtimeActionLocks.current.add(key);
    const updateAction = (pending: string | null, message: string | null, error: string | null = null) => {
      setRuntimeUi(prev => {
        const current = prev[managerId] || { remoteOpen: {}, installVersion: {}, installVariant: {}, installedSort: {}, error: null };
        return { ...prev, [managerId]: { ...current,
          ...(sourceRefresh ? { sourceErrors: { ...current.sourceErrors, [actionKey]: error } } : { error }),
          pendingActions: { ...current.pendingActions, [actionKey]: pending },
          messages: { ...current.messages, [actionKey]: message } } };
      });
    };
    updateAction(runtimePendingAction(action, payload), null);
    try {
      const result = await api.runtimeAction(managerId, action, payload);
      const section = resolveRuntimeSection(state?.runtimeManagers[managerId] || null, sectionId);
      const { local, localFiles } = runtimeManagementPresentation(section);
      const message = result === false ? null : action === "refreshCatalog"
        ? localFiles ? "Files updated." : local ? "Applications updated." : `Versions updated at ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
        : action === "import" ? localFiles ? "File imported." : local ? "Application added." : "Runtime imported." : action === "install" ? "Runtime installed."
        : action === "registerCustom" ? "Runtime registered."
        : action === "setup" ? result?.message || "Tool setup complete."
        : action === "installedAction" ? "Updated."
        : action === "uninstall" ? localFiles ? "File removed." : "Runtime removed." : "Default updated.";
      updateAction(null, message);
      return result;
    } catch (e: any) {
      updateAction(null, null, String(e?.message || e));
      return false;
    } finally {
      runtimeActionLocks.current.delete(key);
    }
  }

  async function onRuntimeRefresh(
    managerId: string,
    sectionId: string,
    options: RuntimeRefreshOptions = {}
  ) {
    const payload = runtimeRefreshPayload(sectionId, options);
    return onRuntimeAction(managerId, "refreshCatalog", payload);
  }

  async function onRuntimeImport(managerId: string, sectionId: string, version?: string) {
    return onRuntimeAction(managerId, "import", { sectionId, ...(version ? { version } : {}) });
  }

  async function onRuntimeRegister(managerId: string, sectionId: string, runtimePath?: string) {
    return onRuntimeAction(managerId, "registerCustom", { sectionId, ...(runtimePath ? { runtimePath } : {}) });
  }

  async function onRuntimeSetupAction(managerId: string, sectionId: string, setupActionId: string, toolVersion?: string) {
    return onRuntimeAction(managerId, "setup", { sectionId, setupActionId, toolVersion });
  }

  async function onRuntimeInstalledAction(managerId: string, sectionId: string, version: string, installedActionId: string, architecture?: string) {
    return onRuntimeAction(managerId, "installedAction", { sectionId, version, installedActionId, ...(architecture ? {architecture} : {}) });
  }

  async function onRuntimeInstall(
    managerId: string,
    sectionId: string,
    version: string,
    variant?: string,
    architecture?: string
  ) {
    return onRuntimeAction(managerId, "install", { sectionId, version, variant, ...(architecture ? {architecture} : {}) });
  }

  async function onRuntimeSetDefault(
    managerId: string,
    sectionId: string,
    version: string | null,
    variant?: string,
    selectionId?:string,
    architecture?: string
  ) {
    return onRuntimeAction(managerId, "setDefault", { sectionId, version, variant,...(selectionId?{selectionId}:{}), ...(architecture ? {architecture} : {}) });
  }

  async function onRuntimeUninstall(
    managerId: string,
    sectionId: string,
    install: Record<string, any>
  ) {
    if (!api) return;
    const section = resolveRuntimeSection(state?.runtimeManagers[managerId] || null, sectionId);
    const removal = runtimeRemovalPresentation(install, section);
    const ok = await confirmAction({ message: removal.confirm, confirmLabel: removal.label, destructive: true });
    if (!ok) return;
    return onRuntimeAction(managerId, "uninstall", {
      sectionId,
      version: install.version,
      architecture: install.architecture,
      variant: install.variant,
      platformKey: install.platformKey,
      installDir: install.installDir
    });
  }

  return {runtimeManagerId, setRuntimeManagerId, runtimeSectionId, setRuntimeSectionId, runtimeUi,
    updateRuntimeUiSection, onRuntimeRefresh, onRuntimeInstall, onRuntimeImport, onRuntimeRegister,
    onRuntimeSetupAction, onRuntimeInstalledAction, onRuntimeSetDefault, onRuntimeUninstall};
}

// The native utility entry loads this component only when Runtimes is needed.
export function UtilityRuntimesView({state, api, navigationKey, onOpenSource}: {
  state: LauncherState;
  api: NonNullable<Window["MacLauncher"]>["launcher"] | undefined;
  navigationKey?: number;
  onOpenSource?: (url: string) => void;
}) {
  const management = useRuntimeManagement(api, state, true, state.utilityWindow?.managerId);
  const runtimeManagers = useMemo(() => Object.values(state.runtimeManagers || {}), [state.runtimeManagers]);
  const downloadTasks = useMemo(() => (state.downloads || []).filter(task => task.status === "downloading"), [state.downloads]);
  return <RuntimesView {...management} state={state} settingsApi={api} getPathForFile={api?.getPathForFile}
    runtimeManagers={runtimeManagers} navigationKey={navigationKey} downloadTasks={downloadTasks}
    onCancelDownload={id => api?.cancelDownload(id)} onOpenSource={onOpenSource} />;
}
