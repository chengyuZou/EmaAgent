import { useSubagentStore } from '../../stores/subagent.js';
import { useBackgroundProcessStore } from '../../stores/background-process.js';
import { useChatDraftStore } from '../../stores/chat-draft.js';
import { useMainNavigationStore } from '../../layout/navigation.js';
import { useSessionHistoryStore } from '../../stores/session-history.js';
import { useTurnStore } from '../../stores/turn.js';
import { useSessionActivityStore } from '../../stores/session-activity.js';
import { useSessionPanelStore } from '../../stores/session-panel.js';
import { useTaskStore } from '../../stores/task.js';
import { useSessionAttachmentStore } from '../../stores/session-attachment.js';
import { runWithToast } from '../../lib/notifications/toast.js';
import { useAudioPlaybackStore } from '../../stores/audio-playback.js';
import { useAudioStore } from '../../stores/audio.js';
import { removeSessionSubscription } from './session-subscriptions.js';
import { closeSessionTerminals } from '../side-panel/tabs/terminal/terminal-sessions.js';
import { cancelVoiceInput } from '../input/voice/voice-input.js';

/**
 * 会话已经在服务端归档或删除后, 聊天界面才会调用这个入口.
 * 这些内存数据分属不同 Store, 但必须在同一个用户操作成功后一起
 * 移除, 否则再次打开同一会话会看到旧草稿, 侧面板或已断开的运行状态.
 */
export function removeSessionFromChat(sessionId: string): void {
  cancelVoiceInput(sessionId);
  // 先离开已删除的会话, 避免清空估算状态时又为它发起请求.
  useMainNavigationStore.getState().evictSession(sessionId);
  removeSessionSubscription(sessionId);
  useAudioPlaybackStore.getState().clearSessionPlayback(sessionId);
  useAudioStore.getState().clearSessionAudio(sessionId);
  useSessionActivityStore.getState().evictSession(sessionId);
  useTurnStore.getState().evictSession(sessionId);
  useSessionHistoryStore.getState().evictSession(sessionId);
  useChatDraftStore.getState().evictSession(sessionId);
  useSessionAttachmentStore.getState().evictSession(sessionId);
  // 标签消失前先释放 xterm 并请求宿主关闭 PTY, 不能只把仍在运行的终端藏起来.
  void runWithToast(closeSessionTerminals(sessionId), '关闭会话终端失败');
  useSessionPanelStore.getState().removeSessionLayout(sessionId);
  useSubagentStore.getState().evictSession(sessionId);
  useTaskStore.getState().evictSession(sessionId);
  useBackgroundProcessStore.getState().clearSession(sessionId);
}
