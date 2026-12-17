import type { TranslatorEnvironmentDeclaration, TranslatorEnvironmentStore, TranslatorEnvironmentValues }
  from "../../../modules/shared/runtime/translator-environment.mjs";

export type ModuleId = string;
export type RuntimeId = string;
export type { TranslatorEnvironmentDeclaration, TranslatorEnvironmentStore, TranslatorEnvironmentValues };

export type ModuleUiCondition = {
  key: string;
  equals?: unknown;
  notEquals?: unknown;
  truthy?: boolean;
  falsy?: boolean;
  endsWith?: string;
};

export type ActionIconId = "refresh" | "x" | "folder" | "download" | "trash";

export type ModuleUiField = {
  key: string;
  label: string;
  helpKey?: string;
  format?: "boolean" | "date" | "path" | "string";
  empty?: string;
  /** A map in the entry from raw values to the labels shown for them. */
  labelsKey?: string;
  hiddenWhen?: ModuleUiCondition[];
};

export type ModuleUiAction = {
  id: string;
  label: string;
  kind?: "primary" | "secondary" | "danger";
  /** Shows the action as an icon-only button whose tooltip and accessible name are its label. */
  icon?: ActionIconId;
  confirm?: string;
  autoRun?: boolean;
  cancellable?: boolean;
  inspector?: boolean;
  resultFields?: ModuleUiField[];
  disabledWhen?: ModuleUiCondition[];
  hiddenWhen?: ModuleUiCondition[];
};

export type ModuleUiGroup = {
  id: string;
  label: string;
  labelKey?: string;
  actions: string[];
  note?: string;
  infoFields?: ModuleUiField[];
  hideEmptyValue?: boolean;
  collapsed?: boolean;
  /** Holds actions no declared group lists. */
  generated?: boolean;
  hiddenWhen?: ModuleUiCondition[];
};

export type ModuleUiCheatsPatch = {
  id: string;
  label: string;
  statusKey: string;
  addAction: string;
  removeAction: string;
};

export type ModuleAccountProvider = { label: string; stateAction: string; signInAction: string; signInLabel?: string; signInPayload?: Record<string, unknown>; removeAction: string; runtimeIds?: RuntimeId[] };

export type ModuleEntrySelector = {
  id: string;
  label: string;
  optionsAction: string;
  setAction: string;
  description?: string;
  hiddenWhen?: ModuleUiCondition[];
};

export type ModuleUi = {
  accounts?: ModuleAccountProvider;
  accountProviders?: ModuleAccountProvider[];
  detection?: { showVersion?: boolean };
  infoFields?: ModuleUiField[];
  entrySelectors?: ModuleEntrySelector[];
  actions?: ModuleUiAction[];
  actionGroups?: ModuleUiGroup[];
  cheatsStatusAction?: string;
  cheatsPatches?: ModuleUiCheatsPatch[];
  cheatsMode?: "default" | "patches";
};

export type RuntimeSettingOption = {
  value: string;
  label: string;
  runtimeSettingsPatch?: Record<string, unknown>;
  groupId?: string;
  affectedRoles?: string[];
  [key: string]: unknown;
};

export type RuntimeSettingField = {
  hidden?: boolean; inheritanceInOptions?: boolean;
  key: string;
  type: "boolean" | "number" | "string" | "select" | "list" | "display";
  label: string;
  description?: string;
  /** Text an empty string field shows, naming what an empty value means. */
  placeholder?: string;
  section?: string;
  advanced?: boolean;
  inheritFrom?: string;
  min?: number;
  max?: number;
  step?: number;
  default?: unknown;
  options?: RuntimeSettingOption[];
  optionsAction?: string;
  optionsKey?: string;
  pickerAction?: string;
  pickerResultKey?: string;
  pickerLabel?: string;
  fileStatusAction?: string;
  rows?: Array<{ label: string; value: string }>;
  gameOnly?: boolean;
  visibleWhen?: ModuleUiCondition[];
  hiddenWhen?: ModuleUiCondition[];
  gameHiddenWhen?: ModuleUiCondition[];
  /** Shown after the module's per-game settings provider instead of before it. */
  afterProvider?: boolean;
  disabledWhen?: ModuleUiCondition[];
  requiresInstall?: { managerId: string; sectionId: string };
  checkedValue?: boolean;
  legacyValues?: Array<{ value: string | number | boolean; replacement: string }>;
  listSeparator?: "newline";
};

export type RuntimeSettingsSchema = {
  inheritanceAction?: string;
  visibilityAction?: string;
  /** Game-scope action whose result names the translator environments that apply (translatorEnvironments). */
  environmentAction?: string;
  defaults?: Record<string, unknown>;
  fields: RuntimeSettingField[];
  provider?: { readAction: string; writeAction: string; gameOnly?: boolean };
};

export type RuntimeEntry = {
  label?: string;
  /** Runtimes of one host group, such as the Wine sources, share one runtime menu entry named after it. */
  hostGroup?: string;
  statusAction?: string;
  // The status lists translator rows, so the inspector holds their place until it arrives.
  statusTranslators?: boolean;
  description?: string;
  requirements?: string;
  preparation?: string;
  dataNotice?: string;
  networkAccess?: boolean;
  graphicsHost?: "window" | "remote" | "explicit" | "catalyst";
  graphicsArchitecture?: "arm64" | "x86_64";
  settings?: RuntimeSettingsSchema | null;
};

export type ModuleManifest = {
  id: ModuleId;
  detection?: {
    inputKinds?: string[];
    binaryFormats?: string[];
    extensions?: Array<{ extension: string; exclusive?: boolean }>;
  };
  icon?: { path: string; kind?: "logo" | "symbol" };
  family: string;
  label: string;
  shortLabel: string;
  gameType: string;
  runtime: {
    default: RuntimeId;
    supported: RuntimeId[];
    providers?: RuntimeId[];
    entries?: Record<string, RuntimeEntry>;
    labels?: Record<string, string>;
    hosted?: {
      id: RuntimeId;
      fallback?: RuntimeId;
      userAgent?: {
        suffix?: string;
        hint?: string;
      };
    };
    manager?: Record<string, string>;
    managerSectionBy?: Record<string, string>;
    managerSectionAuto?: Record<string, { defaultKey: string; minimum?: boolean; minimumKey?: string }>;
    managerVersionSectionBy?: Record<string, "major">;
    inspectorSections?: Record<string, "all" | { exclude?: string[] }>;
    managerSectionOverrideKey?: Record<string, string>;
    managerSectionMap?: Record<string, Record<string, string>>;
    preLaunch?: Record<
      string,
      {
        statusAction?: string;
        readyWhen?: ModuleUiCondition | ModuleUiCondition[];
        fixAction?: string;
        declineAction?: string;
        prompt?: string;
      }
    >;
  };
  supports: {
    launch?: boolean;
    cheats: boolean;
    cheatsPatcher: boolean;
    saveEditing: boolean;
    structuredSaveEditing?: boolean;
    saveLocation: boolean;
    saveLocationOverride?: boolean;
  };
  settingsDefaults: Record<string, unknown>;
  ui?: ModuleUi | null;
  acknowledgments?: Array<{ label: string; url: string }>;
};

