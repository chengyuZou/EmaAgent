// This entry is also loaded by Desktop. Import definitions, never server startup or file access.
import { AGENT_LIMITS_SETTINGS } from '@ema-agent/agent/settings';
import { attachmentCacheMaxBytesSetting } from '@ema-agent/attachments/settings';
import { MEDIA_SETTINGS } from '@ema-agent/context/settings';
export { maxMediaItemsSetting, maxMediaMiBSetting } from '@ema-agent/context/settings';
import { COMPACT_SETTINGS, compactGroup } from '@ema-agent/compact/settings';
import { PERMISSION_SETTINGS } from '@ema-agent/permission/settings';
import { disabledProjectSourcesSetting, workspaceInstructionFilesSetting } from '@ema-agent/skills/settings';
import { disabledToolsSetting } from '@ema-agent/tools/settings';
import { maxConcurrentBackgroundSetting, maxRuntimeHoursBackgroundSetting, minAvailableMemorySetting } from '@ema-agent/tools/background/settings';
import { commandEnvironmentSetting, sandboxNetworkSetting } from '@ema-agent/sandbox/settings';
import { vishotCaptureEnabledSetting, vishotCaptureIntervalSecondsSetting } from '@ema-agent/vishot-capture/settings';
import { eventDisplaySetting } from './event-display-setting.js';
import { narrativeQueryModeSetting } from './narrative-setting.js';
import { terminalShellExecutableSetting } from './terminal-setting.js';
import { themeSetting } from './theme-setting.js';
import { wallpaperSetting } from './wallpaper-setting.js';

export type { SettingDefinition } from '@ema-agent/settings/definition';
export { maxIterationsSetting, maxConcurrentSubagentsSetting } from '@ema-agent/agent/settings';
export {
  compactBufferRatioSetting,
  compactKeepRecentToolResultsSetting,
  compactMaximumConsecutiveFailuresSetting,
  compactRetainRatioSetting,
  compactManualMinRatioSetting,
} from '@ema-agent/compact/settings';
export {
  permissionAskTimeoutSetting,
  permissionRulesUserAllowSetting,
  permissionRulesUserDenySetting,
  permissionRulesUserAskSetting,
  permissionRulesProjectAllowSetting,
  permissionRulesProjectDenySetting,
  permissionRulesProjectAskSetting,
} from '@ema-agent/permission/settings';
export { WORKSPACE_INSTRUCTION_FILE_CANDIDATES } from '@ema-agent/skills/settings';
export {
  attachmentCacheMaxBytesSetting,
  disabledProjectSourcesSetting,
  workspaceInstructionFilesSetting,
  disabledToolsSetting,
  maxConcurrentBackgroundSetting,
  maxRuntimeHoursBackgroundSetting,
  minAvailableMemorySetting,
  sandboxNetworkSetting,
  commandEnvironmentSetting,
  vishotCaptureEnabledSetting,
  vishotCaptureIntervalSecondsSetting,
  eventDisplaySetting,
  narrativeQueryModeSetting,
  terminalShellExecutableSetting,
  themeSetting,
  wallpaperSetting,
};

export const SETTINGS_DEFINITIONS = [
  ...AGENT_LIMITS_SETTINGS,
  ...COMPACT_SETTINGS,
  ...MEDIA_SETTINGS,
  ...PERMISSION_SETTINGS,
  attachmentCacheMaxBytesSetting,
  narrativeQueryModeSetting,
  disabledProjectSourcesSetting,
  disabledToolsSetting,
  maxConcurrentBackgroundSetting,
  maxRuntimeHoursBackgroundSetting,
  minAvailableMemorySetting,
  workspaceInstructionFilesSetting,
  themeSetting,
  eventDisplaySetting,
  terminalShellExecutableSetting,
  wallpaperSetting,
  sandboxNetworkSetting,
  commandEnvironmentSetting,
  vishotCaptureEnabledSetting,
  vishotCaptureIntervalSecondsSetting,
] as const;

export const SETTINGS_GROUPS = [compactGroup];
