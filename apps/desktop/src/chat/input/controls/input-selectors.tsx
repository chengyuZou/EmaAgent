import type { JSX } from 'react';
import { Button, DropdownMenu, IconButton, Tooltip, type MenuItem } from '@ema-agent/ui';
import type { PermissionMode } from '@ema-agent/permission';
import { ServerApiError } from '../../../api/client.js';
import type { ChatDraft } from '../../../stores/chat-draft.js';
import { useSessionStore } from '../../../stores/session.js';
import { showToast } from '../../../lib/notifications/toast.js';

const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  default: '默认权限',
  acceptEdits: '自动接受编辑',
  bypassPermissions: '绕过权限',
  plan: 'Plan',
};

const PERMISSION_MODE_ICONS: Record<PermissionMode, string> = {
  default: 'i-lucide:shield-question',
  acceptEdits: 'i-lucide:file-check-2',
  bypassPermissions: 'i-lucide:shield-off',
  plan: 'i-lucide:clipboard-list',
};

// 权限菜单同时说明实际允许的操作, 不只展示档位名称.
const PERMISSION_MODE_DESCRIPTIONS: Record<PermissionMode, string> = {
  default: '编辑文件和使用互联网时始终询问',
  acceptEdits: '仅对检测到的风险操作请求批准',
  bypassPermissions: '普通操作免确认, 仍遵守明确的拒绝、询问规则和必要确认',
  plan: '仅使用只读工具调查和规划, 不实施修改; 切换在下一轮生效',
};

export function PermissionModeSelector({
  value,
  planUnavailableReason,
  onChange,
}: {
  value: PermissionMode;
  planUnavailableReason?: string;
  onChange(value: PermissionMode): void;
}): JSX.Element {
  // 各档权限有对应图标, 菜单与当前按钮共用同一映射.
  const items = (): MenuItem[] => (['default', 'acceptEdits', 'bypassPermissions', 'plan'] as const).map((mode) => ({
    kind: 'item',
    label: PERMISSION_MODE_LABELS[mode],
    description: mode === 'plan' && planUnavailableReason
      ? planUnavailableReason : PERMISSION_MODE_DESCRIPTIONS[mode],
    disabled: mode === 'plan' && !!planUnavailableReason,
    icon: value === mode ? 'i-lucide:check' : PERMISSION_MODE_ICONS[mode],
    onSelect: () => onChange(mode),
  }));

  return (
    <DropdownMenu
      side="top"
      align="start"
      widthClass="min-w-64"
      items={items}
      trigger={(
        <Button
          variant="ghost"
          className={`ema-chat-btn ${
            value === 'bypassPermissions'
              ? 'text-[var(--ema-warning)]'
              : ''
          }`}
        >
          <span className={`${PERMISSION_MODE_ICONS[value]} text-sm`} aria-hidden />
          {PERMISSION_MODE_LABELS[value]}
          <span className="i-lucide:chevron-up text-[10px]" aria-hidden />
        </Button>
      )}
    />
  );
}

export function useInputOptions(
  viewedId: string | null,
  draft: ChatDraft,
  patchCurrentDraft: (patch: Partial<ChatDraft>) => void,
  planUnavailableReason: string | undefined,
  onPlanConflict: () => void,
  onPickAttachments: () => Promise<void>,
) {
  function showSessionPreferenceError(error: unknown): void {
    if (error instanceof ServerApiError && error.code === 'session_plan_goal_conflict') {
      showToast('请先关闭当前 Goal, 暂停目标仍不能开启 Plan', { variant: 'warning' });
      onPlanConflict();
      return;
    }
    showToast(
      error instanceof Error ? `保存会话设置失败: ${error.message}` : '保存会话设置失败',
      { variant: 'danger' },
    );
  }

  function toggleTTS(): void {
    if (viewedId) {
      void useSessionStore.getState()
        .setTTSEnabled(viewedId, !draft.ttsEnabled)
        .catch(showSessionPreferenceError);
    } else {
      patchCurrentDraft({ ttsEnabled: !draft.ttsEnabled });
    }
  }

  function choosePermissionMode(permissionMode: PermissionMode): void {
    if (permissionMode === 'plan' && planUnavailableReason) {
      showToast(planUnavailableReason, { variant: 'warning' });
      return;
    }
    if (viewedId) {
      void useSessionStore.getState()
        .setPermissionMode(viewedId, permissionMode)
        .catch(showSessionPreferenceError);
    } else {
      patchCurrentDraft({ permissionMode });
    }
  }

  const plusItems = (): MenuItem[] => [
    {
      kind: 'item',
      id: 'add:attachment',
      label: '添加文件或图片',
      icon: 'i-lucide:paperclip',
      onSelect: () => void onPickAttachments(),
    },
  ];

  return { plusItems, toggleTTS, choosePermissionMode };
}

export function TTSButton({
  ttsEnabled,
  modelBound,
  onToggle,
}: {
  ttsEnabled: boolean;
  modelBound: boolean;
  onToggle(): void;
}): JSX.Element {
  const tooltip = modelBound ? '切换 TTS' : '请先配置 TTS 模型绑定';
  return (
    <Tooltip content={tooltip} side="top">
      <span className="inline-flex shrink-0" tabIndex={modelBound ? undefined : 0}>
        <IconButton
          size="sm"
          icon={ttsEnabled ? 'i-lucide:volume-2' : 'i-lucide:volume-x'}
          label="切换 TTS"
          toggled={ttsEnabled}
          className="ema-chat-icon-btn"
          disabled={!modelBound}
          onClick={onToggle}
        />
      </span>
    </Tooltip>
  );
}
