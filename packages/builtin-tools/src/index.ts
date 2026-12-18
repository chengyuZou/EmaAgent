import { FileReadTool } from './tools/file-read-tool/file-read-tool.js';
import { DescribeImageTool } from './tools/describe-image-tool/describe-image-tool.js';
import { CaptureTool } from './tools/capture-tool/capture-tool.js';
import { ListWindowsTool } from './tools/list-windows-tool/list-windows-tool.js';
import { ObserveWindowTool } from './tools/observe-window-tool/observe-window-tool.js';
import { ComputerActionTool } from './tools/computer-action-tool/computer-action-tool.js';
import { ComputerEndTool } from './tools/computer-end-tool/computer-end-tool.js';
import { FileWriteTool } from './tools/file-write-tool/file-write-tool.js';
import { cleanupInterruptedFileWriteTemps } from './tools/file-write-tool/recovery.js';
import { FileEditTool } from './tools/file-edit-tool/file-edit-tool.js';
import { GlobTool } from './tools/glob-tool/glob-tool.js';
import { GrepTool } from './tools/grep-tool/grep-tool.js';
import { BashTool } from './tools/bash-tool/bash-tool.js';
import { PowerShellTool } from './tools/power-shell-tool/power-shell-tool.js';
import { ProcessListTool } from './tools/process-list-tool/process-list-tool.js';
import { ProcessOutputTool } from './tools/process-output-tool/process-output-tool.js';
import { ProcessStopTool } from './tools/process-stop-tool/process-stop-tool.js';
import { WebFetchTool } from './tools/web-fetch-tool/web-fetch-tool.js';
import { WebSearchTool } from './tools/web-search-tool/web-search-tool.js';
import { TodoWriteTool } from './tools/todo-write-tool/todo-write-tool.js';
import { TaskCreateTool } from './tools/task-create-tool/task-create-tool.js';
import { TaskGetTool } from './tools/task-get-tool/task-get-tool.js';
import { TaskListTool } from './tools/task-list-tool/task-list-tool.js';
import { TaskUpdateTool } from './tools/task-update-tool/task-update-tool.js';
import { GoalGetTool } from './tools/goal-get-tool/goal-get-tool.js';
import { GoalUpdateTool } from './tools/goal-update-tool/goal-update-tool.js';
import { AskUserTool } from './tools/ask-user-tool/ask-user-tool.js';
import { MemorySearchTool } from './tools/memory-tool/memory-search-tool.js';
import { MemoryReadTool } from './tools/memory-tool/memory-read-tool.js';
import { MemoryListTool } from './tools/memory-tool/memory-list-tool.js';
import { SkillTool } from './tools/skill-tool/skill-tool.js';
import { NarrativeSearchTool } from './tools/narrative-search-tool/narrative-search-tool.js';
import { SubagentTool } from './tools/subagent-tool/subagent-tool.js';
import { SubagentAwaitTool } from './tools/subagent-tool/subagent-await-tool.js';
import {
  ScratchpadWriteTool,
  ScratchpadReadTool,
  ScratchpadListTool,
  ScratchpadDeleteTool,
  ScratchpadClearTool,
} from './tools/scratchpad-tool/scratchpad-tools.js';
import { BuiltinTools } from './builtin-tool-identity.js';
import type { ToolRegistry, Tool } from '@ema-agent/tools';

export type {
  AskUser,
  ToolUseContext,
  Scratchpad,
  SubagentContextMode,
  SubagentResult,
  SubagentSpawnOptions,
  SubagentControl,
} from '@ema-agent/tools';
export { contextOk, contextFail } from '@ema-agent/tools';
export { closeWebRequests } from './tools/web-fetch-tool/network/web-requests.js';
export { configureWebDownloads } from './tools/web-fetch-tool/storage/web-downloads.js';


