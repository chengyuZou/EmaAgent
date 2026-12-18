import { useEffect, useMemo, useState, type JSX } from 'react';
import { witchTrialCharacterNames } from '@ema-agent/narrative/isWitchTrialCharacter';
import {
  Tooltip,
  Button, CursorFloating, Dialog, IconButton, Input, ScrollArea, SearchField, Skeleton,
} from '@ema-agent/ui';
import { ServerApiError } from '../../api/client.js';
import {
  charactersApi,
  type CharacterSummary,
  type CharacterCreateInput,
} from '../../api/characters.js';
import { useCharacterStore } from '../../stores/character.js';
import { ServerImage } from '../../lib/images/server-image.js';
import { showToast } from '../../lib/notifications/toast.js';
import { PageHeader } from '../shared/page-header.js';

export function CharacterGridPage({ onOpen }: { onOpen(name: string): void }): JSX.Element {
  const characters = useCharacterStore(s => s.characters);
  const activeName = useCharacterStore(s => s.activeName);
  const loading = useCharacterStore(s => s.loading);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [namesOpen, setNamesOpen] = useState(false);

  useEffect(() => {
    void useCharacterStore.getState().load();
  }, []);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return characters;
    return characters.filter(c =>
      c.name.toLowerCase().includes(keyword)
      || (c.displayName ?? '').toLowerCase().includes(keyword),
    );
  }, [characters, search]);

  // 是否允许切换由 Server 按当前角色的 Turn 和语音生成状态判断.
  async function handleActivate(name: string): Promise<void> {
    try {
      await useCharacterStore.getState().activate(name);
      showToast('已切换角色', { variant: 'success' });
    } catch (error) {
      if (error instanceof ServerApiError && error.code === 'character_work_running') {
        showToast('当前角色有正在执行的任务,请先停止或等其结束后再切换', { variant: 'warning' });
        return;
      }
      showToast(error instanceof Error ? `切换失败:${error.message}` : '切换失败', { variant: 'danger' });
    }
  }

  const [pendingDelete, setPendingDelete] = useState<CharacterSummary | null>(null);

  // 删除同样由 Server 检查角色是否仍在使用, Relationship Memory 单独保留.
  async function confirmDelete(): Promise<void> {
    const character = pendingDelete;
    if (!character) return;
    setPendingDelete(null);
    try {
      await useCharacterStore.getState().remove(character.name);
      showToast(`已删除 ${character.displayName ?? character.name}`, { variant: 'success' });
    } catch (error) {
      if (error instanceof ServerApiError && error.code === 'character_work_running') {
        showToast('当前角色有正在执行的任务,请先停止或等其结束后再删除', { variant: 'warning' });
        return;
      }
      showToast(error instanceof Error ? `删除失败:${error.message}` : '删除失败', { variant: 'danger' });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-5 pt-5 md:px-8 md:pt-6">
        <PageHeader
          title="角色卡"
          description="管理角色身份及其舞台资源"
          action={(
            <SearchField
              value={search}
              onChange={setSearch}
              placeholder="搜索角色..."
              aria-label="搜索角色"
              className="h-9 w-64"
            />
          )}
        />
        <p className="mt-2 text-xs text-[var(--ema-text-tertiary)]">
          不在
          <Button
            variant="ghost"
            size="sm"
            className="mx-0.5 h-auto rounded-sm border-0 px-0 py-0 align-baseline font-normal text-[var(--ema-primary-text)] underline decoration-[var(--ema-primary)]/40 underline-offset-4 hover:decoration-[var(--ema-primary)]"
            aria-haspopup="dialog"
            onClick={() => setNamesOpen(true)}
          >
            魔法少女的魔女审判角色全名名单
          </Button>
          中的角色不会提供 NarrativeSearch, 避免引入无关剧情造成 OOC. 不会改变你的工具开关.
        </p>
      </div>

      <ScrollArea
        scrollbar="always"
        className="min-h-0 flex-1"
        viewportClassName="px-5 pb-5 md:px-8"
      >
        {loading && characters.length === 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4 pr-1">
            {[0, 1, 2].map(i => <Skeleton key={i} className="h-64 rounded-xl" />)}
          </div>
        )}
        {!loading && filtered.length === 0 && (
          <p className="text-xs text-[var(--ema-text-tertiary)] text-center py-10">
            {search ? '没有匹配的角色' : '还没有角色'}
          </p>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4 pr-1">
          {filtered.map((character, index) => (
            <CharacterCard
              key={character.name}
              character={character}
              index={index}
              isActive={character.name === activeName}
              canDelete={characters.length > 1}
              onOpen={() => onOpen(character.name)}
              onActivate={() => void handleActivate(character.name)}
              onDelete={() => setPendingDelete(character)}
            />
          ))}
          <button
            type="button"
            className="ema-stagger-in flex min-h-64 flex-col items-center justify-center gap-2 rounded-xl
              border border-dashed border-[var(--ema-border-strong)] text-[var(--ema-text-tertiary)]
              transition-colors hover:border-[var(--ema-primary)] hover:text-[var(--ema-text-primary)]"
            style={{ '--stagger-i': filtered.length } as React.CSSProperties}
            onClick={() => setCreateOpen(true)}
          >
            <span className="i-mdi:plus text-3xl" aria-hidden />
            <span className="text-sm">新建角色卡</span>
            <span className="text-[11px]">从名称和人设开始创建</span>
          </button>
        </div>
      </ScrollArea>

      <CreateCharacterDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={onOpen} />

      <Dialog
        open={namesOpen}
        onOpenChange={setNamesOpen}
        title="剧情角色全名名单"
        description="按角色的永久 name 匹配, 不使用显示昵称. 下表中的完整姓名均可识别."
        widthClass="max-w-3xl"
      >
        <div className="max-h-[60vh] overflow-auto rounded-lg border border-[var(--ema-border)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="sticky top-0 bg-[var(--ema-surface-4)] text-[var(--ema-text-secondary)]">
              <tr>
                <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">角色全名</th>
                <th scope="col" className="px-4 py-3 font-medium">其他可识别全名</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ema-border)]">
              {witchTrialCharacterNames.map(([name, ...aliases]) => (
                <tr key={name} className="transition-colors hover:bg-[var(--ema-surface-2)]">
                  <th scope="row" className="whitespace-nowrap px-4 py-3 align-top font-medium">{name}</th>
                  <td className="px-4 py-3 leading-relaxed text-[var(--ema-text-secondary)]">{aliases.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Dialog>

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={open => { if (!open) setPendingDelete(null); }}
        title={`删除角色「${pendingDelete?.displayName ?? pendingDelete?.name ?? ''}」`}
        description="永久删除角色及其全部资源(Live2D/插图/参考音频)。Relationship Memory 不随之删除。"
        widthClass="max-w-md"
      >
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={() => setPendingDelete(null)}>取消</Button>
          <Button variant="danger" onClick={() => void confirmDelete()}>永久删除</Button>
        </div>
      </Dialog>
    </div>
  );
}


function CharacterCard({
  character, index, isActive, canDelete, onOpen, onActivate, onDelete,
}: {
  character: CharacterSummary;
  index: number;
  isActive: boolean;
  canDelete: boolean;
  onOpen(): void;
  onActivate(): void;
  onDelete(): void;
}): JSX.Element {
  return (
    <div className="ema-stagger-in" style={{ '--stagger-i': index } as React.CSSProperties}>
      <CursorFloating
        className="ema-material-card group relative cursor-pointer overflow-hidden rounded-xl border
          border-[var(--ema-border)] bg-[var(--ema-surface-2)] shadow-[var(--ema-shadow-1)]
          hover:border-[var(--ema-primary)]/30 hover:shadow-[var(--ema-shadow-soft)]"
        onClick={onOpen}
      >
      <Tooltip content={isActive ? '当前角色' : '设为当前角色'}>
        <button
          type="button"
          className={`absolute left-2 top-2 z-10 h-3.5 w-3.5 rounded-full border-2 transition-all
            ${isActive
              ? 'border-[var(--ema-success)] bg-[var(--ema-success)] shadow-[var(--ema-shadow-1)]'
              : 'border-[var(--ema-border-strong)] bg-[var(--ema-surface-2)] hover:border-[var(--ema-text-secondary)]'}`}
          aria-label={isActive ? '当前角色' : '设为当前角色'}
          onClick={event => {
            event.stopPropagation();
            if (!isActive) onActivate();
          }}
        />
      </Tooltip>
      {canDelete && (
        <div
          className="absolute right-2 top-2 z-10 opacity-0 transition-opacity group-hover:opacity-100"
          onClick={event => event.stopPropagation()}
        >
          <IconButton
            icon="i-solar:trash-bin-trash-bold-duotone"
            label={`删除 ${character.displayName ?? character.name}`}
            size="sm"
            onClick={onDelete}
          />
        </div>
      )}
      <CharacterCover character={character} />
      <div className="px-3 py-2.5">
        <p className="truncate text-sm font-semibold text-[var(--ema-text-primary)]">
          {character.name}{character.displayName ? ` (${character.displayName})` : ''}
        </p>
        {character.description && (
          <p className="mt-0.5 truncate text-[11px] text-[var(--ema-text-tertiary)]">{character.description}</p>
        )}
        <div className="mt-1.5 flex gap-2.5 text-[10px] text-[var(--ema-text-tertiary)]">
          {character.live2dCount > 0 && <span>Live2D {character.live2dCount}</span>}
          {character.illustrationCount > 0 && <span>插图 {character.illustrationCount}</span>}
          <span>音频 {character.voiceSampleCount}</span>
        </div>
      </div>
      </CursorFloating>
    </div>
  );
}

/** 封面=当前舞台资源的真图:live2d→主模型 preview.png,illustration→主立绘,blank→素底 */
function CharacterCover({ character }: { character: CharacterSummary }): JSX.Element {
  if (character.stageKind === 'live2d') {
    if (character.coverResourceName) {
      return (
        <ServerImage
          path={charactersApi.live2dPreviewUrl(character.name, character.coverResourceName)}
          alt={character.name}
          className="aspect-[3/4] w-full object-cover"
          contentUpdatedAt={character.updatedAt}
        />
      );
    }
  }
  if (character.stageKind === 'illustration') {
    if (character.coverResourceName) {
      return (
        <ServerImage
          path={charactersApi.illustrationFileUrl(character.name, character.coverResourceName)}
          alt={character.name}
          className="aspect-[3/4] w-full object-cover"
        />
      );
    }
  }
  return (
    <div className="flex aspect-[3/4] w-full items-center justify-center bg-[var(--ema-surface-3)]">
    </div>
  );
}


function CreateCharacterDialog({
  open, onOpenChange, onCreated,
}: {
  open: boolean;
  onOpenChange(v: boolean): void;
  onCreated(name: string): void;
}): JSX.Element {
  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [personaPrompt, setPersonaPrompt] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleCreate(): Promise<void> {
    if (!name.trim() || !personaPrompt.trim()) return;
    setSaving(true);
    try {
      const input: CharacterCreateInput = {
        name: name.trim(),
        personaPrompt: personaPrompt.trim(),
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      };
      const character = await useCharacterStore.getState().create(input);
      showToast('角色已创建', { variant: 'success' });
      setName(''); setDisplayName(''); setDescription(''); setPersonaPrompt('');
      onOpenChange(false);
      onCreated(character.name);
    } catch (error) {
      showToast(error instanceof Error ? `创建失败:${error.message}` : '创建失败', { variant: 'danger' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="新建角色卡"
      description="name 是创建后不可修改的永久身份,也是角色目录名。"
      widthClass="max-w-4xl"
    >
      <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-[var(--ema-text-secondary)]">
          name(永久身份)
          <Input
            mono={false}
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="角色全名"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--ema-text-secondary)]">
          展示名(可空)
          <Input
            mono={false}
            value={displayName}
            onChange={e => setDisplayName(e.target.value)}
            placeholder="角色展示名"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--ema-text-secondary)] sm:col-span-2">
          描述(可空)
          <Input
            mono={false}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="一句话人设"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--ema-text-secondary)] sm:col-span-2">
          Persona Prompt
          <textarea
            className="min-h-72 w-full resize-y rounded-lg border border-[var(--ema-border)]
              bg-[var(--ema-surface-1)] px-3 py-2 text-sm text-[var(--ema-text-primary)]
              focus:outline-none focus:border-[var(--ema-primary)]"
            value={personaPrompt}
            onChange={e => setPersonaPrompt(e.target.value)}
            placeholder="角色人设提示词 提示词的质量直接影响角色的行为和表现"
          />
        </label>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!name.trim() || !personaPrompt.trim()}
            onClick={() => void handleCreate()}
          >
            创建
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
