import { useState, useEffect, useCallback, useRef, type JSX, type ReactNode } from 'react';
import { Tooltip, Button, Callout, ConfirmDialog, Dialog, IconButton, Input, Spinner, Switch } from '@ema-agent/ui';
import { ServerApiError } from '../../api/client.js';
import { charactersApi } from '../../api/characters.js';
import {
  providersApi,
  type ModelCapability,
  type ProviderModelInput,
  type ProviderModelRecord,
} from '../../api/providers.js';
import { showToast } from '../../lib/notifications/toast.js';
import { subscribeSystemEvent } from '../../lib/events/system-event-dispatcher.js';
import { useProviderStore } from '../../stores/provider.js';
import { MainView, useMainNavigationStore } from '../../layout/navigation.js';
import { AddDashedCard } from './add-dashed-card.js';

/** 模型卡: 左上启停点(空心=禁用/绿点=启用), 整卡点击=启停, 右上垃圾桶(角标不触发启停). */
function ModelCard({ title, hint, lines, chips, enabled, onToggle, logo, action }: {
  /** 显示名(name 回退 modelId). */
  title:    string;
  /** 悬停提示(模型 id; 与显示名不同才给). */
  hint?:    string;
  /** 参数行(按能力特化): 如 "128K ctx" / "1024d". */
  lines:    string[];
  /** 能力标记: 推理/图片/工具调用(llm/vision). */
  chips?:   ReactNode;
  enabled:  boolean;
  onToggle(): void;
  /** Provider 品牌图标类名, 右缘淡显. */
  logo?:    string;
  action?:  ReactNode;
}): JSX.Element {
  return (
    <Tooltip content={hint} variant="card">
      <div
        role="button"
        tabIndex={0}
        data-selected={enabled || undefined}
        onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
        className={`group relative text-left rounded-lg border border-solid px-3 py-2.5 min-w-0 cursor-pointer outline-none
                    overflow-hidden isolate
                    transition-ema active:scale-[0.97]
                    ema-material-card ema-card-decorate ema-card-decorate--grid
                    ${enabled
                      ? 'border-[var(--ema-primary)] bg-[var(--ema-primary-muted)]'
                      : 'border-[var(--ema-border)] bg-[var(--ema-surface-1)] ema-glass-weak hover:border-[var(--ema-primary)]/30 hover:bg-[var(--ema-surface-2)] hover:shadow-[var(--ema-shadow-soft)]'
                    }`}
      >
        <span
          className={`absolute left-2 top-2 z-1 size-2.5 rounded-full transition-all duration-[var(--ema-duration-base)] ${
            enabled
              ? 'bg-[var(--ema-success)] ema-scale-in'
              : 'border-2 border-solid border-[var(--ema-border-strong)] bg-transparent'
          }`}
          aria-hidden
        />
        {logo && (
          <span
            className={`absolute right-1 top-1/2 z-1 -translate-y-1/2 size-6 opacity-40 grayscale transition-all duration-[var(--ema-duration-base)] group-hover:opacity-70 group-hover:grayscale-0 ${logo}`}
            aria-hidden
          />
        )}
        {action && (
          <span className="absolute right-1.5 top-1.5 z-2" onClick={(e) => e.stopPropagation()}>{action}</span>
        )}
        <div className="relative z-1 pl-4">
          <p className="text-[13px] font-mono font-semibold text-[var(--ema-text-primary)] group-hover:text-[var(--ema-primary-text)] truncate pr-6 leading-tight">{title}</p>
          <div className="flex flex-col gap-0 mt-0.5 leading-snug">
            {lines.map((line) => (
              <p key={line} className="text-[11px] font-medium text-[var(--ema-text-tertiary)] truncate">{line}</p>
            ))}
          </div>
          {chips && (
            <div className="flex flex-wrap gap-1 mt-1.5">{chips}</div>
          )}
        </div>
      </div>
    </Tooltip>
  );
}

