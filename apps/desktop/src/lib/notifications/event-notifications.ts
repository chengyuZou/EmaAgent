import type { AppEvent } from '@ema-agent/server/application/app-events.js';
import type { SessionBusinessMessage } from '@ema-agent/server/routes/ws/session.js';
import type { TurnStreamEvent } from '@ema-agent/turn';
import type { PermissionStreamEvent } from '@ema-agent/permission';
import type { AskUserEvent } from '@ema-agent/tools';
import type { EventDisplayTable } from '../../api/settings.js';
import type { ToastOptions } from './toast.js';

export type SessionCompactEvent = Extract<SessionBusinessMessage, {
  type:
  | 'compact_started'
  | 'compact_history_truncated'
  | 'compact_cancelled'
  | 'compact_completed'
  | 'compact_failed';
}>;

/** 通知层接收 Turn, Session 和应用通知, 也接收从正文标签生成的本地提示. */
export type NotifiableEvent = TurnStreamEvent | SessionCompactEvent | AppEvent | PermissionStreamEvent
  | AskUserEvent
  // 仅用于事件显示设置, 不作为后端控制消息发送.
  | { type: 'emotion_changed'; emotion: string }
  | { type: 'motion_changed'; motion: string };

export interface EventNotification {
  message: string;
  variant: NonNullable<ToastOptions['variant']>;
}

export interface ConfiguredEventNotification extends EventNotification {
  duration: number | null;
  accentColor: string;
}

export function describeEventNotification(event: NotifiableEvent): EventNotification | null {
  switch (event.type) {
    case 'tool_call_complete':
      return { message: `准备执行工具：${event.name}`, variant: 'info' };
    case 'tool_result':
      // 成功不弹通知: 聊天区工具行自带"成功 · Xs"终态, 成功 Toast 是纯噪音(还会刷屏);
      // 设置项 tool_result 因此只管失败通知.
      return event.error
        ? { message: `工具 ${event.name} 执行失败：${event.error.message}`, variant: 'danger' }
        : null;
    case 'permission_required':
      return { message: `工具 ${event.toolName} 正在等待你的授权`, variant: 'warning' };
    case 'permission_resolved':
      return {
        message: event.decision === 'allow' ? '工具权限已允许' : '工具权限已拒绝',
        variant: event.decision === 'allow' ? 'success' : 'warning',
      };
    case 'compact_started':
      return { message: '正在压缩上下文…', variant: 'info' };
    case 'compact_completed':
      return {
        message: `上下文压缩完成，节省 ${event.savedTokens.toLocaleString()} tokens`,
        variant: 'success'
      };
    case 'compact_failed':
      return { message: `上下文压缩失败：${event.error}`, variant: 'danger' };
    case 'background_process_changed':
      // 失败和超时弹通知; 完成, 停止与运行状态变化只更新面板.
      if (event.status === 'failed') {
        return {
          message: `后台进程执行失败${event.terminationReason ? `：${event.terminationReason}` : ''}`,
          variant: 'danger',
        };
      }
      if (event.status === 'timedOut') {
        return { message: '后台进程超出最大运行时间，已被终止', variant: 'warning' };
      }
      return null;
    case 'emotion_changed':
      return { message: `角色情绪切换为 ${event.emotion}`, variant: 'info' };
    case 'motion_changed':
      return { message: `角色舞台动作：${event.motion}`, variant: 'info' };
    case 'character_switched':
      return { message: `已切换角色：${event.displayName ?? event.characterName}`, variant: 'success' };
    case 'agent_iteration':
      return { message: `Agent 正在执行第 ${event.n} 轮`, variant: 'info' };
    case 'system_warning': {
      let variant: EventNotification['variant'] = 'info';
      if (event.level === 'error') {
        variant = 'danger';
      } else if (event.level === 'warn') {
        variant = 'warning';
      }
      return { message: event.message, variant };
    }
    default:
      return null;
  }
}

export function resolveConfiguredEventNotification(event: NotifiableEvent, config: EventDisplayTable[string] | undefined): ConfiguredEventNotification | null {
  if (!config?.enabled) {
    return null;
  }
  const presentation = describeEventNotification(event);
  if (!presentation) {
    return null;
  }

  const limit = config.truncateChars;
  const message = limit && presentation.message.length > limit
    ? `${presentation.message.slice(0, limit)}…`
    : presentation.message;
  return {
    ...presentation,
    message,
    duration: config.durationMs,
    accentColor: config.color,
  };
}
