import type { SubagentEvent } from '@ema-agent/agent';
import type { SessionMessage } from '@ema-agent/session';
import type { PendingInteraction } from '@ema-agent/turn';
import type { SessionBusinessMessage } from '@ema-agent/server/routes/ws/session.js';
import { sessionWebSocket } from '../../api/session-web-socket.js';
import { resolveConfiguredEventNotification, type NotifiableEvent } from '../../lib/notifications/event-notifications.js';
import { showToast, type ToastHandle } from '../../lib/notifications/toast.js';
import { useSubagentStore } from '../../stores/subagent.js';
import { useTurnStore, type TurnStoreEvent } from '../../stores/turn.js';
import { useSessionActivityStore } from '../../stores/session-activity.js';
import { useSessionHistoryStore } from '../../stores/session-history.js';
import { useSettingsStore } from '../../stores/settings.js';
import { emptyChatDraft, restoreQueuedDraft, useChatDraftStore } from '../../stores/chat-draft.js';
import { useSessionStore } from '../../stores/session.js';
import { useAudioPlaybackStore } from '../../stores/audio-playback.js';
import { useAudioStore } from '../../stores/audio.js';
import { scheduleTurnHistoryClosure } from './turn-history-closure.js';

const subscriptions = new Map<string, () => void>();
const permissionToasts = new Map<string, {
  readonly sessionId: string;
  readonly handle: ToastHandle;
}>();

type SessionCompactEvent = Extract<SessionBusinessMessage, {
  readonly type:
  | 'compact_started'
  | 'compact_cancelled'
  | 'compact_completed'
  | 'compact_failed';
}>;

export function ensureSessionSubscription(sessionId: string): void {
  if (subscriptions.has(sessionId)) {
    return;
  }
  subscriptions.set(
    sessionId,
    sessionWebSocket.subscribe(
      sessionId,
      {
        onMessage: message => receiveSessionMessage(sessionId, message),
        onConnectionState: connection => {
          useSessionActivityStore.getState().setConnection(sessionId, connection);
        },
      }
    )
  );
}

export function syncSessionSubscriptions(sessionIds: ReadonlySet<string>): void {
  const desired = sessionIds;
  for (const sessionId of desired) {
    ensureSessionSubscription(sessionId);
  }
  for (const sessionId of [...subscriptions.keys()]) {
    if (!desired.has(sessionId)) {
      removeSessionSubscription(sessionId);
    }
  }
}

/** 停止这个 Session 的网络观察并关闭其等待授权提示; 删除或归档后的业务状态由 removeSessionFromChat 清理. */
export function removeSessionSubscription(sessionId: string): void {
  subscriptions.get(sessionId)?.();
  subscriptions.delete(sessionId);
  syncPermissionToasts(sessionId, []);
  useSessionActivityStore.getState().setConnection(sessionId, 'disconnected');
  sessionWebSocket.disconnect(sessionId);
}

export function clearSessionSubscriptions(): void {
  for (const sessionId of [...subscriptions.keys()]) {
    removeSessionSubscription(sessionId);
  }
}

