export { CommandRunner } from './command/command-runner.js';
export { startProcess } from './process/process-runner.js';
export { buildProcessEnvironment } from './process/process-environment.js';

export { probeBash } from './discovery/bash-probe.js';
export type { BashProbeResult } from './discovery/bash-probe.js';

export { detectTerminalShells } from './discovery/terminal-shells.js';
export type { TerminalShellInfo, TerminalShellKind } from './discovery/terminal-shells.js';

export { sandboxNetworkSetting, commandEnvironmentSetting } from './settings.js';

export { detectBackend } from './backends/detect-backend.js';
export type { DetectResult } from './backends/detect-backend.js';

export type {
  SandboxCapability,
  SandboxNetwork,
  BackendKind,
  ShellSpec,
  ProcessCommand,
  CommandStarter,
  CommandRunOptions,
  CommandOutputChunk,
  CommandProcessHandle,
  CommandRunResult,
} from './types.js';