export type ModuleSupports = {
  launch?: boolean;
  /** The Mac this game type needs when this one cannot play it, such as "Requires a Mac with Apple Silicon." */
  launchRequirement?: string | null;
  cheats: boolean;
  cheatsPatcher: boolean;
  saveEditing: boolean;
  structuredSaveEditing?: boolean;
  saveLocation: boolean;
  saveLocationOverride?: boolean;
};

export type LauncherSettings = {
  appearance?: "system" | "light" | "dark";
  startSteamClient?: "ask" | "automatic" | "never";
  showIcons: boolean;
  showNonDefaultTags: boolean;
  networkAccess?: boolean;
  checkForUpdatesAtLaunch?: boolean;
  /** Graphics shortcut assignments by action, in canonical accelerator form. */
  graphicsShortcuts?: Record<string, string>;
  graphicsScreenshotFolder?: string;
  /** Global environment values by translator id. */
  translatorEnvironment?: TranslatorEnvironmentStore;
  library?: {
    version: number;
    order: string[];
    sort: import("../../../core/library-view.mjs").LibrarySort;
    favorites: string[];
  };
};

export type LibraryBulkResult = { removedPaths: string[]; failures: Array<{ gamePath: string; error: string }> };

export type CheatsConfig = Record<string, any>;

export type GameReShadeSettings = { enabled: boolean; preset: string; effectPath?: string | null; effects?: string[] | null; parameters?: Record<string, number[]> | null };
export type ShaderFormat = "fx" | "slangp" | "slang" | "libplacebo" | "isf" | "magpie" | "native";
export type ShaderTraits = { inputPolicy?: "source" | "srgb-sdr" | "linear-source"; modelOperation?: string; sceneInputs?: string[]; sceneBindings?: Record<string,string>; sceneHistory?: "real"; preservesCoordinates?: boolean; category?: "upscaling" | "downscaling" | "scaling" | "restoration" | "chroma" | "crt" | "color" | "effects"; neural?: boolean; geometryKnown?: boolean; outputScale?: { x: number; y: number }; conditionalGeometry?: boolean; displayDependentGeometry?: boolean; requestedOutputExtent?: boolean;
  outputExtentEditable?: boolean;inputPlanes?: string[];stages?: string[];preservesSize?:boolean;outputScaleRange?:{min:{x:number;y:number};max:{x:number;y:number}};resizeContext?:"upscale";recommendedPlacement?:"after-upscale"|"during-upscale";
  unresolvedGeometry?: boolean; requiresVideoPlanes?: boolean; rgbCompatible?: boolean };
export type ReShadeFilter = { id: string; name: string; path: string; format?: ShaderFormat | null; traits?: ShaderTraits; available: boolean; reason?: string;
  outputContract?: EffectCatalogRow['outputContract'];modelOperation?:string;sourceRevision?:string;
  presetId?:string;implementationId?:string;defaultName?:string;origin?:"included"|"collection"|"imported";collectionLabel?:string;canRemove?:boolean;canRelocate?:boolean;filterId?:string };
export type ShaderParameter = { name: string; label: string; type: "float" | "int" | "bool"; default: number[]; min?: number; max?: number; step?: number; description?: string;
  mode?: string; constant?: boolean; options?: Array<{ value: number; label: string }> };
/** A shader's parameter metadata and the scene inputs its compiled program reads. */
/** `effectFile` is the described effect's file name, which selects the options text format. */
export type ShaderParameterSchema = { parameters: ShaderParameter[]; requirements?: { depth?: boolean; motion?: boolean }; effectFile?: string };
export type GameGraphicsSettings = { spatialShader?: GameReShadeSettings | null; spatialMethod: "off" | "bilinear" | "metalfx" | "fsr1" | "mako" | "ls1" | "nearest" | "bicubic" | `libplacebo:${string}`;
  neuralMethod: "off" | "mlx-dlss"; neuralModelPath: string | null; neuralInputScale: number | null; neuralInputHeight: number | null; neuralIntensity: number; neuralTemporal: boolean;
  temporalMethod: "off" | "metalfx" | "metalfx-denoised" | "fsr2" | "fsr3" | "fsr4" | "xess" | "asr" | "sgsr2"; temporalSharpness: number;
  asrQuality?: "quality" | "balanced" | "performance" | "ultra-performance";
  fsr4Profile?: "exact-fast" | "lite" | "lite2" | "int8-lite" | "lossy2-412" | "int8-lite-lossy" | "exact-fast-rg" | "int8-lite-rg";
  xessBackend?: "auto" | "d3d12" | "vulkan";
  effectPlacement: "before" | "after";
  spatialMultiplier: number | null; spatialSharpness: number; ls1Mode: "quality" | "performance"; frameGeneration: "off" | "lsfg" | "metalfx" | "fsr3" | "xess"; frameMultiplier: number;
  framePacing: "fixed" | "adaptive"; targetFps: number; smoothCadence: boolean;
  lsfgMode: "quality" | "performance"; lsfgFp16: boolean; lsfgFlowScale: number; keepStaticContent?: boolean; modelVersion: string | null };
export type GraphicsInputs = { cameraProjection: boolean; generationCamera?: boolean; source: string; methods: string[]; requiresDownload?: boolean;
  nativeVideo?: boolean; shaderBindingsNextLaunch?: boolean;
  nativeSpatialMethods?: string[]; nativeSpatialMethodLabels?: Record<string, string>;
  sourceResolution?: false | { heights: boolean; multipliers: number[]; percentages?:boolean;processing?:boolean;control?: string; live?: boolean; methods?: string[]; methodLabels?: Record<string, string>; filterExclusiveWithTemporal?: boolean }; spatialBindingsNextLaunch?: boolean;
  depth?: boolean; motionVectors?: boolean; viewMatrix?: boolean; projectionMatrix?: boolean; sceneAovAPI?:1;sceneAovs?:string[];noisyColor?:boolean;architecture?: "arm64" | "x86_64";
  temporalSource?: string; temporalOutput?: string; commandBuffer?: string };
