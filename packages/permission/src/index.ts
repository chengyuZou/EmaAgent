export * from './types.js';
export * from './events.js';
export { checkToolPermission } from './check-tool-permission.js';
export {
  escapeRuleContent,
  unescapeRuleContent,
  parsePermissionRuleKey,
  formatPermissionRuleKey,
  matchesWholeTool,
} from './rules/permission-rule-parser.js';
export { loadPermissionRules, reconcileProjectRules } from './rules/loader.js';
export { rememberSessionApproval, getSessionApprovals, clearSessionApprovals } from './rules/session-approvals.js';
export {
  matchShellRule,
  matchWildcardPattern,
  parsePermissionRule,
  shellCommandToRuleContent,
  type ShellPermissionRule,
} from './checks/shell/shell-rule-matching.js';
export { directoryPathToRuleContent, filePathToRuleContent, matchPathRule } from './checks/file/path-rule-matching.js';
export {
  DANGEROUS_FILES,
  getPathsForPermissionCheck,
  hasSuspiciousWindowsPath,
  normalizeCaseForComparison,
  normalizeMacOsSymlinks,
} from './checks/file/path-safety.js';
export { pathInAnyWorkingDir, pathInWorkingDir } from './checks/file/workspace-boundary.js';
export { getPlatform, resetPlatformCache, toPortablePath, type Platform } from './checks/file/platform-paths.js';
export {
  DEFAULT_PERMISSION_ASK_TIMEOUT_MS,
  MAX_PERMISSION_ASK_TIMEOUT_MS,
  MIN_PERMISSION_ASK_TIMEOUT_MS,
  PERMISSION_SETTINGS,
  permissionAskTimeoutSetting,
  permissionRulesProjectAllowSetting,
  permissionRulesProjectAskSetting,
  permissionRulesProjectDenySetting,
  permissionRulesUserAllowSetting,
  permissionRulesUserAskSetting,
  permissionRulesUserDenySetting,
} from './settings.js';
