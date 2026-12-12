import type { RuntimeSettingField, RuntimeSettingOption } from "../types";

// Runtime role rows (CPU translators, each Direct3D API, Vulkan, video) come
// from the launch plan for the game's Wine. The plan decides what this Wine can
// use; a row lists only those choices and explains none of them.
export type RoleOption = RuntimeSettingOption & {
  kind?: "automatic" | "environment" | "source" | "build";
  sourceId?: string;
  prerelease?: boolean;
  disabled?: boolean;
};

// An option list that comes with the plan's role inventory.
export function isRoleList(choices: Record<string, any> | undefined): boolean {
  return Array.isArray(choices?.roleKeys);
}

// The plan keys role lists by their saved setting. Other providers can supply
// a separate list name through the field's optionsKey.
export function choiceListKey(choices: Record<string, any> | undefined, field: RuntimeSettingField): string {
  return isRoleList(choices) ? field.key : field.optionsKey || field.key;
}

// A role the plan does not use is not shown. Before any list for this game
// has arrived, every row shows at once with its saved choice. Older providers
// can return an explicit option list for a field without a role inventory.
export function isRoleFieldShown(choices: Record<string, any> | undefined, field: RuntimeSettingField): boolean {
  if (isRoleList(choices)) return choices!.roleKeys.includes(field.key);
  if (!choices) return true;
  return field.optionsAction !== "listRuntimeRoles" || Array.isArray(choices[choiceListKey(choices, field)]);
}

// A row offers the automatic and environment entries, each usable source (its
// newest build) and, for a source with more than one usable build, each exact
// version. Choices this Wine cannot use are left out. The saved choice always
// stays, so the closed menu names it.
export function roleRowOptions(options: RoleOption[], selected: string): RoleOption[] {
  const builds = new Map<string, number>();
  for (const option of options) if (option.kind === "build" && option.disabled !== true && option.sourceId)
    builds.set(option.sourceId, (builds.get(option.sourceId) || 0) + 1);
  return options.filter(option => option.value === selected || option.disabled !== true &&
    !(option.kind === "build" && option.sourceId && (builds.get(option.sourceId) || 0) < 2));
}

export function roleOptionLabel(option: RoleOption): string {
  if (option.disabled === true) return `${option.label} (unavailable)`;
  return option.prerelease === true ? `${option.label} · Pre-release` : option.label;
}