// One FSR 4 profile as the provider reports it. A profile with a delivery
// downloads its model data after consent, or imports it in Runtimes.
export type TemporalProfileOption = {id:string;label:string;model:string;available:boolean;reason:string|null;delivery?:{managerId:string;version:string;label:string;sourceUrl:string;downloadBytes:number;requiresDownload:boolean;canImport:boolean}};
export type GraphicsCapabilities = { hardware?:GraphicsHardware; spatial: boolean; temporal?: boolean; temporalMethods?: string[]; temporalProfiles?: Record<string,string[]>; temporalProfileOptions?: Record<string,TemporalProfileOption[]>; generationRuntimes?: Record<string,{installed:boolean}>; cameraTemporalMethods?: string[]; effectPlacement?: boolean; frameGeneration: boolean; adaptive?: boolean; motionClarity?: boolean; depthInput?: boolean; comparison?: boolean; adaptiveQuality?: boolean; staticContent?: boolean; performanceHud?: boolean; frameRateCap?: boolean; presentationOptions?: boolean; outputColor?: boolean; lsfgHDR?: boolean; shaderInputPolicy?: boolean; liveSwitching?: boolean; virtualWindow?: boolean | {activationAPI: 1; autoAPI?: 1; percentageAPI?: 1; channelAPI?: 1}; spatialMethods: string[]; spatialMethodLabels?: Record<string, string>; frameGenerationMethods: string[]; resolutionMultipliers?: number[]; resolutionScope?: "metal" };
export type NeuralEffectSettings = {modelPath: string | null; temporal: boolean; intensity: number; denoiseStrength?: number};
/** A sizing helper names the row that owns it. Only resize rows carry it; the edit operations keep it consistent. */
export type EffectOwnership = {id: string; role: "input" | "fit"};
export type VideoEffectNode =
  | { id: string; kind: "shader"; enabled: boolean; shader: GameReShadeSettings; extent?: EffectExtent; settings?: {modelPath: string | null}; ownedBy?: undefined }
  | { id: string; kind: "spatial" | "downsample" | "upscale" | "temporal" | "frame-generation"; enabled: boolean; method: string; settings?: Partial<GameGraphicsSettings> & Partial<NeuralEffectSettings>; outputSize?: { width?: number; height?: number }; presentationScale?: number; extent?: EffectExtent; ownedBy?: EffectOwnership }
  | { id: string; kind: "neural"; enabled: boolean; method: string; settings: NeuralEffectSettings; ownedBy?: undefined };
export type EffectExtent = {relativeTo: "input" | "presentation"; factor: number} | {relativeTo: "presentation"; automatic: true} | {width: number; height?: number} | {height: number; width?: number};
export type AdaptiveQualitySettings = {enabled: boolean;nodeId: string;budgetMs: number;minScale: number;maxScale: number};
export type GraphicsOutputSettings = {toneMapping?: "auto" | "preserve" | "reinhard" | "pbr-neutral";adaptiveQuality?: AdaptiveQualitySettings;comparison?: {mode: "off" | "before" | "wipe" | "difference";position?:number;gain?:number};motionClarity?: "off" | "bfi" | "beam"; subframes?: number; duty?: number; brightness?: number;
  framePacing?: "fixed" | "adaptive"; targetFps?: number; smoothCadence?: boolean;
  hud?: "off" | "compact" | "detailed"; frameRateCap?: number; displaySync?: boolean; drawableCount?: 2 | 3};
/** ReShade depth-input definitions of a game; a saved plan keeps only non-default values. */
export type GraphicsDepthInput = {reversed: boolean; logarithmic: boolean; farPlane: number; multiplier: number};
export type GameEffectsPlan = { schema: 1 | 2; mode: "advanced"; enabled?: boolean; video: VideoEffectNode[]; output?: GraphicsOutputSettings; depthInput?: Partial<GraphicsDepthInput>; renderResolution?: {height: number; maximum?: true; method?: string; managedBy?: string} | {multiplier: number; method?: string; managedBy?: string} | null };
type VideoEffectTemplate<Node = VideoEffectNode> = Node extends VideoEffectNode ? Omit<Node, "id"> : never;
export type EffectCatalogRow = { id: string; kind: VideoEffectNode["kind"]; label: string; group: string; category?: string; collection?: string; recommendationRank?: number; family?: string; purpose?: string;
  sourceRevision?: string;
  recommendedPlacement?:"after-upscale"|"during-upscale";
  profiles?: string[];
  profileOptions?: TemporalProfileOption[];
  // Fixed output sizes a frame-generation model was prepared for, its
  // download size and whether its models are prepared in the profile.
  sizes?: Array<{id: string; width: number; height: number}>; downloadBytes?: number; runtimeInstalled?: boolean;
  intrinsicScale?: number;
  intrinsicScales?: number[];
  nodeId?: string; selectionKey?: string;
  backends?: string[]; runtimeManagerId?: string; modelOperation?: string; availableWithoutRuntime?: boolean;
  modelSource?: {setupActionId:string;label:string;bytes:number};
  traits?: ShaderTraits;
  colorPolicy?: {provider: string; conversion?: string; hdrToneMap?: string; sceneToneMap?: string; restoresSourceEncoding?: boolean; restoresHighlights?: boolean};
  inputContract?: {domain: "image" | "scene" | "image-pair"; color: "rgb"; requires: string[]; acceptsSynthetic: boolean; history?: string; derives?: string[];requiresResizeContext?:"upscale"};
  outputContract?: {domain: "image" | "timeline"; sizing: "preserve" | "intrinsic" | "stage" | "scene-output" | "shader";preservesSize?:boolean;compositeTarget?:boolean;geometryRules?:Array<{stages:string[];width:string;height:string;when?:string}>; scale?: number | {x: number; y: number};scaleRange?:{min:{x:number;y:number};max:{x:number;y:number}}; direction?: "downsample" | "upscale"; resizeDirections?:Array<"downsample"|"upscale">;resizeContext?:"upscale"; extentEditable?: boolean; phases?: "midpoint" | "explicit"; maximumMultiplier?: number; multipliers?: number[]};
  template: VideoEffectTemplate;
  available: boolean; availableWithoutModel?: boolean; availableWithoutInputs?: boolean; reason?: string; requirements?: string[]; pendingInputs?: string[]; inputsAbsent?: boolean; inputReason?: string;
  /** The frame source can never supply this method's inputs; `replacement` names a working method of its kind. */
  sourceUnsupported?: boolean; replacement?: string };
export type MetalFXHardwareOperation = {supported:boolean;metal4Supported:boolean;minimumMacOS:string;minScale?:number;maxScale?:number;reason?:string;metal4Reason?:string};
export type GraphicsHardware = {state:"unknown"|"ready";reason?:string;macOSVersion?:string;
  device?:{name:string|null;registryID:string|null};
  metalfx?:Record<"spatial"|"temporal"|"denoised"|"interpolation",MetalFXHardwareOperation>;
  devices?:Array<{name:string;registryID:string;isDefault:boolean;metalfx:Record<"spatial"|"temporal"|"denoised"|"interpolation",MetalFXHardwareOperation>}>};