const DEFAULT_TEST_TEXT = '你好，我是艾玛，很高兴认识你。';

const MODULE_LABELS: Record<string, string> = {
  'memory-llm': 'Memory',
  title: '标题生成',
  'narrative-embed': 'Narrative 嵌入',
  'narrative-llm': 'Narrative LLM',
  'narrative-rerank': 'Narrative Rerank',
  tts: 'TTS',
  stt: 'STT',
  vision: 'Vision',
};

// 各能力的页面文案与"添加模型"数字字段; Record 穷尽检查, capability 联合新增成员时编译报错.
const CAPABILITY_META: Record<ModelCapability, {
  title: string;
  hint?: string;
  addLabel: string;
  idPlaceholder: string;
  numericField?: { label: string; placeholder: string; invalid: string };
}> = {
  llm: {
    title: '模型池',
    hint: '点卡片启用/禁用；启用后才能在「模型绑定」里分配给各模块。',
    addLabel: '手写添加模型',
    idPlaceholder: '模型 ID，如 deepseek-chat',
    numericField: { label: '上下文窗口', placeholder: '窗口 token', invalid: '请填写上下文窗口(正整数 token 数)' },
  },
  embed: {
    title: '嵌入模型池',
    hint: '启用后可在「模型绑定」里分配给 embed 模块。',
    addLabel: '添加嵌入模型',
    idPlaceholder: '模型 ID，如 bge-m3',
    numericField: { label: '维度', placeholder: '维度', invalid: '维度需为正整数' },
  },
  rerank: {
    title: '重排序模型池',
    hint: '启用后可在「模型绑定」里分配给 rerank 模块。',
    addLabel: '添加重排序模型',
    idPlaceholder: '模型 ID，如 bge-reranker-v2-m3',
  },
  vision: {
    title: 'Vision 模型池',
    hint: '点卡片启用/禁用；启用后可在「模型绑定」里分配给 vision 模块。',
    addLabel: '手写添加 Vision 模型',
    idPlaceholder: '模型 ID，如 glm-4v',
    numericField: { label: '上下文窗口', placeholder: '窗口 token', invalid: '请填写上下文窗口(正整数 token 数)' },
  },
  tts: {
    title: 'TTS 模型池',
    addLabel: '添加 TTS 模型',
    idPlaceholder: '模型 ID，如 cosyvoice-v1',
  },
  stt: {
    title: 'STT 模型池',
    addLabel: '添加 STT 模型',
    idPlaceholder: '模型 ID，如 whisper-large-v3',
  },
};

/** 参数行按能力分流; 来源标识为独立徽标(不进参数行). */
function linesOf(model: ProviderModelRecord): string[] {
  switch (model.capability) {
    case 'llm':
    case 'vision': {
      const parts = ['上下文 ' + formatContextWindow(model.contextWindow)];
      if (model.maxOutput !== null) parts.push(`最大输出 ${formatContextWindow(model.maxOutput)}`);
      return parts;
    }
    case 'embed':
      return [`dims ${model.dim}`];
    case 'rerank':
      return model.maxChunks != null ? [`maxChunks ${model.maxChunks}`] : [];
    default:
      return [];
  }
}

/** 能力徽标在前(推理/工具调用/图片), 来源徽标(目录/手写)放最后. */
function chipsOf(model: ProviderModelRecord): JSX.Element {
  const chips: JSX.Element[] = [];
  if (model.capability === 'llm' || model.capability === 'vision') {
    for (const [flag, text] of [
      [model.reasoning === true, '推理'],
      [model.toolCall === true, '工具调用'],
      [model.inputImage === true, '图片'],
    ] as const) {
      if (flag) {
        chips.push(
          <span key={text} className="text-[10px] font-medium text-[var(--ema-text-tertiary)] border border-[var(--ema-border)] rounded px-1 py-px">
            {text}
          </span>,
        );
      }
    }
  }
  chips.push(
    <span
      key="source"
      className={`text-[10px] font-medium rounded px-1 py-px border ${
        model.source === 'dev'
          ? 'text-[var(--ema-info-text)] border-[var(--ema-info)]/40 bg-[var(--ema-info-muted)]'
          : 'text-[var(--ema-primary-text)] border-[var(--ema-primary)]/40 bg-[var(--ema-primary-muted)]'
      }`}
    >
      {model.source === 'dev' ? '来源: ModelsDev' : '来源: 手写'}
    </span>,
  );
  return <>{chips}</>;
}