function receiveSessionMessage(sessionId: string, message: SessionBusinessMessage): void {
  const activity = useSessionActivityStore.getState();
  if (message.type === 'session_state') {
    activity.replaceSessionState(
      sessionId,
      message.running,
      message.pendingInteractions,
      message.queuedInputs,
    );
    syncPermissionToasts(sessionId, message.pendingInteractions);
    if (message.running?.kind === 'turn') {
      useTurnStore.getState().restore(
        sessionId,
        message.running.turnId,
        message.running.createdAt,
        message.running.messages,
      );
    }
    for (const pending of message.pendingInteractions) {
      if (pending.kind === 'permission') {
        if (!pending.request.subagentId) {
          useTurnStore.getState().setToolPermissionPending(
            sessionId,
            pending.request.turnId,
            pending.request.toolCallId,
            true
          );
        }
      }
    }
    return;
  }
  if (message.type === 'session_running_changed') {
    activity.setRunning(sessionId, message.running);
    return;
  }
  if (message.type === 'permission_required' || message.type === 'permission_resolved'
    || message.type === 'ask_user_required'
    || message.type === 'ask_user_resolved') {
    presentSessionEvent(message);
    activity.applyInteractionEvent(sessionId, message);
    if (message.type === 'permission_required' || message.type === 'permission_resolved') {
      if (!message.subagentId) {
        useTurnStore.getState().setToolPermissionPending(
          sessionId,
          message.turnId,
          message.toolCallId,
          message.type === 'permission_required'
        );
      }
    }
    return;
  }
  if (message.type === 'queued_input_added') {
    activity.addQueuedInput(sessionId, message.queuedInput);
    return;
  }
  if (message.type === 'queued_input_removed') {
    activity.removeQueuedInputs(sessionId, [message.queuedInputId]);
    return;
  }
  if (message.type === 'queued_input_delivery_changed') {
    activity.addQueuedInput(sessionId, message.queuedInput);
    return;
  }
  if (message.type === 'queued_inputs_returned') {
    const drafts = useChatDraftStore.getState();
    const session = useSessionStore.getState().sessions.byId.get(sessionId);
    const current = drafts.bySession.get(sessionId) ?? {
      ...emptyChatDraft(),
      permissionMode: session?.permissionMode ?? 'default',
      ttsEnabled: session?.ttsEnabled ?? false,
      reasoningEffort: session?.reasoningEffort ?? 'off',
    };
    drafts.setForSession(sessionId, restoreQueuedDraft(message.queuedInputs, current));
    activity.removeQueuedInputs(sessionId, message.queuedInputs.map(item => item.id));
    return;
  }
  if (message.type === 'user_messages_stored') {
    for (const storedMessage of message.messages) {
      receiveStoredUserMessage(sessionId, storedMessage);
    }
    activity.removeQueuedInputs(sessionId, message.queuedInputIds);
    return;
  }
  if (isCompactEvent(message)) {
    receiveCompactEvent(sessionId, message);
    return;
  }
  if (message.type === 'subagent_event') {
    receiveSubagentEvent(sessionId, message.event);
    return;
  }
  if (message.type === 'turn_event') {
    receiveTurnEvent(sessionId, message.turnId, message.event);
  }
}

function receiveStoredUserMessage(sessionId: string, message: SessionMessage): void {
  if (!useTurnStore.getState().receiveUserMessage(sessionId, message)) {
    useSessionHistoryStore.getState().appendMessage(sessionId, message);
  }
}

function isCompactEvent(message: SessionBusinessMessage): message is SessionCompactEvent {
  return message.type === 'compact_started'
    || message.type === 'compact_cancelled'
    || message.type === 'compact_completed'
    || message.type === 'compact_failed';
}

function receiveCompactEvent(sessionId: string, event: SessionCompactEvent): void {
  presentSessionEvent(event);
  updateCompactActivity(sessionId, event);
  if (event.type === 'compact_completed') {
    useTurnStore.getState().invalidateContextUsage(sessionId);
    void useSessionHistoryStore.getState().loadLatest(sessionId, true);
  }
}