export type GameEffectsInfo = { mode: "simple" | "advanced"; live?: boolean; plan: GameEffectsPlan; catalog: EffectCatalogRow[]; nodeCatalog?: Record<string,EffectCatalogRow>;
  graphicsHardware?:GraphicsHardware;
  graphicsInputs?: GraphicsInputs | null;
  activeLaunch?: GraphicsActiveLaunch | null;
  graphicsStatus?: GraphicsOwnerStatus;
  graphicsPlanError?: GraphicsPlanError;
  notices?: GraphicsNotice[];
  sourceResolution?: { heights: boolean; multipliers: number[]; percentages?:boolean;processing?:boolean;live?: boolean; methods?: string[]; methodLabels?: Record<string, string>; filterExclusiveWithTemporal?: boolean }; shaderBindingsNextLaunch?: boolean;
  selectedShaderTraits?: ShaderTraits };
export type GraphicsActiveLaunch = {launchId: string; pid: number; runtimeId?: string; graphicsHost?: RuntimeEntry["graphicsHost"];
  graphicsArchitecture?: RuntimeEntry["graphicsArchitecture"]; graphicsInputs?: GraphicsInputs | null};
export type GraphicsEditResult = {plan: GameEffectsPlan; desiredRevision: string | number; clientRevision?: number;
  activeLaunch?: GraphicsActiveLaunch | null; notices?: GraphicsNotice[]};
export type GraphicsStatusPhase = "saved" | "preparing" | "acquiring" | "published" | "applied" | "partial" | "deferred" | "rejected" | "unconfirmed" | "invalid";
/** The main process's status record of one game's desired graphics plan. */
export type GraphicsOwnerStatus = {gamePath: string; desiredSeq: number; desiredRevision?: string; planSource?: "effects" | "invalid";
  running: boolean; live: boolean; launchId?: string; pid?: number; phase: GraphicsStatusPhase; reason?: string;
  published?: {desiredSeq: number; documentRevision: string; controlsDigest?: string; at: number};
  acknowledged?: {documentRevision: string; controlsDigest?: string; state: "processing" | "bypass"; at: number};
  retained?: {documentRevision: string};
  rows: Record<string, {state: "active" | "off" | "pending" | "retained" | "failed" | "bypassed" | "acquiring"; reason?: string}>;
  acquisition?: {id: string; operation: string; label: string; bytes: number; received: number; state: "consent" | "downloading" | "installing"}};
export type GraphicsStatusEvent = {gamePath: string; status: GraphicsOwnerStatus; plan?: GameEffectsPlan; activeLaunch?: GraphicsActiveLaunch | null};
export type GraphicsPlanError = {code?: string; message: string};
/** A saved setting that could not be kept, optionally naming its row. */
/** A ready-to-show sentence about saved graphics settings. `rowId` names a row of the plan that needs attention; `dropped` marks a part the read or save left out. */
export type GraphicsNotice = {message: string; rowId?: string; dropped?: true};
export type GraphicsProcessingPhase = "unknown" | "preparing" | "prepared" | "encoded" | "completed" | "presented" | "bypassed" | "failed" | "stopped" | "hidden";
export type GraphicsStageStatus = {id: string; requestedMethod: string; activeMethod: string; reason: string; phase: GraphicsProcessingPhase;
  resolutionScope?:{kind:"shader-group";members:string[]};
  input: {width: number; height: number}; output: {width: number; height: number}; frameId: number; encoded: number; completed: number; presented: number; observedAt: number;
  gpu?: {milliseconds: number; scope: "row" | "section"; section: number; observedAt: number}};
/** One row merged over the matching current contexts (runtime-status.js rowStatus): running when any of them runs it, with the stage that represents it. */
export type GraphicsRowStatus = {running: boolean; reason: string; pending?: true; completed: number; encoded: number; phase: GraphicsProcessingPhase;
  requestedMethod: string; activeMethod: string; input: {width: number; height: number}; output: {width: number; height: number}; observedAt: number;
  resolutionScope?: {kind: "shader-group"; members: string[]}};
export type GraphicsContextStatus = {pid: number; id: string; phase: GraphicsProcessingPhase; frameId: number; encoded: number; completed: number;
  presentedReal: number; presentedGenerated: number; sourceTime: number; presentedTime: number; input: {width: number; height: number}; output: {width: number; height: number};
  requestedBytes: number; admittedBytes: number; planRevision: string; controlsDigest: string; reason: string; observedAt: number; matchesPrepared: boolean; identityState: "matching" | "previous" | "unverified"; historical: boolean;
  processStart: {seconds: number; microseconds: number}; stages: GraphicsStageStatus[];
  acceptedRevision?: string; acceptedControlsDigest?: string; acceptedAt?: number;
  adaptiveQuality?: {nodeId:string;state:"pending"|"active"|"off";scale:number;meanMilliseconds:number;
    scope:"unknown"|"source-and-processing"|"image-processing"|"final-processing"|"offline-frame"|"external-processing";reason:string;observedAt:number};
  frameSource?: {source: "metal-drawable" | "opengl-framebuffer" | "layer-surface" | "software-bitmap" | "window-stream" | "explicit-texture" | "decoded-video" | "external-window" | "renderer-scene" | "unknown"; inputs: string[]; observedAt: number};
  admission?: {reason: string; observedAt: number; counts: Record<string, number>; queue: string; generation: number; format: number; width: number; height: number}};
export type GameGraphicsStatus = {state: "off" | "stopped" | "unbound" | "unavailable" | "preparing" | "prepared" | "observed" | "historical" | "unverified" | "failed"; reason?: string; launchId?: string; launchPid?: number;
  prepared?: {mode: "simple" | "advanced"; planRevision: string; controlsDigest: string;shaderGroups?:Array<{members:string[]}>} | null;
  preparation?: {requested?: Array<{id: string; kind: string; method: string}>; applied?: Array<{id: string; kind: string; method: string}>;
    skipped?: Array<{id: string; reason: string}>; pending?: Array<{id: string; kind: string; method: string; reason: string; retained: boolean}>;
    output?: {requested?: GraphicsOutputSettings | null;applied?: GraphicsOutputSettings | null;pending?: Array<{id: string;reason: string}>}} | null;
  contexts: GraphicsContextStatus[]; rows?: Record<string, GraphicsRowStatus>};
export type EffectsChainTemplate = { id: string; name: string; plan: GameEffectsPlan; available: boolean; reason?: string };
export type EffectsPreset = { id: string; name: string; updatedAt: number; plan: GameEffectsPlan; notices?: GraphicsNotice[];
  measuredCost?: {milliseconds: number; width: number; height: number; measuredAt: number} };