function formatContextWindow(tokens: number): string {
  return tokens >= 1_000_000
    ? `${(tokens / 1_000_000).toFixed(0)}M`
    : `${(tokens / 1_000).toFixed(0)}K`;
}

/** 添加表单提交 → Route 输入联合; 需要数字参数的 capability 缺数时返回 null(表单已拦截). */
function buildModelInput(input: {
  capability: ModelCapability;
  modelId: string;
  numeric: number | undefined;
  maxOutput: number | null;
  reasoning: boolean | null;
  toolCall: boolean | null;
  inputImage: boolean | null;
}): ProviderModelInput | null {
  switch (input.capability) {
    case 'llm':
    case 'vision':
      return input.numeric === undefined ? null : {
        capability: input.capability,
        modelId: input.modelId,
        contextWindow: input.numeric,
        maxOutput: input.maxOutput,
        reasoning: input.reasoning,
        toolCall: input.toolCall,
        inputImage: input.inputImage,
      };
    case 'embed':
      return input.numeric === undefined ? null : { capability: 'embed', modelId: input.modelId, dim: input.numeric };
    case 'rerank':
      return { capability: 'rerank', modelId: input.modelId };
    case 'tts':
      return { capability: 'tts', modelId: input.modelId };
    case 'stt':
      return { capability: 'stt', modelId: input.modelId };
  }
}

interface BindingConflict {
  module: string;
  modelId: string;
  capability: string;
}

interface PendingConflict {
  modelId: string;
  action: 'disable' | 'delete';
  conflicts: BindingConflict[];
}

function conflictsOf(err: unknown): BindingConflict[] | null {
  return err instanceof ServerApiError && err.code === 'model_in_use' && Array.isArray(err.conflicts)
    ? err.conflicts as BindingConflict[]
    : null;
}

interface AudioPreview {
  readonly audio: HTMLAudioElement;
  readonly controller: AbortController;
  // 参考音频直接读取 HTTP URL; TTS POST 响应才需要由前端创建临时地址.
  objectUrl: string | null;
}

interface STTReference {
  characterName: string;
  voiceName: string;
  promptText: string;
}