export {
  BuiltinTools,
  FileReadTool,
  DescribeImageTool,
  CaptureTool,
  ListWindowsTool,
  ObserveWindowTool,
  ComputerActionTool,
  ComputerEndTool,
  FileWriteTool,
  cleanupInterruptedFileWriteTemps,
  FileEditTool,
  GlobTool,
  GrepTool,
  BashTool,
  PowerShellTool,
  ProcessListTool,
  ProcessOutputTool,
  ProcessStopTool,
  WebFetchTool,
  WebSearchTool,
  TodoWriteTool,
  TaskCreateTool,
  TaskGetTool,
  TaskListTool,
  TaskUpdateTool,
  GoalGetTool,
  GoalUpdateTool,
  AskUserTool,
  SkillTool,
  NarrativeSearchTool,
  MemorySearchTool,
  MemoryReadTool,
  MemoryListTool,
  SubagentTool,
  SubagentAwaitTool,
  ScratchpadWriteTool,
  ScratchpadReadTool,
  ScratchpadListTool,
  ScratchpadDeleteTool,
  ScratchpadClearTool,
};
export type { FileReadResult } from './tools/file-read-tool/file-read-tool.js';
export type { FileWriteResult } from './tools/file-write-tool/file-write-tool.js';
export type { FileEditResult } from './tools/file-edit-tool/file-edit-tool.js';
export type { GlobResult } from './tools/glob-tool/glob-tool.js';
export type { GrepResult } from './tools/grep-tool/grep-tool.js';
export type {
  ShellResult,
  ShellCommandResult,
  ShellProcessReference,
  ShellProgress,
} from './tools/shared/shell-execution.js';
export type { ProcessListResult } from './tools/process-list-tool/process-list-tool.js';
export type { ProcessOutputResult } from './tools/process-output-tool/process-output-tool.js';
export type { ProcessStopResult } from './tools/process-stop-tool/process-stop-tool.js';
export type { WebFetchResult } from './tools/web-fetch-tool/web-fetch-tool.js';
export type { WebSearchResult, SearchResult } from './tools/web-search-tool/web-search-tool.js';
export type {
  TodoItem,
  TodoWriteInput,
  TodoWriteResult,
} from './tools/todo-write-tool/todo-write-tool.js';
export type { TaskCreateResult } from './tools/task-create-tool/task-create-tool.js';
export type { TaskGetResult } from './tools/task-get-tool/task-get-tool.js';
export type {
  TaskListItem,
  TaskListResult,
} from './tools/task-list-tool/task-list-tool.js';
export type { TaskUpdateResult } from './tools/task-update-tool/task-update-tool.js';
export type { AskUserResult } from './tools/ask-user-tool/ask-user-tool.js';
export type { MemoryReadToolResult } from './tools/memory-tool/memory-read-tool.js';
export type { SkillToolResult } from './tools/skill-tool/skill-tool.js';
export type { NarrativeSearchResult } from './tools/narrative-search-tool/narrative-search-tool.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ALL_BUILTIN_TOOLS: Tool<any, any, any, any>[] = [
  FileReadTool,
  DescribeImageTool,
  CaptureTool,
  ListWindowsTool,
  ObserveWindowTool,
  ComputerActionTool,
  ComputerEndTool,
  FileWriteTool,
  FileEditTool,
  GlobTool,
  GrepTool,
  BashTool,
  PowerShellTool,
  ProcessListTool,
  ProcessOutputTool,
  ProcessStopTool,
  WebFetchTool,
  WebSearchTool,
  TodoWriteTool,
  TaskCreateTool,
  TaskGetTool,
  TaskListTool,
  TaskUpdateTool,
  GoalGetTool,
  GoalUpdateTool,
  AskUserTool,
  SkillTool,
  NarrativeSearchTool,
  MemorySearchTool,
  MemoryReadTool,
  MemoryListTool,
  SubagentTool,
  SubagentAwaitTool,
  ScratchpadWriteTool,
  ScratchpadReadTool,
  ScratchpadListTool,
  ScratchpadDeleteTool,
  ScratchpadClearTool,
];

/** 需要物理 OS 级沙箱才能安全暴露的工具. */
const EXECUTE_TOOL_IDS: ReadonlySet<string> = new Set([
  BuiltinTools.Bash.id,
]);
// PowerShell 使用本机进程, 不套用 Bash 的操作系统沙箱.
// 每次调用仍检查 PowerShell 可用性, 分析命令并执行权限规则.

export interface RegisterOptions {
  /**
   * true 时不注册 Bash. Server 根据沙箱探测结果和开发开关决定此值.
   * PowerShell 不受此选项影响.
   */
  disableExecuteTools?: boolean;
}

/**
 * 把所有内置工具注册进 ToolRegistry.
 *
 * apps/server 在应用启动时调用. 模型可见范围由 ToolPool 决定,
 * 缺少宿主能力时在实际调用前由 validateContext 返回错误.
 */
export function registerBuiltinTools(registry: ToolRegistry, opts: RegisterOptions = {}): void {
  for (const tool of ALL_BUILTIN_TOOLS) {
    // 无物理沙箱时跳过执行类工具.
    if (opts.disableExecuteTools && EXECUTE_TOOL_IDS.has(tool.id)) continue;

    registry.register(tool);
  }
}