export type EffectsPresetInput = { id?: string; name: string; updatedAt?: number; plan: GameEffectsPlan };
export type ReShadeState = { available: boolean; neuralAvailable?: boolean; reason?: string; shaderParameters?: boolean; shaderLiveSwitching?: boolean; presets: Array<{ id: string; label: string; available?: boolean; reason?: string; installed?: boolean; group?: string; depthHosts?: string[];
  format?: ShaderFormat; nativeVideo?: boolean; nativeVideoAvailable?: boolean; traits?: ShaderTraits }>; version?: string;
  filters?: ReShadeFilter[]; filtersError?: string; notices?: GraphicsNotice[];
  shaderLibrary?:ReShadeFilter[];shaderLibraryError?:string;
  graphics?: GraphicsCapabilities & { hosts?: Partial<Record<"window" | "remote" | "explicit" | "catalyst", GraphicsCapabilities>> };
  models?: Array<{ version: string; label: string; capabilities: string[] }>; defaultModelVersion?: string | null;
  defaultNeuralModelVersion?: string | null;
  defaultNeuralModelVersions?:Record<string,string>;
  neuralModels?: Array<{ version: string; versionLabel?: string; modelPath: string; method?: string; operation?: string; intrinsicScale?:number; compatibleMethods?: string[]; pairedDenoiser?: boolean;curatedDefault?:boolean }> };
/** A graphics catalog revision; `reshade` is omitted when the view already holds it. */
export type GraphicsCatalogEvent = { revision: number | null; reshade?: ReShadeState };

export type CheatsField = {
  key: string;
  type: "boolean" | "number";
  label: string;
  category: string;
  common?: boolean;
  min?: number;
  max?: number;
  step?: number;
};

export type CheatsSchema = {
  defaults: CheatsConfig;
  fields: CheatsField[];
};

/** The most recent failed inspector action, shown beside the control that ran it. */
export type ModuleActionError = { actionId: string; message: string };

export type RecentGame = {
  gameId: string;
  schemaVersion: number;
  order: number | null;
  createdAt: number | null;
  updatedAt: number | null;
  gamePath: string;
  importPath: string | null;
  contentRootDir: string | null;
  name: string;
  notes?: string;
  networkAccess?: boolean | null;
  startSteamClient?: "ask" | "automatic" | "never";
  steamClientEligible?: boolean;
  reshade?: GameReShadeSettings;
  graphics?: GameGraphicsSettings;
  graphicsWarnings?: string[];
  /** False when the selected runtime's loader measurably refuses the graphics layer. */
  graphicsLayer?: false;
  /** Non-blocking notices from the latest Play, such as a Steam start that timed out. */
  launchNotices?: string[];
  effects?: GameEffectsPlan | null;
  /** The saved plan cannot be read; `effects` is null until Clear effects. */
  graphicsPlanError?: GraphicsPlanError;
  effectsNotices?: GraphicsNotice[];
  moduleId: ModuleId;
  moduleFamily: string;
  moduleLabel: string;
  moduleShortLabel: string;
  moduleRuntimeSupport: RuntimeId[];
  moduleSupports: ModuleSupports;
  /** A session entry, such as window graphics, that exists only while it runs. */
  ephemeral?: boolean;
  /** The windows, apps or displays a running session serves; each can be removed. */
  sessionTargets?: Array<{ id: string; label: string; detail?: string }>;
  gameType: string | null;
  indexDir: string | null;
  indexHtml: string | null;
  defaultSaveDir: string | null;
  managedSaveDir?: boolean;
  saveLocations?: Array<{ directory: string; role?: string; label?: string; source?: string; confidence?: string }>;
  saveDirOverride: string | null;
  nativeAppPath: string | null;
  lastBuiltAt: number | null;
  runtimeId: RuntimeId;
  runtimeData: Record<string, any>;
  runtimeSettings: Record<string, any>;
  launchArguments?: string;
  /** The game's own environment values by translator id. */
  translatorEnvironment?: TranslatorEnvironmentStore;
  moduleData: Record<string, any>;
  cheats: CheatsConfig | null;
  iconPath: string | null;
  iconSource: string | null;
  iconUrl: string | null;
  /** Present while the main process is still decoding the game's icon file. */
  iconPending?: boolean;
  lastPlayedAt: number | null;
  /** Present while the game's original files cannot be reached, such as on a disconnected drive. */
  availability?: GameFilesAvailability;
};

export type GameFilesAvailability = {
  available: false;
  reason: "missing" | "unresponsive" | "unreadable";
  /** A sentence that names the cause, such as files not found at their saved location. */
  message: string;
};

export type RuntimeRefreshOptions = { sourceId?: string; latestOnly?: boolean };

export type RuntimeManagerState = {
  id: string;
  label: string;
  ui?: { groupId?: string; tabLabel?: string; order?: number; sectionLabel?: string; memberOrder?: number;
    registration?: { id: string; label: string; url: string; sourceLabel: string; registrationLabel: string; description: string };
    /** Sidebar category id from the shared runtime category list. */
    category?: string;
    hidden?: boolean;
    componentGroup?: boolean;
    /** Runtimes shown together in one tab: a component list, or one runtime with each manager as a source. */
    sectionGroupId?: string; sectionGroupLabel?: string;
    /** A grouped manager's name as a source of its tab, such as MacLauncher Builds or Upstream. */
    familySourceLabel?: string;
    /** Graphics component row that selects this grouped provider. */
    componentId?: string;
    /** One introductory sentence shown above a library. */
    description?: string;
    management?: "managed" | "built-in"; sectionManagement?: Record<string, "managed" | "built-in">; library?: "shaders" | "plugins" | "components";
    /** Translator groups name the CPU build (x64, arm64 or universal) of every version. */
    cpuBuildLabels?: boolean; position?: "last";
    /** Runtimes of one host group (Wine) are listed under one heading per CPU their versions run on. */
    hostGroup?: string;
    settingsContext?: { moduleId: string; runtimeId: string }; configurationFieldKeys?: string[];
    pluginActions?: { install: string; setEnabled: string; update?: string } };
  sections?: Array<Record<string, any>>;
  [key: string]: any;
};

/** One downloaded item in Runtimes → Tools → Downloaded files (core/component-service.js). */
export type ComponentItem = {
  id: string; version: string; identity: string; architecture: string | null; windows?: boolean; path: string | null;
  bytes: number; sizeComplete: boolean; source: { url?: string | null; label?: string | null; manual?: boolean } | null;
  users: string[]; status: string | null; removable: boolean; removeReason: string | null;
};
export type ComponentEntry = {
  id: string; label: string; description: string | null; owner: string; cache: boolean; error: string | null;
  /** The component's versions come from a catalog that Refresh reads. */
  refreshable?: boolean;
  items: ComponentItem[];
};
export type ComponentList = { components: ComponentEntry[]; gameRunning: boolean };

export type DownloadTask = {
  id: string;
  label: string;
  detail: string | null;
  kind: string;
  managerId: string | null;
  sectionId: string | null;
  version: string | null;
  variant: string | null;
  downloaded: number;
  total: number | null;
  status: string;
  startedAt: number | null;
  error: string | null;
};

export type RuntimeStatusEntry = {
  runtimeId: RuntimeId;
  status: any;
};

