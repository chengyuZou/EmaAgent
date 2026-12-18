export { SessionStore } from './store.js';
export type { SessionEvent } from './events.js';
export { DEFAULT_SESSION_TITLE } from './store.js';
export type { SessionStoreDeps } from './store.js';
export { SessionOwnershipError, SessionPlanGoalConflictError } from './errors.js';
export {
  SessionRunningAlreadyRegisteredError,
  SessionBusyError,
  SessionWorkBlockedError,
} from './errors.js';
export { SessionRunningRegistry } from './session-running-registry.js';
export type { SessionRunning } from './session-running-registry.js';
export { parseMessageBlocksJson } from './message.js';
export type {
  Session,
  ArchivedSession,
  SessionListItem,
  Message,
  SessionMessage,
  Project,
  ProjectFolder,
  CreateSessionInput,
  PatchSessionInput,
  AppendMessageInput,
  ListMessagesInput,
  ListMessagesAroundInput,
  MessagePage,
  MessageWindow,
  SearchSessionsInput,
  SessionSearchHit,
  SearchSessionsOutput,
  ReasoningEffort,
  TurnStatus,
  SessionSidebarDestination,
  MoveSessionInSidebarInput,
  MoveProjectInSidebarInput,
} from './types.js';

export type {
  AttachmentBlock,
  FileReferenceBlock,
  ImageReferenceBlock,
  MessageBlocks,
  PastedTextReferenceBlock,
  SessionUserBlock,
  SkillReferenceBlock,
} from './message.js';
export type { MessageKind, MessageRole } from '@ema-agent/storage';