function receiveTurnEvent(sessionId: string, turnId: string, event: TurnStoreEvent): void {
  presentSessionEvent(event);
  useTurnStore.getState().receiveTurnEvent(sessionId, turnId, event);
  if (event.type === 'tool_call_complete') {
    const pending = useSessionActivityStore.getState().bySession.get(sessionId)?.pendingInteractions
      .some(item => item.kind === 'permission' && !item.request.subagentId
        && item.request.turnId === turnId
        && item.request.toolCallId === event.callId);
    if (pending) {
      useTurnStore.getState().setToolPermissionPending(
        sessionId,
        turnId,
        event.callId,
        true
      );
    }
  }

  switch (event.type) {
    case 'turn_started':
      useAudioPlaybackStore.getState().beginTurnPresentation(event);
      if (event.ttsEnabled && event.audioId && event.characterName) {
        useAudioStore.getState().observeSpeechGeneration({
          sessionId, turnId, audioId: event.audioId, characterName: event.characterName,
        });
      }
      return;
    case 'output_text_delta':
      useAudioPlaybackStore.getState().appendText(sessionId, turnId, event.delta, event.tags ?? null);
      return;
    case 'turn_completed':
      useAudioPlaybackStore.getState().finishTurn(sessionId, turnId);
      scheduleTurnHistoryClosure(sessionId);
      return;
    case 'turn_failed':
    case 'turn_aborted':
      useAudioPlaybackStore.getState().removeTurn(sessionId, turnId);
      scheduleTurnHistoryClosure(sessionId);
      return;
    case 'compact_completed':
      updateCompactActivity(sessionId, event);
      useTurnStore.getState().invalidateContextUsage(sessionId);
      return;
    case 'compact_started':
    case 'compact_cancelled':
    case 'compact_failed':
      updateCompactActivity(sessionId, event);
      return;
    case 'request_degraded':
      console.info('[session] request_degraded:', event);
      return;
    case 'turn_projection_warning':
      console.warn('[session] turn_projection_warning:', event);
      return;
    case 'agent_iteration':
    case 'agent_usage_updated':
    case 'reasoning_delta':
    case 'reasoning_complete':
    case 'tool_call_partial':
    case 'tool_call_complete':
    case 'tool_progress':
    case 'tool_result':
    case 'context_usage_updated':
      return;
    default:
      event satisfies never;
  }
}

function updateCompactActivity(sessionId: string, event: SessionCompactEvent): void {
  const activity = useSessionActivityStore.getState();
  if (event.type === 'compact_started') {
    activity.startCompact(sessionId, event.compactId, event.startedAt);
  } else {
    activity.finishCompact(sessionId, event.compactId);
  }
}

function dismissPermissionToast(toolCallId: string): void {
  permissionToasts.get(toolCallId)?.handle.dismiss();
  permissionToasts.delete(toolCallId);
}

function syncPermissionToasts(sessionId: string, pendingInteractions: readonly PendingInteraction[]): void {
  // 重连后按仍在等待的请求校正提示, 补上断线期间错过的 required/resolved 事件.
  const pendingPermissions = pendingInteractions.filter(item => item.kind === 'permission');
  const pendingIds = new Set(pendingPermissions.map(item => item.request.toolCallId));
  for (const [toolCallId, toast] of permissionToasts) {
    if (toast.sessionId === sessionId && !pendingIds.has(toolCallId)) {
      dismissPermissionToast(toolCallId);
    }
  }
  for (const pending of pendingPermissions) {
    presentSessionEvent({ type: 'permission_required', ...pending.request });
  }
}

function presentSessionEvent(event: NotifiableEvent): void {
  if (event.type === 'output_text_delta' && event.tags) {
    for (const tag of event.tags) {
      presentSessionEvent(tag.type === 'emotion'
        ? { type: 'emotion_changed', emotion: tag.emotion }
        : { type: 'motion_changed', motion: tag.motion });
    }
  }
  // 关闭等待提示不受结果通知开关影响. 取消或超时也会收到 permission_resolved.
  if (event.type === 'permission_resolved') {
    dismissPermissionToast(event.toolCallId);
  }
  if (event.type === 'permission_required' && permissionToasts.has(event.toolCallId)) {
    return;
  }
  const config = useSettingsStore.getState().eventDisplay?.[event.type];
  const notification = resolveConfiguredEventNotification(event, config);
  if (!notification) {
    return;
  }
  const handle = showToast(
    notification.message,
    {
      variant: notification.variant,
      duration: notification.duration,
      accentColor: notification.accentColor,
    }
  );
  if (event.type === 'permission_required') {
    permissionToasts.set(event.toolCallId, { sessionId: event.sessionId, handle });
  }
}

function receiveSubagentEvent(sessionId: string, event: SubagentEvent): void {
  useSubagentStore.getState().receiveEvent(sessionId, event);
}