/** The version Play uses for a game's runtime without a version choice. */
export type RuntimeAutomaticEntry = {
  runtimeId: RuntimeId;
  /** `version` is the one Play uses without a version choice; `choice` the one
   * it uses for the game's saved choice `requested`, null when none is known. */
  value: { managerId: string; version: string | null; choice?: { requested: string; version: string | null } } | null;
};

export type RuntimeNoticeLine = {
  text: string;
  mono?: boolean;
};

export type RuntimeNotice = {
  title: string;
  lines: RuntimeNoticeLine[];
};

export type GamePreparation = {
  phase: string;
  label: string;
  managerId?: string;
  version?: string;
  percent?: number;
  downloaded?: number;
  completed?: number;
  unit?: string;
  stage?: string;
  step?: string;
  total?: number | null;
  estimated?: boolean;
  eta?: number;
  elapsed?: number;
  message?: string;
  note?: string;
  /** A line about this Play that stays under later statuses, such as the runtime used instead of an unavailable one. */
  notice?: string;
  stageIndex?: number;
  stageTotal?: number;
  stageComplete?: boolean;
};

export type GameFailure = { gamePath: string; message: string };
export type ImportProgress = { inputPath: string; phase: string; completed?: number; total?: number; cached?: boolean; name?: string; moduleId?: string };

export type UtilityWindowRequest = { view: "settings" | "runtimes" | "credits" | "external" | "appAction"; managerId?: string; sectionId?: string; shaderCategory?: string; moduleId?: string; actionId?: string; activate?: boolean };
export type UtilityWindowContext = Omit<UtilityWindowRequest,"activate"> & { revision?: number; prepared?: boolean };

export type LauncherState = {
  utilityWindow?: UtilityWindowContext;
  recents: RecentGame[];
  modules: ModuleManifest[];
  moduleSettings: Record<string, Record<string, any>>;
  moduleStates: Record<string, Record<string, any>>;
  runtimeManagers: Record<string, RuntimeManagerState>;
  runtimeInventoryRevision?: number;
  runtimeDefaults: Record<string, Record<string, any>>;
  launcherSettings: LauncherSettings;
  /** Every translator environment that modules declare. */
  translatorEnvironments?: TranslatorEnvironmentDeclaration[];
  running: Record<string, number>;
  preparing?: Record<string, GamePreparation>;
  importing?: ImportProgress[];
  downloads: DownloadTask[];
  appUpdate?: AppUpdateState;
  debug: boolean;
  logPath: string;
};

/** Check for Updates, from src/main/app-update.js. */
export type AppUpdateState = {
  currentVersion: string;
  phase: "idle" | "checking" | "downloading" | "ready";
  /** The version being downloaded or ready to install. */
  version: string | null;
  /** Download fraction from 0 to 1. */
  progress: number | null;
  /** Why the last download could not be installed. */
  error: string | null;
  lastCheck: {
    checkedAt: number;
    currentVersion: string;
    outcome: "current" | "available" | "error";
    version?: string;
    releaseUrl?: string;
    message?: string;
  } | null;
};

export type LauncherActivity = Partial<Pick<LauncherState, "running" | "preparing" | "importing" | "downloads" | "appUpdate">>;
export type StartupMigration = { done: number; total: number };

export type RuntimeSettingsContext = {
  scope: "module" | "game";
  moduleId: ModuleId;
  runtimeId: RuntimeId;
  gamePath?: string;
};

export type SaveInfo = {
  saveDir: string;
  directoryChoices?: Array<{ directory: string; role?: string; label?: string }>;
  moduleId: ModuleId;
  moduleLabel: string;
  moduleShortLabel: string;
  name: string;
  canEditJson: boolean;
  structuredActions: { inspectAction: string; editAction: string } | null;
};

export type SaveScalar = string | number | boolean | null;
export type StructuredSaveRow = {
  id: number; name: string; value: SaveScalar; editable: boolean; reason?: string; valueType?: string;
};
export type StructuredActorField = {
  key: "hp" | "mp" | "tp" | "level"; label: string; value: SaveScalar; editable: boolean; reason?: string;
};
export type StructuredSaveInspection = {
  engineId: string; fileName: string; sourceHash: string; warnings: string[];
  sections: {
    switches: StructuredSaveRow[]; variables: StructuredSaveRow[];
    gold: { value: SaveScalar; editable: boolean; reason?: string } | null;
    inventory: Record<"items" | "weapons" | "armors", StructuredSaveRow[]>;
    actors: Array<{ id: number; name: string; fields: StructuredActorField[] }>;
  };
  changed?: number; backupPath?: string | null; snapshotId?: string;
};
export type StructuredSaveChange =
  | { kind: "switch" | "variable"; id: number; value: SaveScalar }
  | { kind: "gold"; value: number }
  | { kind: "inventory"; category: "items" | "weapons" | "armors"; id: number; value: number }
  | { kind: "actor"; id: number; field: StructuredActorField["key"]; value: number };
export type SaveSnapshot = {
  id: string; createdAt: number; reason: string; totalBytes: number;
  files: Array<{ name: string; size: number; sha256: string }>;
};
export type SaveSnapshotPreview = {
  snapshotId: string; createdAt: number; expectedStateHash: string;
  changes: Array<{ name: string; operation: "replace" | "create"; size: number }>;
  keptFiles: string[];
};
export type SaveActionRunner = (action: string, payload?: Record<string, unknown>) => Promise<any>;

export type SaveFileInfo = {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
};

export type CheatsPatchStatus = Record<string, any>;

export type LibsPatchStatus = Record<string, any>;

export type IconSize = number | string;

export type RuntimeUiState = Record<
  string,
  {
    remoteOpen: Record<string, boolean>;
    installVersion: Record<string, string>;
    installVariant: Record<string, string>;
    installArchitecture?: Record<string, string>;
    installedSort: Record<string, "default" | "newest" | "oldest" | "path">;
    error: string | null;
    sourceErrors?: Record<string, string | null>;
    pendingActions?: Record<string, string | null>;
    messages?: Record<string, string | null>;
  }
>;

/** A native confirmation: Cancel plus one verb button named by `confirmLabel`. */
export type ConfirmActionRequest = { message: string; detail?: string; confirmLabel: string; destructive?: boolean };

