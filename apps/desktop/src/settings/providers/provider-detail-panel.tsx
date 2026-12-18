import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import {
  Button,
  Callout,
  ConfirmDialog,
  Dialog,
  Field,
  IconButton,
  Input,
  Select,
  resolveProviderIconClass,
} from '@ema-agent/ui';
import { useProviderStore } from '../../stores/provider.js';
import {
  PROTOCOL_LABELS,
  providersApi,
  type ModelCapability,
  type ProviderDetail,
} from '../../api/providers.js';
import { PROTOCOLS, PROVIDER_LIMITS, isProtocolForCapability, type Protocol } from '@ema-agent/providers/types';
import { showToast } from '../../lib/notifications/toast.js';
import { ProviderModelManager } from './provider-model-manager.js';

export interface ProviderDetailPanelProps {
  provider:   ProviderDetail;
  capability: ModelCapability;
}

// TTS/STT 通过生成试听和参考音频转写验证, 不使用通用 Ping 按钮.
const PROBEABLE: ReadonlySet<ModelCapability> = new Set(['llm', 'embed', 'rerank', 'vision']);

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function ProviderDetailPanel({
  provider, capability,
}: ProviderDetailPanelProps): JSX.Element {
  /** null = 未触碰(显示现有 key); '' = 用户删光(视为删除 key); 非空 = 新 key 草稿. */
  const [apiKey,       setApiKey]       = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [probing,      setProbing]      = useState(false);
  const [fieldBusy,    setFieldBusy]    = useState(false);

  const capabilityRow = provider.capabilities.find((c) => c.capability === capability);
  const requiresCredentials = provider.authType === 'bearer';
  const [eyeOpen, setEyeOpen] = useState(false);

  const activeProtocol = capabilityRow?.activeProtocol ?? '';
  const activeBaseUrl = capabilityRow?.protocols.find((p) => p.protocol === activeProtocol)?.baseUrl ?? '';
  const [baseUrl, setBaseUrl] = useState(activeBaseUrl);
  const [modelsDevId, setModelsDevId] = useState(capabilityRow?.modelsDevId ?? '');
  const usesCatalog = capability === 'llm' || capability === 'vision';
  const probeRequest = useRef(0);

  const health = provider.health.find((h) => h.capability === capability);
  const [probeOk,    setProbeOk]    = useState<boolean | null>(
    health && health.status !== 'unknown' ? health.status === 'ok' : null,
  );
  const [probeMsg, setProbeMsg] = useState<string | null>(health?.lastError ?? null);

  useEffect(() => {
    setBaseUrl(activeBaseUrl);
    setApiKey(null);
    setProbing(false);
    probeRequest.current += 1;
    return () => {
      probeRequest.current += 1;
    };
  }, [provider.id, provider.keyValue, capability, activeProtocol, activeBaseUrl]);

  useEffect(() => {
    setModelsDevId(capabilityRow?.modelsDevId ?? '');
  }, [provider.id, capability, capabilityRow?.modelsDevId]);

  useEffect(() => {
    setProbeOk(health && health.status !== 'unknown' ? health.status === 'ok' : null);
    setProbeMsg(health?.lastError ?? null);
  }, [provider.id, capability, health?.status, health?.lastError, health?.lastProbedAt]);

  async function commitModelsDevId(): Promise<void> {
    const value = modelsDevId.trim();
    if (fieldBusy || value === (capabilityRow?.modelsDevId ?? '')) return;
    setFieldBusy(true);
    try {
      await providersApi.patch(provider.id, {
        capability: { capability, modelsDevId: value || null },
      });
      await useProviderStore.getState().refreshProviders();
      showToast('目录关联已更新, 已有模型和绑定保持不变', { variant: 'success' });
    } catch (error) {
      showToast(`保存失败: ${error instanceof Error ? error.message : String(error)}`, { variant: 'danger' });
      setModelsDevId(capabilityRow?.modelsDevId ?? '');
    } finally {
      setFieldBusy(false);
    }
  }

  /** API Key 三态提交: 删光 = 删除 key(key: null); 新值 = 替换; 同值/未触碰 = 不写. */
  async function commitApiKey(): Promise<void> {
    if (apiKey === null || fieldBusy) return;
    const value = apiKey.trim();
    if (value === '') {
      if (provider.keyValue === undefined) { setApiKey(null); return; }
      setFieldBusy(true);
      try {
        await providersApi.patch(provider.id, { key: null });
        await useProviderStore.getState().refreshProviders();
        setApiKey(null);
        showToast('密钥已删除', { variant: 'success' });
      } catch (err) {
        showToast(`删除失败: ${err instanceof Error ? err.message : 'Unknown'}`, { variant: 'danger' });
      } finally {
        setFieldBusy(false);
      }
      return;
    }
    if (value === provider.keyValue) { setApiKey(null); return; }
    setFieldBusy(true);
    try {
      await providersApi.patch(provider.id, { key: value });
      await useProviderStore.getState().refreshProviders();
      setApiKey(null);
      showToast('密钥已更新', { variant: 'success' });
    } catch (err) {
      showToast(`保存失败: ${err instanceof Error ? err.message : 'Unknown'}`, { variant: 'danger' });
    } finally {
      setFieldBusy(false);
    }
  }

  /** Base URL: 仅当前激活档的地址; 非法地址不提交并提示. */
  async function commitBaseUrl(): Promise<void> {
    const value = baseUrl.trim();
    if (fieldBusy || !activeProtocol || value === activeBaseUrl) return;
    if (!isHttpUrl(value)) {
      showToast('Base URL 必须是 http/https 地址', { variant: 'warning' });
      setBaseUrl(activeBaseUrl);
      return;
    }
    setFieldBusy(true);
    try {
      await providersApi.patch(provider.id, {
        capability: { capability, protocol: activeProtocol as Protocol, baseUrl: value, active: true },
      });
      await useProviderStore.getState().refreshProviders();
      showToast('已更新', { variant: 'success' });
    } catch (err) {
      showToast(`保存失败: ${err instanceof Error ? err.message : 'Unknown'}`, { variant: 'danger' });
      setBaseUrl(activeBaseUrl);
    } finally {
      setFieldBusy(false);
    }
  }

  function handleFieldKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  }

  // 输入框收到的是完整密钥; password 只遮蔽显示, 不是脱敏后的占位值.
  const displayedKey = apiKey ?? (provider.keyValue ?? '');

  /** LLM/Vision 连接验证成功后刷新当前模型范围, 目录失败不改变连接验证结果. */
  async function handleProbe(): Promise<void> {
    if (!PROBEABLE.has(capability) || probing) return;
    const request = ++probeRequest.current;
    setProbing(true);
    try {
      const result = await providersApi.probe(
        provider.id,
        capability as 'llm' | 'embed' | 'rerank' | 'vision',
      );
      if (request !== probeRequest.current) return;
      setProbeOk(result.ok);
      setProbeMsg(result.ok ? null : result.error);
      if (result.ok && usesCatalog && capabilityRow?.modelsDevId) {
        try {
          await providersApi.refreshModels(provider.id, capability as 'llm' | 'vision');
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          showToast(`连接验证成功, 但模型目录刷新失败: ${message}`, { variant: 'warning' });
        }
      }
    } catch (err) {
      if (request !== probeRequest.current) return;
      setProbeOk(false);
      setProbeMsg('探测失败' + (err instanceof Error ? `: ${err.message}` : ''));
    } finally {
      if (request === probeRequest.current) setProbing(false);
    }
  }


  const [protocolBusy, setProtocolBusy] = useState(false);
  const [removingProtocol, setRemovingProtocol] = useState<string | null>(null);
  const [addingProtocol, setAddingProtocol] = useState(false);
  const [newProtocol, setNewProtocol] = useState('');
  const [newBaseUrl, setNewBaseUrl] = useState('');

  function slotUrl(proto: string): string {
    return capabilityRow?.protocols.find((p) => p.protocol === proto)?.baseUrl ?? '';
  }

  async function activateProtocol(proto: string): Promise<void> {
    if (protocolBusy || proto === activeProtocol) return;
    setProtocolBusy(true);
    try {
      await providersApi.patch(provider.id, {
        capability: { capability, protocol: proto as Protocol, baseUrl: slotUrl(proto), active: true },
      });
      setBaseUrl(slotUrl(proto));
      await useProviderStore.getState().refreshProviders();
    } catch (err) {
      showToast(`切换失败: ${err instanceof Error ? err.message : 'Unknown'}`, { variant: 'danger' });
    } finally {
      setProtocolBusy(false);
    }
  }

  async function removeProtocol(proto: string): Promise<void> {
    setRemovingProtocol(null);
    setProtocolBusy(true);
    try {
      await providersApi.patch(provider.id, {
        capability: { capability, removedProtocols: [proto as Protocol] },
      });
      await useProviderStore.getState().refreshProviders();
    } catch (err) {
      showToast(`删除失败: ${err instanceof Error ? err.message : 'Unknown'}`, { variant: 'danger' });
    } finally {
      setProtocolBusy(false);
    }
  }

  /** 可新增的档: 词表 ∩ 该能力支持 ∩ 该 Provider 未存档. */
  const addableProtocols = PROTOCOLS.filter(
    (proto) => isProtocolForCapability(capability, proto)
      && !(capabilityRow?.protocols.some((entry) => entry.protocol === proto) ?? false),
  );

  async function addProtocol(): Promise<void> {
    if (!newProtocol || !newBaseUrl.trim() || protocolBusy) return;
    if (!isHttpUrl(newBaseUrl.trim())) {
      showToast('Base URL 必须是 http/https 地址', { variant: 'warning' });
      return;
    }
    setProtocolBusy(true);
    try {
      await providersApi.patch(provider.id, {
        capability: { capability, protocol: newProtocol as Protocol, baseUrl: newBaseUrl.trim() },
      });
      await useProviderStore.getState().refreshProviders();
      setAddingProtocol(false);
      setNewProtocol('');
      setNewBaseUrl('');
      showToast('已添加协议档', { variant: 'success' });
    } catch (err) {
      showToast(`添加失败: ${err instanceof Error ? err.message : 'Unknown'}`, { variant: 'danger' });
    } finally {
      setProtocolBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-8 pb-6">

      <section className="flex flex-col gap-6 max-w-lg">
        <div>
          <h2 className="text-2xl text-[var(--ema-text-primary)]">基础配置</h2>
          <p className="text-sm text-[var(--ema-text-tertiary)] mt-0.5">每项修改失焦即生效，无需保存</p>
        </div>

        {requiresCredentials && <div className="flex flex-col gap-2">
          <div>
            <div className="text-sm font-medium text-[var(--ema-text-secondary)]">API 密钥</div>
            <div className="text-xs text-[var(--ema-text-tertiary)] mt-0.5">
              API Key for {provider.name}
            </div>
          </div>
          <div className="relative">
            <Input
              type={eyeOpen ? 'text' : 'password'}
              placeholder="sk-..."
              value={displayedKey}
              onChange={(e) => setApiKey(e.target.value)}
              onBlur={() => void commitApiKey()}
              onKeyDown={handleFieldKeyDown}
              autoComplete="off"
              maxLength={PROVIDER_LIMITS.apiKeyChars}
              className="pr-10"
            />
            <IconButton
              label={eyeOpen ? '隐藏密钥' : '显示密钥'}
              icon={eyeOpen ? 'i-lucide:eye' : 'i-lucide:eye-off'}
              size="sm"
              type="button"
              tabIndex={-1}
              className="absolute right-1.5 top-1/2 -translate-y-1/2"
              onClick={() => setEyeOpen((v) => !v)}
            />
          </div>
        </div>}
      </section>

      <section className="flex flex-col gap-4 max-w-lg">
        <button
          type="button"
          className="flex items-center gap-1.5 text-left outline-none group"
          onClick={() => setAdvancedOpen((v) => !v)}
        >
          <h2 className="text-2xl text-[var(--ema-text-primary)] group-hover:text-[var(--ema-text-secondary)] transition-colors duration-[var(--ema-duration-base)]">
            高级配置
          </h2>
          <span
            className="i-solar:alt-arrow-down-linear text-[var(--ema-text-tertiary)] group-hover:text-[var(--ema-text-secondary)] transition-transform duration-[var(--ema-duration-base)]"
            style={{ transform: advancedOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
            aria-hidden
          />
        </button>

        <div className="ema-collapsible" style={{ gridTemplateRows: advancedOpen ? '1fr' : '0fr', opacity: advancedOpen ? 1 : 0 }}>
          <div className="overflow-hidden min-h-0 flex flex-col gap-4 mt-1">
            {/* 协议档: 当前档下拉切换; 垃圾桶删除当前档(剩一档禁删); ＋新增弹窗. */}
            <div className="flex flex-col gap-2">
              <div className="text-sm font-medium text-[var(--ema-text-secondary)]">协议</div>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <Select
                    value={activeProtocol}
                    onChange={(proto) => void activateProtocol(proto)}
                    options={(capabilityRow?.protocols ?? []).map((slot) => ({
                      value: slot.protocol,
                      label: PROTOCOL_LABELS[slot.protocol] ?? slot.protocol,
                    }))}
                  />
                </div>
                {(capabilityRow?.protocols.length ?? 0) > 1 && (
                  <IconButton
                    label="删除当前协议档"
                    icon="i-lucide:trash-2"
                    variant="default"
                    size="sm"
                    type="button"
                    disabled={protocolBusy}
                    onClick={() => setRemovingProtocol(activeProtocol)}
                  />
                )}
                {addableProtocols.length > 0 && (
                  <IconButton
                    label="增加新协议"
                    icon="i-solar:add-circle-bold-duotone"
                    variant="default"
                    size="sm"
                    type="button"
                    disabled={protocolBusy}
                    onClick={() => setAddingProtocol(true)}
                  />
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div>
                <div className="text-sm font-medium text-[var(--ema-text-secondary)]">Base URL</div>
                <div className="text-xs text-[var(--ema-text-tertiary)] mt-0.5">API 根地址(如 https://api.deepseek.com, 不带 /embeddings 等路径；失焦即生效)</div>
              </div>
              <Input
                placeholder={activeBaseUrl || 'https://...'}
                value={baseUrl}
                maxLength={PROVIDER_LIMITS.baseUrlChars}
                onChange={(e) => setBaseUrl(e.target.value)}
                onBlur={() => void commitBaseUrl()}
                onKeyDown={handleFieldKeyDown}
              />
            </div>
            {usesCatalog && (
              <Field
                label="models.dev ID (可空)"
                description="目录关联独立于 API 地址. 清空后仅手动添加模型, 已有模型和绑定不会删除."
              >
                <Input
                  placeholder="siliconflow-cn"
                  value={modelsDevId}
                  maxLength={PROVIDER_LIMITS.idChars}
                  onChange={(e) => setModelsDevId(e.target.value)}
                  onBlur={() => void commitModelsDevId()}
                  onKeyDown={handleFieldKeyDown}
                />
              </Field>
            )}
          </div>
        </div>
      </section>

      {probeOk === false && probeMsg && (
        <div className="flex items-center justify-between gap-3 rounded-lg
                        bg-[var(--ema-danger-muted)] border border-[var(--ema-danger)]
                        px-3 py-2 text-sm text-[var(--ema-danger-text)] max-w-lg">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <span className="i-solar:danger-circle-linear shrink-0 mt-0.5" aria-hidden />
            <span className="break-all whitespace-pre-wrap min-w-0">{probeMsg}</span>
          </div>
          {PROBEABLE.has(capability) && (
            <Button
              variant="danger"
              size="sm"
              loading={probing}
              disabled={probing}
              type="button"
              className="shrink-0"
              onClick={() => void handleProbe()}
            >
              Ping API
            </Button>
          )}
        </div>
      )}
      {probeOk !== false && (
        <Callout variant="info" className="max-w-lg">
          <div className="flex items-center justify-between">
            <span>{probeOk === true ? '连接探活通过' : '尚未验证当前连接'}</span>
            {PROBEABLE.has(capability) && (
              <Button
                variant="ghost"
                size="sm"
                loading={probing}
                disabled={probing}
                type="button"
                onClick={() => void handleProbe()}
              >
                Ping API
              </Button>
            )}
          </div>
        </Callout>
      )}

      {capability === 'vision' && (
        <p className="text-xs text-[var(--ema-text-tertiary)] max-w-lg">
          Ping 只检查文本请求连通性. 图片识别还需要启用支持图片输入的模型, 并在模型绑定中绑定 Vision.
        </p>
      )}

      <div className="border-t border-[var(--ema-border)]" />
      <ProviderModelManager
        providerId={provider.id}
        capability={capability}
        iconKey={resolveProviderIconClass(provider.iconId)}
        modelsDevId={capabilityRow?.modelsDevId}
      />

      <ConfirmDialog
        open={removingProtocol !== null}
        message={removingProtocol
          ? `确定删除 "${PROTOCOL_LABELS[removingProtocol] ?? removingProtocol}" 协议档吗?`
          : ''}
        confirmText="删除"
        onConfirm={() => { if (removingProtocol) void removeProtocol(removingProtocol); }}
        onCancel={() => setRemovingProtocol(null)}
      />

      {/* 增加新协议档: 只允许词表内, 该能力支持且该 Provider 未存档的协议. */}
      <Dialog
        open={addingProtocol}
        onOpenChange={(open) => { if (!open) { setAddingProtocol(false); setNewProtocol(''); setNewBaseUrl(''); } }}
        title="增加新协议"
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium text-[var(--ema-text-secondary)]">协议</div>
            <Select
              value={newProtocol}
              onChange={setNewProtocol}
              placeholder="选择协议"
              options={addableProtocols.map((proto) => ({
                value: proto,
                label: PROTOCOL_LABELS[proto] ?? proto,
              }))}
            />
          </div>
          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium text-[var(--ema-text-secondary)]">Base URL(必填)</div>
            <Input
              placeholder="https://..."
              value={newBaseUrl}
              maxLength={PROVIDER_LIMITS.baseUrlChars}
              onChange={(e) => setNewBaseUrl(e.target.value)}
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAddingProtocol(false)}>取消</Button>
            <Button
              variant="primary"
              size="sm"
              loading={protocolBusy}
              disabled={!newProtocol || !newBaseUrl.trim() || protocolBusy}
              onClick={() => void addProtocol()}
            >
              确认
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
