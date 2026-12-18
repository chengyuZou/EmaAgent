// 内置工具的桌面 UI 出口: 仅供前端(desktop)导入, 后端入口 index.ts 不得引用本文件.
// 每个复杂 Tool 在自己的目录提供 UI.tsx, 这里统一再导出, 前端注册表按 toolId 取用.

export {
  BashCallView,
  asBashCommandResult,
  asBashProcessReference,
  bashCopyText,
  bashResultText,
  bashTitle,
} from './tools/bash-tool/ui.js';
export type { BashCallStatus, BashCallViewProps } from './tools/bash-tool/ui.js';
export {
  PowerShellCallView,
  powerShellCopyText,
  powerShellTitle,
} from './tools/power-shell-tool/ui.js';
export { FileReadArgsView, FileReadResultView, fileReadTitle, fileReadResultCopyText, fileReadResultSummary } from './tools/file-read-tool/ui.js';
export { CaptureResultView, captureTitle, captureResultCopyText } from './tools/capture-tool/ui.js';
export { ObserveWindowResultView } from './tools/observe-window-tool/ui.js';
export {
  asFileEditResult,
  FileEditArgsView,
  FileEditResultView,
  fileEditCopyText,
  fileEditTitle,
} from './tools/file-edit-tool/ui.js';
export {
  asFileWriteResult,
  FileWriteArgsView,
  FileWriteResultView,
  fileWriteTitle,
  fileWriteResultCopyText,
  fileWriteResultSummary,
} from './tools/file-write-tool/ui.js';
export { GlobArgsView, GlobResultView, globTitle, globResultCopyText } from './tools/glob-tool/ui.js';
export { GrepArgsView, GrepResultView, grepTitle, grepResultCopyText } from './tools/grep-tool/ui.js';
export { AskUserResultView, askUserResultCopyText } from './tools/ask-user-tool/ui.js';
export { SkillArgsView, SkillResultView, asSkillToolResult, skillResultCopyText } from './tools/skill-tool/ui.js';
export { SubagentResultView, subagentResultCopyText } from './tools/subagent-tool/ui.js';
export {
  WebSearchArgsView,
  WebSearchProgressView,
  WebSearchResultView,
  webSearchTitle,
  webSearchResultCopyText,
} from './tools/web-search-tool/ui.js';
export { WebFetchArgsView, WebFetchResultView, webFetchTitle, webFetchResultCopyText } from './tools/web-fetch-tool/ui.js';
export {
  NarrativeSearchResultView,
  narrativeSearchResultCopyText,
} from './tools/narrative-search-tool/ui.js';
export { TodoWriteActivitySummary, TodoWriteArgsView } from './tools/todo-write-tool/ui.js';
export { patchToUnifiedText } from './tools/file-edit-tool/patch.js';