declare global {
  interface Window {
    MacLauncher?: {
      launcher: {
        getState(): Promise<LauncherState>;
        initialState?(): LauncherState | null;
        initialStateReady?(): Promise<LauncherState | null>;
        utilityShellReady?(): UtilityWindowContext | null;
        utilityWindowDrawn?(revision: number): void;
        onUtilityViewSwitch?(callback: (request: UtilityWindowContext & { revision: number }) => void, revision?: number): () => void;
        prioritizeGame?(gamePath: string): Promise<boolean>;
        openUtilityWindow(request: UtilityWindowRequest): Promise<boolean>;
        appActionPickerState: import("./components/AppActionPicker").AppActionPickerApi["appActionPickerState"];
        chooseAppActionTarget: import("./components/AppActionPicker").AppActionPickerApi["chooseAppActionTarget"];
        openAppActionPickerLink: import("./components/AppActionPicker").AppActionPickerApi["openAppActionPickerLink"];
        onAppActionPicker: import("./components/AppActionPicker").AppActionPickerApi["onAppActionPicker"];
        steamState: import("./components/SteamView").SteamApi["steamState"];
        steamScan: import("./components/SteamView").SteamApi["steamScan"];
        steamImport: import("./components/SteamView").SteamApi["steamImport"];
        steamImportDownload: import("./components/SteamView").SteamApi["steamImportDownload"];
        steamConnect: import("./components/SteamView").SteamApi["steamConnect"];
        steamSelectAccount: import("./components/SteamView").SteamApi["steamSelectAccount"];
        steamRemoveAccount: import("./components/SteamView").SteamApi["steamRemoveAccount"];
        externalState: import("./components/ExternalStoreView").ExternalStoreApi["externalState"];
        externalDownloaded: import("./components/SteamView").SteamApi["externalDownloaded"];
        externalImportCopies: import("./components/SteamView").SteamApi["externalImportCopies"];
        externalOpenDownloads: import("./components/ExternalStoreView").ExternalStoreApi["externalOpenDownloads"];
        externalConnect: import("./components/ExternalStoreView").ExternalStoreApi["externalConnect"];
        externalDisconnect: import("./components/ExternalStoreView").ExternalStoreApi["externalDisconnect"];
        externalForget: import("./components/ExternalStoreView").ExternalStoreApi["externalForget"];
        externalAuth: import("./components/ExternalStoreView").ExternalStoreApi["externalAuth"];
        externalOpenLogin: import("./components/ExternalStoreView").ExternalStoreApi["externalOpenLogin"];
        externalLibrary: import("./components/ExternalStoreView").ExternalStoreApi["externalLibrary"];
        externalSearch: import("./components/ExternalStoreView").ExternalStoreApi["externalSearch"];
        externalAddToLibrary: import("./components/ExternalStoreView").ExternalStoreApi["externalAddToLibrary"];
        externalAccounts: import("./components/ExternalStoreView").ExternalStoreApi["externalAccounts"];
        externalOpenAccounts: import("./components/ExternalStoreView").ExternalStoreApi["externalOpenAccounts"];
        externalAddGame: import("./components/ExternalStoreView").ExternalStoreApi["externalAddGame"];
        externalVersions: import("./components/ExternalStoreView").ExternalStoreApi["externalVersions"];
        externalDownload: import("./components/ExternalStoreView").ExternalStoreApi["externalDownload"];
        externalCancel: import("./components/ExternalStoreView").ExternalStoreApi["externalCancel"];
        externalImportDownload: import("./components/ExternalStoreView").ExternalStoreApi["externalImportDownload"];
        onExternalState: import("./components/ExternalStoreView").ExternalStoreApi["onExternalState"];
        steamAuth: import("./components/SteamView").SteamApi["steamAuth"];
        steamDisconnect: import("./components/SteamView").SteamApi["steamDisconnect"];
        steamLibrary: import("./components/SteamView").SteamApi["steamLibrary"];
        steamVersions: import("./components/SteamView").SteamApi["steamVersions"];
        steamPreviousVersions: import("./components/SteamView").SteamApi["steamPreviousVersions"];
        steamOpenHistory: import("./components/SteamView").SteamApi["steamOpenHistory"];
        steamDownload: import("./components/SteamView").SteamApi["steamDownload"];
        steamCancel: import("./components/SteamView").SteamApi["steamCancel"];
        steamChooseDirectory: import("./components/SteamView").SteamApi["steamChooseDirectory"];
        onSteamState: import("./components/SteamView").SteamApi["onSteamState"];
        openGameDialog(): Promise<string[]>;
        prepareImport?(): void;
        getPathForFile(file: File): string | null;
        addRecent(inputPath: string): Promise<unknown>;
        cancelImport(inputPath: string): Promise<boolean>;
        forgetGame(gamePath: string): Promise<boolean>;
        findMissingGames(gamePaths: string[]): Promise<string[]>;
        locateGame(gamePath: string): Promise<string | null>;
        forgetGames(gamePaths: string[]): Promise<LibraryBulkResult>;
        deleteGames(gamePaths: string[]): Promise<LibraryBulkResult>;
        setGameFavorite(gamePath: string, favorite: boolean): Promise<boolean>;
        setGameNotes(gamePath: string, notes: string): Promise<boolean>;
        setGameNetworkAccess(gamePath: string, enabled: boolean): Promise<boolean>;
        setGameSteamClientStart(gamePath: string, value: "ask" | "automatic" | "never" | null): Promise<boolean>;
        setGameLaunchArguments(gamePath: string, value: string): Promise<boolean>;
        setGameTranslatorEnvironment(gamePath: string, translatorId: string, values: TranslatorEnvironmentValues | null): Promise<boolean>;
        setLibrarySort(sort: import("../../../core/library-view.mjs").LibrarySort): Promise<boolean>;
        moveGame(gamePath: string, delta: number): Promise<boolean>;
        reorderGame(gamePath: string, toIndex: number): Promise<boolean>;
        deleteGame(gamePath: string): Promise<boolean>;
        launchGame(gamePath: string): Promise<boolean>;
        openSaveEditor?(gamePath: string): Promise<boolean>;
        launchGameWithRuntime(gamePath: string, runtime: RuntimeId): Promise<boolean>;
        createGameCommand(gamePath: string): Promise<string | null>;
        stopGame(gamePath: string): Promise<boolean>;
        removeSessionTarget?(gamePath: string, id: string): Promise<boolean>;
        setGameRuntime(gamePath: string, runtime: RuntimeId): Promise<boolean>;
        listEffectsPresets(): Promise<EffectsPreset[]>;
        getEffectsPresetNotices?(): Promise<GraphicsNotice[]>;
        onEffectsPresetsChanged?(callback: (presets: EffectsPreset[]) => void): () => void;
        saveEffectsPreset(value: EffectsPresetInput): Promise<EffectsPreset>;
        deleteEffectsPreset(id: string, updatedAt: number): Promise<EffectsPreset[]>;
        getEffectsPresetEditor(plan?: GameEffectsPlan): Promise<GameEffectsInfo>;
        getEffectsPresetParameters(nodeId: string, plan: GameEffectsPlan): Promise<ShaderParameterSchema & { key: string }>;
        pickEffectsPresetFile(kind?: "neural-model",expectedOperation?:string): Promise<string | null>;
        getGameEffects(gamePath: string): Promise<GameEffectsInfo | null>;
        getGameEffectTemplates?(gamePath: string): Promise<EffectsChainTemplate[]>;
        requestGraphicsCatalog?(request: { open: boolean; revision?: number | null }): Promise<GraphicsCatalogEvent>;
        onGraphicsCatalog?(listener: (event: GraphicsCatalogEvent) => void): () => void;
        getGameGraphicsStatus(gamePath: string): Promise<GameGraphicsStatus>;
        setGameEffects(gamePath: string, plan: GameEffectsPlan, options?: {clientRevision: number; basePlan: GameEffectsPlan}): Promise<boolean | GraphicsEditResult>;
        getGraphicsStatus?(gamePath: string): Promise<GraphicsOwnerStatus>;
        onGraphicsStatus?(listener: (event: GraphicsStatusEvent) => void): () => void;
        resetGameEffects(gamePath: string): Promise<boolean>;
        getGameEffectParameters(gamePath: string, nodeId: string, draftPlan?: GameEffectsPlan): Promise<ShaderParameterSchema & { key: string }>;
        pickGameEffectFile(gamePath: string, kind?: "neural-model",expectedOperation?:string): Promise<string | null>;
        importShaderOptions?(): Promise<{ name: string; text: string } | null>;
        readClipboardText?(): Promise<string>;
        writeClipboardText?(text: string): Promise<boolean>;
        importReShadeFilters(family?: "reshade" | "libretro" | "mpv" | "isf" | "magpie" | "native",paths?:string[]): Promise<ReShadeFilter[] | null>;
        updateReShadeFilter(id: string, patch: { name?: string; path?: string }): Promise<boolean>;
        renameReShadeShader(presetId:string,name:string):Promise<boolean>;
        removeReShadeFilter(id: string): Promise<boolean>;
        pickReShadeFilterPath(id: string): Promise<string | null>;
        setGameRuntimeSettings(
          gamePath: string,
          runtimeId: RuntimeId,
          settings: Record<string, any> | null
        ): Promise<boolean>;
        setModuleSettings(moduleId: ModuleId, patch: Record<string, any>): Promise<boolean>;
        setLauncherSettings(patch: Record<string, any>): Promise<boolean>;
        setTranslatorEnvironment(translatorId: string, values: TranslatorEnvironmentValues | null): Promise<boolean>;
        /** Graphics shortcut actions that have a handler, with their assignments and registration problems. */
        getGraphicsShortcuts?(): Promise<Array<{action: string; label: string; accelerator: string | null; reason?: string}>>;
        chooseScreenshotFolder?(): Promise<string | null>;
        /** "check" runs Check for Updates with its native dialogs. */
        appUpdate(action: "check" | "cancel" | "restart"): Promise<boolean>;
        setModuleRuntimeSettings(
          moduleId: ModuleId,
          runtimeId: RuntimeId,
          settings: Record<string, any> | null
        ): Promise<boolean>;
        setGameModuleData(gamePath: string, patch: Record<string, any>): Promise<boolean>;
        setGameRuntimeData(
          gamePath: string,
          runtimeId: RuntimeId,
          patch: Record<string, any> | null
        ): Promise<boolean>;
        cancelDownload(downloadId: string): Promise<boolean>;
        openRuntimeSettings(payload: {
          scope: "module" | "game";
          runtimeId: RuntimeId;
          moduleId?: ModuleId;
          gamePath?: string;
        }): Promise<boolean>;
        runtimeAction(
          managerId: string,
          action: string,
          payload?: Record<string, any>
        ): Promise<any>;
        componentAction(action: "list", payload?: Record<string, never>): Promise<ComponentList>;
        componentAction(action: "import", payload?: Record<string, never>): Promise<{ componentId: string; label: string } | false>;
        componentAction(action: "remove" | "reveal", payload: { componentId: string; itemId: string }): Promise<boolean>;
        componentAction(action: "sizes", payload: { managerId: string }): Promise<{ sizes: Record<string, { bytes: number; complete: boolean }> }>;
        componentAction(action: "refresh", payload: { componentId: string }): Promise<string>;
        moduleAction(
          gamePath: string,
          action: string,
          payload?: Record<string, any>,
          options?: { requestId?: string; runtimeId?: RuntimeId }
        ): Promise<any>;
        cancelModuleAction(requestId: string): Promise<boolean>;
        moduleSettingsAction(moduleId: string, action: string, payload?: Record<string, any>): Promise<any>;
        setGameLibVersion(
          gamePath: string,
          depId: string,
          versionId: string | null
        ): Promise<boolean>;
        getLibsPatchStatus(gamePath: string): Promise<LibsPatchStatus>;
        patchLibs(gamePath: string): Promise<LibsPatchStatus>;
        unpatchLibs(gamePath: string): Promise<LibsPatchStatus>;
        pickSaveDir(gamePath: string): Promise<string | null>;
        resetSaveDir(gamePath: string): Promise<boolean>;
        setCheats(gamePath: string, cheats: CheatsConfig): Promise<boolean>;
        getCheatsPatchStatus(gamePath: string): Promise<CheatsPatchStatus | null>;
        patchCheatsIntoGame(gamePath: string): Promise<CheatsPatchStatus | null>;
        unpatchCheatsFromGame(gamePath: string): Promise<CheatsPatchStatus | null>;
        getSaveInfo(gamePath: string): Promise<SaveInfo>;
        selectSaveLocation(gamePath: string, directory: string): Promise<boolean>;
        listSaveFiles(gamePath: string): Promise<SaveFileInfo[]>;
        importSaveDir(gamePath: string): Promise<boolean | null>;
        exportSaveDir(gamePath: string): Promise<string | null>;
        importSaveFiles(gamePath: string): Promise<boolean | null>;
        readSaveJson(gamePath: string, fileName: string): Promise<string>;
        writeSaveJson(
          gamePath: string,
          fileName: string,
          json: string,
          expectedHash?: string
        ): Promise<boolean>;
        openSaveJsonInExternalEditor(
          gamePath: string,
          fileName: string,
          json: string
        ): Promise<string>;
        readExternalSaveJson(gamePath: string, fileName: string): Promise<string>;
        revealInFinder(targetPath: string): Promise<boolean>;
        confirmAction?(request: ConfirmActionRequest): Promise<boolean>;
        openExternal(url: string): Promise<boolean>;
        onState(callback: (state: LauncherState) => void): () => void;
        /** Progress of a one-time data migration that runs before the library state exists. */
        getStartupMigration?(): Promise<StartupMigration | null>;
        onStartupMigration?(callback: (progress: StartupMigration) => void): () => void;
        onActivity(callback: (activity: LauncherActivity) => void): () => void;
        onGameImported(callback: (gamePath: string, options: { graphics?: boolean }) => void): () => void;
        onGameFailed?(callback: (failure: GameFailure) => void): () => void;
      };
    };
  }
}

export type LauncherApi = NonNullable<Window["MacLauncher"]>["launcher"];