export function ProviderModelManager({ providerId, capability, iconKey, modelsDevId }: {
  providerId: string;
  capability: ModelCapability;
  iconKey?: string;
  modelsDevId?: string;
}): JSX.Element {
  const meta = CAPABILITY_META[capability];
  const [models, setModels]   = useState<ProviderModelRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [confirmModel, setConfirmModel] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch]   = useState('');
  const [testText, setTestText] = useState(DEFAULT_TEST_TEXT);
  const [testing, setTesting] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [playingReference, setPlayingReference] = useState(false);
  const previewRef = useRef<AudioPreview | null>(null);
  const loadRequest = useRef(0);

  const stopPreview = useCallback(() => {
    const preview = previewRef.current;
    if (!preview) return;
    // 先使旧试听失效, 再取消请求和媒体监听. 迟到的 play() 拒绝不能清理新试听.
    previewRef.current = null;
    preview.controller.abort();
    preview.audio.pause();
    preview.audio.removeAttribute('src');
    preview.audio.load();
    if (preview.objectUrl !== null) URL.revokeObjectURL(preview.objectUrl);
    setTesting(null);
    setPlayingReference(false);
  }, []);

  useEffect(() => {
    // main 返回 Chat 时只隐藏 Settings. 直接订阅导航变化, 在页面离开时结束试听.
    const unsubscribe = useMainNavigationStore.subscribe((state, previous) => {
      if (previous.activeView === MainView.Settings && state.activeView !== MainView.Settings) {
        stopPreview();
      }
    });
    return () => {
      unsubscribe();
      stopPreview();
    };
  }, [providerId, capability, stopPreview]);

  function startPreview(): AudioPreview {
    stopPreview();
    const preview: AudioPreview = {
      audio: new Audio(),
      controller: new AbortController(),
      objectUrl: null,
    };
    previewRef.current = preview;
    preview.audio.addEventListener('ended', () => {
      if (previewRef.current === preview) stopPreview();
    }, { signal: preview.controller.signal });
    preview.audio.addEventListener('error', () => {
      if (previewRef.current !== preview) return;
      stopPreview();
      showToast('播放失败: 音频读取或解码失败', { variant: 'danger' });
    }, { signal: preview.controller.signal });
    return preview;
  }

  const canRefresh = capability === 'llm' || capability === 'vision';

  const load = useCallback(async (): Promise<boolean> => {
    const request = ++loadRequest.current;
    setError(null);
    try {
      const rows = await providersApi.listModels(providerId);
      if (request !== loadRequest.current) return false;
      setModels(rows.filter((m) => m.capability === capability));
      return true;
    } catch (err) {
      if (request === loadRequest.current) setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      if (request === loadRequest.current) setLoading(false);
    }
  }, [providerId, capability]);

  useEffect(() => {
    // 切换供应商时清空旧列表. 同一列表的后台重读保留卡片和阅读位置.
    setLoading(true);
    setModels([]);
    void load();
    return () => {
      loadRequest.current += 1;
    };
  }, [load]);

  useEffect(() => subscribeSystemEvent(event => {
    if (event.type === 'provider_models_changed' && event.providerId === providerId) {
      void load();
    }
  }), [load, providerId]);

  /** 下载完整目录后只同步当前供应商和能力, 其余能力只重新读取已配置的模型. */
  async function refresh(): Promise<void> {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (canRefresh) {
        await providersApi.refreshModels(providerId, capability);
        if (await load()) showToast('模型目录已刷新并同步', { variant: 'success' });
      } else {
        await load();
      }
    } catch (err) {
      showToast(`刷新失败: ${err instanceof Error ? err.message : String(err)}`, { variant: 'danger' });
    } finally {
      window.setTimeout(() => setRefreshing(false), 200);
    }
  }

  async function add(input: Parameters<typeof buildModelInput>[0]): Promise<void> {
    const body = buildModelInput(input);
    if (!body) return;
    try {
      await providersApi.saveModel(providerId, body);
      await load();
      setAdding(false);
      showToast('已添加', { variant: 'success' });
    } catch (err) {
      showToast(`添加失败: ${err instanceof Error ? err.message : String(err)}`, { variant: 'danger' });
    }
  }

  /** 卡片点击 = 拨开关; 停用前先查本地绑定, 被绑直接弹窗(确认才发请求), 未被绑直接执行. */
  async function toggle(model: ProviderModelRecord): Promise<void> {
    if (model.enabled) {
      const conflicts = localConflicts(model.modelId);
      if (conflicts.length > 0) {
        setPendingConflict({ modelId: model.modelId, action: 'disable', conflicts });
        return;
      }
      try {
        await applyDisable(model);
      } catch (err) {
        const conflicts = conflictsOf(err);
        if (conflicts) { setPendingConflict({ modelId: model.modelId, action: 'disable', conflicts }); return; }
        showToast(`操作失败: ${err instanceof Error ? err.message : String(err)}`, { variant: 'danger' });
      }
      return;
    }
    try {
      const updated = await providersApi.setModelEnabled(providerId, model.modelId, capability, true);
      setModels((ms) => ms.map((m) => (m.modelId === model.modelId ? updated : m)));
    } catch (err) {
      showToast(`操作失败: ${err instanceof Error ? err.message : String(err)}`, { variant: 'danger' });
    }
  }

  async function applyDisable(model: ProviderModelRecord): Promise<void> {
    const updated = await providersApi.setModelEnabled(providerId, model.modelId, capability, false);
    setModels((ms) => ms.map((m) => (m.modelId === model.modelId ? updated : m)));
  }

  // 已绑定模型先确认解绑; 未绑定模型只确认删除.
  function askRemove(model: ProviderModelRecord): void {
    const conflicts = localConflicts(model.modelId);
    if (conflicts.length > 0) {
      setPendingConflict({ modelId: model.modelId, action: 'delete', conflicts });
      return;
    }
    setConfirmModel(model.modelId);
  }

  async function confirmRemove(): Promise<void> {
    if (!confirmModel) return;
    const modelId = confirmModel;
    setConfirmModel(null);
    try {
      await providersApi.deleteModel(providerId, modelId, capability);
      setModels((ms) => ms.filter((m) => m.modelId !== modelId));
    } catch (err) {
      const conflicts = conflictsOf(err);
      if (conflicts) { setPendingConflict({ modelId, action: 'delete', conflicts }); return; }
      showToast(`移除失败: ${err instanceof Error ? err.message : String(err)}`, { variant: 'danger' });
    }
  }

  // Provider, 能力和模型 ID 一起匹配, 避免同名模型误判成正在被使用.
  function localConflicts(modelId: string): BindingConflict[] {
    return Object.values(useProviderStore.getState().bindings)
      .filter((binding) => binding !== undefined
        && binding.providerId === providerId
        && binding.capability === capability
        && binding.modelId === modelId)
      .map((binding) => ({ module: binding.module, modelId: binding.modelId, capability: binding.capability }));
  }

  /** 冲突弹窗确认: 逐个解绑冲突模块, 然后重放原动作(禁用或删除). */
  async function resolveConflict(): Promise<void> {
    const pending = pendingConflict;
    if (!pending) return;
    setPendingConflict(null);
    try {
      for (const conflict of pending.conflicts) {
        await useProviderStore.getState().deleteBinding(conflict.module as never);
      }
      const model = models.find((m) => m.modelId === pending.modelId);
      if (pending.action === 'disable' && model) {
        await applyDisable(model);
      } else {
        await providersApi.deleteModel(providerId, pending.modelId, capability);
        setModels((ms) => ms.filter((m) => m.modelId !== pending.modelId));
      }
      showToast('已解绑并完成操作', { variant: 'success' });
    } catch (err) {
      showToast(`操作失败: ${err instanceof Error ? err.message : String(err)}`, { variant: 'danger' });
    }
  }

  // TTS 试听先 POST 生成音频, 再将响应交给播放器.
  async function handleTest(modelId: string): Promise<void> {
    const preview = startPreview();
    setTesting(modelId);
    try {
      const response = await providersApi.ttsPreview(providerId, modelId, testText, preview.controller.signal);
      if (preview.controller.signal.aborted) return;
      const blob = await response.blob();
      if (preview.controller.signal.aborted) return;
      preview.objectUrl = URL.createObjectURL(blob);
      preview.audio.src = preview.objectUrl;
      await preview.audio.play();
      if (preview.controller.signal.aborted) return;
      setTesting(null);
      showToast('正在播放测试声音', { variant: 'success' });
    } catch (err) {
      if (preview.controller.signal.aborted) return;
      stopPreview();
      showToast(`测试失败: ${err instanceof Error ? err.message : '未知错误'}`, { variant: 'danger' });
    }
  }

  const [sttReference, setSTTReference] = useState<STTReference | null>(null);
  const [sttTesting, setSTTTesting] = useState<string | null>(null);
  const [sttResult, setSTTResult] = useState<{ modelId: string; text: string; referenceText: string } | null>(null);

  useEffect(() => {
    if (capability !== 'stt') return;
    void (async () => {
      try {
        const character = await charactersApi.current();
        // STT 试听优先取主要参考音频, 没有主项时取第一条.
        const sample = character.voiceSamples.find((v) => v.isPrimary)
          ?? character.voiceSamples[0];
        setSTTReference(sample
          ? {
              characterName: character.name,
              voiceName: sample.name,
              promptText: sample.promptText,
            }
          : null);
      } catch {
        setSTTReference(null);
      }
    })();
  }, [capability]);

  /** 模型 STT 试听: 参考音频到该模型转写, 结果与参考文本对照展示. */
  async function handleSTTTest(modelId: string): Promise<void> {
    setSTTTesting(modelId);
    setSTTResult(null);
    try {
      const result = await providersApi.sttPreview(providerId, modelId);
      setSTTResult({ modelId, text: result.text, referenceText: result.referenceText });
    } catch (err) {
      showToast(`转写失败: ${err instanceof Error ? err.message : '未知错误'}`, { variant: 'danger' });
    } finally {
      setSTTTesting(null);
    }
  }

  async function playReference(): Promise<void> {
    if (!sttReference) return;
    if (previewRef.current) {
      stopPreview();
      return;
    }
    const preview = startPreview();
    setPlayingReference(true);
    try {
      const url = await charactersApi.voiceFileUrl(
        sttReference.characterName,
        sttReference.voiceName,
      );
      if (preview.controller.signal.aborted) return;
      preview.audio.src = url;
      await preview.audio.play();
    } catch (err) {
      if (preview.controller.signal.aborted) return;
      stopPreview();
      showToast(`播放失败: ${err instanceof Error ? err.message : '未知错误'}`, { variant: 'danger' });
    }
  }

  const filtered = search.trim()
    ? models.filter((m) => m.modelId.toLowerCase().includes(search.trim().toLowerCase()))
    : models;

  return (
    <div className="flex flex-col gap-3 mt-2">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-[var(--ema-text-primary)]">{meta.title}</h3>
          {meta.hint && (
            <p className="text-xs text-[var(--ema-text-tertiary)] mt-0.5">{meta.hint}</p>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          aria-label="刷新模型列表"
          onClick={() => void refresh()}
          disabled={refreshing || loading || (canRefresh && !modelsDevId)}
          loading={refreshing}
        >
          <span className="i-mdi:refresh text-base" aria-hidden />
        </Button>
      </div>

      {canRefresh && !modelsDevId && (
        <p className="text-xs text-[var(--ema-text-tertiary)]">
          未关联 models.dev 目录. 可以手动添加模型, 或在高级配置中填写 models.dev ID 后刷新.
        </p>
      )}

      {capability === 'llm' && (
        <div className="relative">
          <span className="i-mdi:magnify absolute left-3 top-1/2 -translate-y-1/2
                           text-[var(--ema-text-tertiary)] text-sm pointer-events-none" aria-hidden />
          <Input
            mono={false}
            className="pl-8"
            placeholder="搜索模型…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      {error && <Callout variant="danger">{error}</Callout>}
      {loading && <div className="flex justify-center py-6"><Spinner size="md" /></div>}

      {!loading && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {filtered.map((m) => (
            <ModelCard
              key={m.modelId}
              title={m.name ?? m.modelId}
              hint={m.name !== undefined && m.name !== m.modelId ? m.modelId : undefined}
              lines={linesOf(m)}
              chips={chipsOf(m)}
              enabled={m.enabled}
              onToggle={() => void toggle(m)}
              logo={iconKey}
              action={(
                <span className="flex items-center gap-0.5">
                  {capability === 'tts' && (
                    <IconButton
                      label="测试声音"
                      iconNode={
                        <span
                          className={testing === m.modelId
                            ? 'i-mdi:volume-high animate-pulse text-[var(--ema-primary)]'
                            : 'i-mdi:volume-high'}
                          aria-hidden
                        />
                      }
                      disabled={testing !== null}
                      variant="default"
                      size="sm"
                      type="button"
                      onClick={() => void handleTest(m.modelId)}
                    />
                  )}
                  {capability === 'stt' && (
                    <IconButton
                      label="测试转写"
                      iconNode={
                        <span
                          className={sttTesting === m.modelId
                            ? 'i-lucide:audio-lines animate-pulse text-[var(--ema-primary)]'
                            : 'i-lucide:audio-lines'}
                          aria-hidden
                        />
                      }
                      disabled={sttTesting !== null}
                      variant="default"
                      size="sm"
                      type="button"
                      onClick={() => void handleSTTTest(m.modelId)}
                    />
                  )}
                  <IconButton
                    label="移除模型"
                    icon="i-lucide:trash-2"
                    variant="default"
                    size="sm"
                    type="button"
                    onClick={() => askRemove(m)}
                  />
                </span>
              )}
            />
          ))}
          <AddDashedCard
            compact
            label="添加模型"
            onClick={() => setAdding(true)}
          />
        </div>
      )}

      {capability === 'tts' && (
        <div className="flex gap-2 mt-1">
          <Input
            mono={false}
            placeholder="测试文本"
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
          />
        </div>
      )}

      {capability === 'stt' && (
        <div className="flex flex-col gap-2 mt-4">
          <h3 className="text-base font-semibold text-[var(--ema-text-primary)]">参考音频</h3>
          <div className="rounded-lg border border-[var(--ema-border)] bg-[var(--ema-surface-1)] ema-card-decorate ema-card-decorate--grid px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--ema-text-secondary)]">
                  参考音频 · {sttReference ? `${sttReference.characterName} / ${sttReference.voiceName}` : '当前角色未配置'}
                </p>
                {sttReference && (
                  <p className="text-[11px] text-[var(--ema-text-tertiary)] mt-0.5 break-all">
                    参考文本：{sttReference.promptText}
                  </p>
                )}
              </div>
              {sttReference && (
                <IconButton
                  label={playingReference ? '终止播放' : '播放参考音频'}
                  iconNode={
                    <span
                      className={playingReference
                        ? 'i-ema:stop text-[var(--ema-danger)]'
                        : 'i-mdi:volume-high'}
                      aria-hidden
                    />
                  }
                  variant="default"
                  size="sm"
                  type="button"
                  onClick={() => void playReference()}
                />
              )}
            </div>
          </div>

          {sttResult && (
            <div className="rounded-lg border border-[var(--ema-info)]/40 bg-[var(--ema-info-muted)] px-3 py-2.5">
              <p className="text-xs font-medium text-[var(--ema-text-secondary)]">
                {sttResult.modelId} 转写结果
              </p>
              <p className="text-[11px] text-[var(--ema-text-tertiary)] mt-1 break-all">
                参考文本：{sttResult.referenceText}
              </p>
              <p className={`text-[11px] mt-0.5 break-all ${
                sttResult.text.trim() === sttResult.referenceText.trim()
                  ? 'text-[var(--ema-success)]'
                  : 'text-[var(--ema-warning-text)]'
              }`}>
                转写文本：{sttResult.text}
                {sttResult.text.trim() === sttResult.referenceText.trim() ? '（一致）' : '（不一致）'}
              </p>
            </div>
          )}
        </div>
      )}

      <Dialog
        open={adding}
        onOpenChange={(open) => { if (!open) setAdding(false); }}
        title={meta.addLabel}
      >
        <ManualAddModelForm
          meta={meta}
          capability={capability}
          existing={models.map((m) => m.modelId)}
          onAdd={add}
        />
      </Dialog>

      <ConfirmDialog
        open={!!confirmModel}
        message={confirmModel ? `从模型池移除 "${confirmModel}"?` : ''}
        confirmText="移除"
        onConfirm={() => void confirmRemove()}
        onCancel={() => setConfirmModel(null)}
      />

      <ConfirmDialog
        open={!!pendingConflict}
        message={pendingConflict
          ? `该模型已被 ${pendingConflict.conflicts.map((c) => 
            MODULE_LABELS[c.module] ?? c.module).join(', ')} 绑定, ${pendingConflict.action === 'disable' ? '禁用' : '删除'}将自动解除对这些模块的绑定。`
          : ''}
        confirmText={pendingConflict?.action === 'disable' ? '解绑并禁用' : '解绑并删除'}
        onConfirm={() => void resolveConflict()}
        onCancel={() => setPendingConflict(null)}
      />
    </div>
  );
}


function ManualAddModelForm({ meta, capability, existing, onAdd }: {
  meta: typeof CAPABILITY_META[ModelCapability];
  capability: ModelCapability;
  existing: string[];
  onAdd(input: Parameters<typeof buildModelInput>[0]): Promise<void>;
}): JSX.Element {
  const [query, setQuery]         = useState('');
  const [numeric, setNumeric]     = useState('');
  const [maxOutput, setMaxOutput] = useState('');
  const [reasoning, setReasoning] = useState(false);
  const [toolCall, setToolCall]   = useState(false);
  const [inputImage, setInputImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const withLLMParams = capability === 'llm' || capability === 'vision';

  async function add(): Promise<void> {
    const model = query.trim();
    if (!model) return;
    if (existing.includes(model)) { showToast('该模型已在列表中', { variant: 'warning' }); return; }
    let parsed: number | undefined;
    if (meta.numericField) {
      const n = parseInt(numeric, 10);
      if (!Number.isFinite(n) || n <= 0) {
        showToast(meta.numericField.invalid, { variant: 'danger' });
        return;
      }
      parsed = n;
    }
    const parsedMaxOutput = maxOutput.trim()
      ? parseInt(maxOutput, 10)
      : null;
    if (parsedMaxOutput !== null && (!Number.isFinite(parsedMaxOutput) || parsedMaxOutput <= 0)) {
      showToast('maxOutput 需为正整数', { variant: 'danger' });
      return;
    }
    setSubmitting(true);
    try {
      await onAdd({
        capability,
        modelId: model,
        numeric: parsed,
        maxOutput: parsedMaxOutput,
        reasoning: withLLMParams ? reasoning : null,
        toolCall: withLLMParams ? toolCall : null,
        inputImage: withLLMParams ? inputImage : null,
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="text-sm font-medium text-[var(--ema-text-secondary)]">模型 ID(必填)</div>
        <Input
          className="font-mono"
          placeholder={meta.idPlaceholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {meta.numericField && (
        <div className="flex flex-col gap-2">
          <div className="text-sm font-medium text-[var(--ema-text-secondary)]">{meta.numericField.label}(必填)</div>
          <Input
            type="number"
            className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            placeholder={meta.numericField.placeholder}
            value={numeric}
            onChange={(e) => setNumeric(e.target.value)}
          />
        </div>
      )}
      {withLLMParams && (
        <>
          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium text-[var(--ema-text-secondary)]">maxOutput(可空)</div>
            <Input
              type="number"
              className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              placeholder="最大输出 token 数"
              value={maxOutput}
              onChange={(e) => setMaxOutput(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-3">
            <Switch checked={reasoning} onCheckedChange={setReasoning} label="推理(支持 thinking)" showLabel />
            <Switch checked={toolCall} onCheckedChange={setToolCall} label="工具调用" showLabel />
            <Switch checked={inputImage} onCheckedChange={setInputImage} label="图片输入" showLabel />
          </div>
        </>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button variant="primary" size="sm" loading={submitting} disabled={submitting || !query.trim()} onClick={() => void add()}>
          确认
        </Button>
      </div>
    </div>
  );
}
