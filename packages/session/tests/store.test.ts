import { describe, it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { Database, TurnsRepo } from '@ema-agent/storage';
import { DEFAULT_SESSION_TITLE, SessionStore } from '../src/store.js';
import type { SessionEvent } from '../src/events.js';

async function makeStore(onChanged?: (event: SessionEvent) => void) {
  const db = new Database({ memory: true, kind: 'data' });
  await db.migrate();
  return { store: new SessionStore({ db, onChanged }), db };
}

let turnSeq = 0;
/** 消息夹具需要的 Turn 行;Turn 生命周期本身由 TurnStore 的测试覆盖. */
function insertTurnFixture(db: Database, sessionId: string): string {
  const turnId = `turn-${++turnSeq}`;
  new TurnsRepo(db.sqlite).insert({
    id: turnId,
    sessionId,
    triggerType: 'userMessage',
    ttsEnabled: false,
    createdAt: turnSeq,
  });
  return turnId;
}

describe('SessionStore 变更事件的会话身份', () => {
  it('会话的写入与删除携带对应 ID, Fork 携带新会话 ID', async () => {
    const events: SessionEvent[] = [];
    const { store, db } = await makeStore(event => events.push(event));
    const session = store.createSession({ cwd: os.tmpdir() });
    const operations = [
      () => store.setViewedAt(session.id),
      () => store.updateTitleIfDefault(session.id, '自动标题'),
      () => store.updateTitle(session.id, '手动标题'),
      () => store.patchSession(session.id, { ttsEnabled: true }),
      () => store.pinSession(session.id),
      () => store.unpinSession(session.id),
      () => store.archiveSession(session.id),
      () => store.unarchiveSession(session.id),
    ];
    expect(events.pop()).toEqual({ type: 'session_list_changed', sessionId: session.id });
    for (const operation of operations) {
      operation();
      expect(events.pop()).toEqual({ type: 'session_list_changed', sessionId: session.id });
    }
    const project = store.createProject('项目', [os.tmpdir()]);
    expect(events.pop()).toEqual({ type: 'session_list_changed' });
    store.assignSessionToProject(session.id, project.id);
    expect(events.pop()).toEqual({ type: 'session_list_changed', sessionId: session.id });
    store.removeSessionFromProject(session.id);
    expect(events.pop()).toEqual({ type: 'session_list_changed', sessionId: session.id });
    store.moveSessionInSidebar({
      sessionId: session.id,
      destination: { section: 'recent' },
      beforeSessionId: null,
    });
    expect(events.pop()).toEqual({ type: 'session_list_changed', sessionId: session.id });
    const fork = store.forkSession(session.id);
    expect(events.pop()).toEqual({ type: 'session_list_changed', sessionId: fork.sessionId });
    store.deleteSession(session.id);
    expect(events.pop()).toEqual({ type: 'session_list_changed', sessionId: session.id });
    expect(events.pop()).toEqual({ type: 'sessions_deleted', sessionIds: [session.id] });
    db.close();
  });

  it('单个 Session 的 SQL 删除提交后, 文件清理失败也通知前端清理', async () => {
    const { db } = await makeStore();
    const events: SessionEvent[] = [];
    const store = new SessionStore({
      db,
      onSessionRemoved: () => { throw new Error('fixture cleanup failed'); },
      onChanged: event => events.push(event),
    });
    const session = store.createSession({ cwd: os.tmpdir() });
    events.length = 0;

    expect(() => store.deleteSession(session.id)).toThrow('fixture cleanup failed');
    expect(store.sessionExists(session.id)).toBe(false);
    expect(events).toEqual([
      { type: 'sessions_deleted', sessionIds: [session.id] },
      { type: 'session_list_changed', sessionId: session.id },
    ]);
    db.close();
  });

  it('项目变化不冒充单个会话, 自动改名条件不成立时不发事件', async () => {
    const events: SessionEvent[] = [];
    const { store, db } = await makeStore(event => events.push(event));
    const session = store.createSession({ title: '已有标题', cwd: os.tmpdir() });
    events.length = 0;
    expect(store.updateTitleIfDefault(session.id, '新标题')).toBe(false);
    expect(events).toEqual([]);
    const project = store.createProject('项目', []);
    store.renameProject(project.id, '改名');
    store.pinProject(project.id, true);
    store.moveProjectInSidebar({
      projectId: project.id,
      section: 'projects',
      beforeProjectId: null,
    });
    store.addProjectFolder(project.id, os.tmpdir());
    store.setProjectPrimaryFolder(project.id, os.tmpdir());
    store.removeProjectFolder(project.id, os.tmpdir());
    store.deleteProject(project.id);
    expect(events).toHaveLength(8);
    expect(events.every(event => event.type === 'session_list_changed' && !('sessionId' in event))).toBe(true);
    db.close();
  });
});

describe('SessionStore — session', () => {
  it('搜索预览只使用索引正文,不回读工具结果或完整消息块', async () => {
    const { store, db } = await makeStore();
    const session = store.createSession();
    const text = `搜索正文${'甲'.repeat(240)}`;
    db.sqlite.prepare(`
      INSERT INTO messages (id, session_id, role, kind, blocks_json, created_at)
      VALUES (?, ?, 'user', 'normal', ?, ?)
    `).run(
      'search-message',
      session.id,
      JSON.stringify([
        { type: 'text', text },
        { type: 'tool_result', content: '不应进入搜索预览' },
      ]),
      1,
    );

    const [hit] = store.searchSessions({ query: '搜索正文' }).results;
    expect(hit).toMatchObject({
      matchKind: 'message',
      anchorMessageId: 'search-message',
      snippet: text.slice(0, 220),
    });
  });

  it('creates a session with defaults', async () => {
    const { store } = await makeStore();
    const s = store.createSession();

    expect(s.id).toBeTypeOf('string');
    expect(s.title).toBe('新对话');
    expect(s.archivedAt).toBeNull();
    expect(s.permissionMode).toBe('default');
    expect(s.ttsEnabled).toBe(false);
    expect(s.cwd).toBe(path.join(os.homedir(), '.ema-agent', 'workspace'));
  });

  it('creates a session with custom input', async () => {
    const { store } = await makeStore();
    const s = store.createSession({ title: 'My Chat', cwd: os.tmpdir() });

    expect(s.title).toBe('My Chat');
    expect(s.cwd).toBe(os.tmpdir());
  });

  it('Session 权限模式创建后可修改,Fork 继承当前选择', async () => {
    const { store } = await makeStore();
    const session = store.createSession({ permissionMode: 'acceptEdits' });
    expect(session.permissionMode).toBe('acceptEdits');

    store.patchSession(session.id, { permissionMode: 'bypassPermissions' });
    expect(store.getSession(session.id).permissionMode).toBe('bypassPermissions');

    const fork = store.forkSession(session.id);
    expect(store.getSession(fork.sessionId).permissionMode).toBe('bypassPermissions');
  });

  it('TTS 选择属于 Session, 修改后 Fork 继承', async () => {
    const { store } = await makeStore();
    const session = store.createSession({ ttsEnabled: true });
    expect(session.ttsEnabled).toBe(true);

    store.patchSession(session.id, { ttsEnabled: false });
    expect(store.getSession(session.id).ttsEnabled).toBe(false);

    const fork = store.forkSession(session.id);
    expect(store.getSession(fork.sessionId).ttsEnabled).toBe(false);
  });

  it('创建 Project Session 时在同一次操作中写入项目与主工作区', async () => {
    const { store } = await makeStore();
    const project = store.createProject('Demo', ['D:/main'], 'D:/main');

    const session = store.createSession({
      projectId: project.id,
    });

    expect(session).toMatchObject({
      projectId: project.id,
      cwd: 'D:/main',
    });
    const chosen = store.createSession({ projectId: project.id, cwd: os.tmpdir() });
    expect(chosen.projectId).toBe(project.id);
    expect(chosen.cwd).toBe(os.tmpdir());
  });

  it('getSession throws for unknown id', async () => {
    const { store } = await makeStore();
    expect(() => store.getSession('bad-id')).toThrow('session_not_found');
  });

  it('归档会话不进入正常侧栏, 取消归档保留项目,置顶和历史', async () => {
    const { store } = await makeStore();
    const project = store.createProject('项目', [os.tmpdir()], os.tmpdir());
    const s = store.createSession({ title: '归档标题', projectId: project.id });
    store.pinSession(s.id);
    store.appendMessage({ sessionId: s.id, turnId: null, role: 'user', blocks: '历史消息' });
    store.archiveSession(s.id);

    const grouped = store.listSessionsForSidebar();
    expect(grouped.recent).toHaveLength(0);
    expect(grouped.pinned).toEqual([]);
    expect(grouped.projects.flatMap(item => item.sessions)).toEqual([]);
    expect(grouped).not.toHaveProperty('archived');
    expect(store.listArchivedSessions()).toEqual([
      { id: s.id, title: '归档标题', projectId: project.id, projectName: '项目', archivedAt: expect.any(Number) },
    ]);
    expect(store.loadHistory(s.id)).toHaveLength(1);
    expect(() => store.getSessionForWork(s.id)).toThrow('session_archived');

    store.unarchiveSession(s.id);
    expect(store.listArchivedSessions()).toEqual([]);
    expect(store.listSessionsForSidebar().pinned[0]).toMatchObject({ id: s.id, projectId: project.id });
    expect(store.loadHistory(s.id)).toHaveLength(1);
    expect(store.getSessionForWork(s.id).id).toBe(s.id);
  });

  it('同时属于项目和置顶的 Session 进置顶桶,项目桶不再列出它', async () => {
    const { store } = await makeStore();
    const project = store.createProject('Demo', ['D:/main'], 'D:/main');
    const s = store.createSession();
    store.assignSessionToProject(s.id, project.id);
    store.pinSession(s.id);

    const grouped = store.listSessionsForSidebar();
    expect(grouped.pinned.map((item) => item.id)).toEqual([s.id]);
    const projectInSidebar = grouped.projects.find((item) => item.id === project.id)!;
    expect(projectInSidebar.sessions).toHaveLength(0);
  });

  it('updateTitle changes title', async () => {
    const { store } = await makeStore();
    const s = store.createSession();
    store.updateTitle(s.id, 'Updated');

    expect(store.getSession(s.id).title).toBe('Updated');
  });

  it('创建时保存模型与推理强度, PATCH 模型身份必须成对且可单独调整强度', async () => {
    const { store } = await makeStore();
    const session = store.createSession({
      providerId: 'provider-config-1',
      modelId: 'model-1',
      reasoningEffort: 'high',
    });
    expect(session).toMatchObject({
      providerId: 'provider-config-1',
      modelId: 'model-1',
      reasoningEffort: 'high',
    });

    store.patchSession(session.id, {
      providerId: 'provider-config-2',
      modelId: 'model-2',
      reasoningEffort: 'off',
    });
    expect(store.getSession(session.id)).toMatchObject({
      providerId: 'provider-config-2',
      modelId: 'model-2',
      reasoningEffort: 'off',
    });

    store.patchSession(session.id, { reasoningEffort: 'medium' });
    expect(store.getSession(session.id)).toMatchObject({
      providerId: 'provider-config-2',
      modelId: 'model-2',
      reasoningEffort: 'medium',
    });
    expect(() => store.patchSession(session.id, { providerId: 'broken' })).toThrow('session_model_pair_required');
  });

  it('Session fork 继承当前模型和推理强度', async () => {
    const { store } = await makeStore();
    const session = store.createSession();
    store.patchSession(session.id, {
      providerId: 'provider-config-1',
      modelId: 'model-1',
      reasoningEffort: 'high',
    });

    const fork = store.forkSession(session.id);
    expect(store.getSession(fork.sessionId)).toMatchObject({
      providerId: 'provider-config-1',
      modelId: 'model-1',
      reasoningEffort: 'high',
    });
  });
});

describe('SessionStore — 项目', () => {
  it('创建项目时保存多个源文件夹和指定主文件夹', async () => {
    const { store } = await makeStore();
    expect(() => store.createProject('Demo', [' '], ' ')).toThrow('project_folder_path_empty');

    const project = store.createProject(
      'Demo',
      ['D:/first', 'D:/main'],
      'D:/main',
    );
    expect(project.folders).toContainEqual(expect.objectContaining({
      path: 'D:/first',
      isPrimary: false,
    }));
    expect(project.folders).toContainEqual(expect.objectContaining({
      path: 'D:/main',
      isPrimary: true,
    }));
    expect(project.sessions).toEqual([]);
    expect(store.listProjectFolders(project.id).map((folder) => folder.path)).toEqual([
      'D:/main',
      'D:/first',
    ]);
    expect(store.createSession({ projectId: project.id }).cwd).toBe('D:/main');
  });

  it('拖入项目保留原 cwd,并允许成员显式修改 cwd', async () => {
    const { store } = await makeStore();
    const session = store.createSession();
    const project = store.createProject('Demo', ['D:/main'], 'D:/main');

    store.assignSessionToProject(session.id, project.id);
    const assigned = store.getSession(session.id);
    expect(assigned.projectId).toBe(project.id);
    expect(assigned.cwd).toBe(session.cwd);

    store.patchSession(session.id, { cwd: 'D:/other' });
    expect(store.getSession(session.id).cwd).toBe('D:/other');

    store.removeSessionFromProject(session.id);
    expect(store.getSession(session.id).projectId).toBeNull();
    expect(store.getSession(session.id).cwd).toBe('D:/other');
  });

  it('拖入项目不会把原 cwd 悄悄加入文件夹清单', async () => {
    const { store } = await makeStore();
    const session = store.createSession({ cwd: 'D:/loose' });
    const project = store.createProject('Demo', ['D:/main'], 'D:/main');

    store.assignSessionToProject(session.id, project.id);

    const projectInSidebar = store.listSessionsForSidebar().projects.find((item) => item.id === project.id)!;
    expect(projectInSidebar.folders.map((folder) => folder.path)).not.toContain('D:/loose');
    expect(store.getSession(session.id).cwd).toBe('D:/loose');
  });

  it('更换或移除主文件夹不改旧 Session cwd,只改变后续新 Session 的起点', async () => {
    const { store } = await makeStore();
    const project = store.createProject('Demo', ['D:/main'], 'D:/main');
    const session = store.createSession({ projectId: project.id });
    store.addProjectFolder(project.id, 'D:/second');

    store.setProjectPrimaryFolder(project.id, 'D:/second');

    expect(store.getSession(session.id).cwd).toBe('D:/main');
    expect(store.createSession({ projectId: project.id }).cwd).toBe('D:/second');
    store.removeProjectFolder(project.id, 'D:/main');
    expect(store.getSession(session.id).cwd).toBe('D:/main');
    const projectInSidebar = store.listSessionsForSidebar().projects.find((item) => item.id === project.id)!;
    expect(projectInSidebar.folders[0]!.path).toBe('D:/second');
  });

  it('零文件夹项目可建 Session,之后添加或移除最后一个文件夹也不改旧 cwd', async () => {
    const { store } = await makeStore();
    const project = store.createProject('Empty', []);
    const session = store.createSession({ projectId: project.id });
    const defaultCwd = path.join(os.homedir(), '.ema-agent', 'workspace');
    expect(session.cwd).toBe(defaultCwd);

    store.addProjectFolder(project.id, 'D:/main');
    expect(store.createSession({ projectId: project.id }).cwd).toBe('D:/main');
    store.removeProjectFolder(project.id, 'D:/main');
    expect(store.getSession(session.id).cwd).toBe(defaultCwd);
    expect(store.listProjectFolders(project.id)).toEqual([]);
  });
});

describe('SessionStore — message', () => {
  it('appendMessage stores and returns a message', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    const msg = store.appendMessage({
      sessionId: s.id,
      turnId,
      role: 'user',
      blocks: 'Hi',
    });

    expect(msg.role).toBe('user');
    expect(msg.blocks).toBe('Hi');
    expect(msg.interrupted).toBe(false);
  });

  it('Assistant 首次落库沿用 iteration 已公布的 Message ID', async () => {
    const { store, db } = await makeStore();
    const session = store.createSession();
    const turnId = insertTurnFixture(db, session.id);
    const id = crypto.randomUUID();

    const message = store.appendMessage({
      id,
      sessionId: session.id,
      turnId,
      role: 'assistant',
      blocks: [{ type: 'text', text: '你好' }],
    });

    expect(message.id).toBe(id);
    expect(store.loadMessagesForTurn(turnId).map(item => item.id)).toContain(id);
  });

  it('appendMessage serialises tool_use blocks correctly', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    const blocks = [
      { type: 'text' as const, text: '' },
      { type: 'tool_use' as const, id: 'c1', name: 'Bash', args: { cmd: 'ls' } },
    ];
    const msg = store.appendMessage({
      sessionId: s.id,
      turnId,
      role: 'assistant',
      blocks,
    });

    expect(msg.blocks).toEqual(blocks);
  });

  it('updateMessageBlocks 整体替换消息的 blocks(流式续写/追加 tool_use)', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    const msg = store.appendMessage({
      sessionId: s.id,
      turnId,
      role: 'assistant',
      blocks: [{ type: 'text', text: '第 1 段' }],
    });
    const next = [
      { type: 'text' as const, text: '第 1 段' },
      { type: 'tool_use' as const, id: 'c1', name: 'Bash', args: { cmd: 'ls' } },
    ];
    store.updateMessageBlocks(msg.id, next);

    const row = db.sqlite.prepare('SELECT blocks_json FROM messages WHERE id = ?')
      .get(msg.id) as { blocks_json: string };
    expect(JSON.parse(row.blocks_json)).toEqual(next);
  });

  it('updateMessageBlocks 对不存在的消息抛错', async () => {
    const { store } = await makeStore();
    expect(() =>
      store.updateMessageBlocks('no-such-id', [{ type: 'text', text: 'x' }]),
    ).toThrow('message_not_found');
  });

  it('loadHistory returns messages in chronological order', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    store.appendMessage({ sessionId: s.id, turnId, role: 'user',      blocks: 'first'  });
    store.appendMessage({ sessionId: s.id, turnId, role: 'assistant', blocks: [{ type: 'text', text: 'second' }] });
    store.appendMessage({ sessionId: s.id, turnId, role: 'user',      blocks: 'third'  });

    const history = store.loadHistory(s.id);
    expect(history).toHaveLength(3);
    expect(history[0]!.blocks).toBe('first');
    expect(history[2]!.blocks).toBe('third');
  });

  it('appendTurnMessages 在同一事务内按序写入并在失败时整体回滚, 提交后只通知一次', async () => {
    const { db } = await makeStore();
    const events: string[] = [];
    const store = new SessionStore({
      db,
      onChanged: event => {
        if (event.type === 'session_messages_changed') events.push(event.sessionId);
      },
    });
    const s = store.createSession();
    const other = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    const saved = store.appendTurnMessages(s.id, [
      { sessionId: s.id, turnId, role: 'user', kind: 'reminder', blocks: 'R' },
      { sessionId: s.id, turnId, role: 'user', blocks: 'M1' },
      { sessionId: s.id, turnId, role: 'user', blocks: 'M2' },
    ]);
    expect(saved.map(item => item.blocks)).toEqual(['R', 'M1', 'M2']);
    expect(saved[0]!.createdAt).toBeLessThan(saved[1]!.createdAt);
    expect(saved[1]!.createdAt).toBeLessThan(saved[2]!.createdAt);
    expect(events).toEqual([s.id]);

    expect(() => store.appendTurnMessages(s.id, [
      { sessionId: s.id, turnId, role: 'user', blocks: 'M3' },
      { sessionId: other.id, turnId, role: 'user', blocks: 'bad' },
    ])).toThrow(/does not match/);
    expect(store.loadHistory(s.id).map(item => item.blocks)).toEqual(['R', 'M1', 'M2']);
    expect(events).toEqual([s.id]);
  });

  it('loadHistory limit 返回最新消息而不是最早消息', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    for (const text of ['first', 'second', 'third', 'fourth']) {
      store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: text });
    }

    expect(store.loadHistory(s.id, 2).map((message) => message.blocks))
      .toEqual(['third', 'fourth']);
  });

  it('loadHistory 保留 summary,并从其后选择最新消息', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: 'before' });
    store.appendMessage({ sessionId: s.id, turnId, role: 'user', kind: 'summary', blocks: 'summary' });
    store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: 'post-old' });
    store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: 'post-new-a' });
    store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: 'post-new-b' });

    expect(store.loadHistory(s.id, 3).map((message) => message.blocks))
      .toEqual(['summary', 'post-new-a', 'post-new-b']);
  });

  it('appendHistorySummary 按覆盖游标切边界:先于摘要落库但未覆盖的消息不被吞掉', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: 'covered-a' });
    const through = store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: 'covered-b' });
    // 摘要生成期间活跃 Turn 写入的消息:先于摘要落库,但不在覆盖范围内.
    store.appendMessage({ sessionId: s.id, turnId, role: 'user', kind: 'reminder', blocks: 'current-reminder' });
    store.appendHistorySummary({
      sessionId: s.id,
      turnId: null,
      summary: 'summary',
      savedTokens: 12_345,
      summarizedThroughMessageId: through.id,
    });
    store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: 'after' });

    // summary 顶替最旧段排第一;未覆盖的 reminder 早于摘要落库也必须存活.
    expect(store.loadHistory(s.id).map((message) => message.blocks))
      .toEqual(['summary', 'current-reminder', 'after']);
    expect(store.listMessages(s.id).messages.find(message => message.kind === 'summary')?.savedTokens)
      .toBe(12_345);
    expect(db.sqlite.prepare('SELECT summary_saved_tokens FROM messages WHERE kind = ?')
      .get('summary')).toEqual({ summary_saved_tokens: 12_345 });
  });

  it('appendHistorySummary 拒绝其他 Session 的游标消息', async () => {
    const { store, db } = await makeStore();
    const a = store.createSession();
    const b = store.createSession();
    const turnId = insertTurnFixture(db, a.id);
    const foreign = store.appendMessage({ sessionId: a.id, turnId, role: 'user', blocks: 'x' });

    expect(() => store.appendHistorySummary({
      sessionId: b.id,
      turnId: null,
      summary: 's',
      savedTokens: 10,
      summarizedThroughMessageId: foreign.id,
    })).toThrow(/summary_through_message_not_in_session/);
  });

  it('自动压缩摘要带当前 turnId, 终态按轮读取时与剩余消息一起返回', async () => {
    const { store, db } = await makeStore();
    const session = store.createSession();
    const previousTurnId = insertTurnFixture(db, session.id);
    const turnId = insertTurnFixture(db, session.id);
    const through = store.appendMessage({
      sessionId: session.id,
      turnId: previousTurnId,
      role: 'user',
      blocks: 'covered',
    });

    store.appendHistorySummary({
      sessionId: session.id,
      turnId,
      summary: 'automatic-summary',
      savedTokens: 80,
      summarizedThroughMessageId: through.id,
    });
    store.appendMessage({
      sessionId: session.id,
      turnId,
      role: 'assistant',
      blocks: [{ type: 'text', text: 'tail' }],
    });

    expect(store.loadMessagesForTurn(turnId).map(message => message.blocks)).toEqual([
      'automatic-summary',
      [{ type: 'text', text: 'tail' }],
    ]);
    expect(store.loadMessagesForTurn(turnId)[0]?.savedTokens).toBe(80);
  });

  it('listMessages 返回旧到新的 Message 页', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    store.appendMessage({ sessionId: s.id, turnId, role: 'user',      blocks: 'old'    });
    store.appendMessage({ sessionId: s.id, turnId, role: 'assistant', blocks: [{ type: 'text', text: 'newest' }] });

    const page = store.listMessages(s.id);
    expect(page.messages.map(message => message.blocks)).toEqual([
      'old',
      [{ type: 'text', text: 'newest' }],
    ]);
    expect(page.olderCursor).toBeUndefined();
  });

  it('listMessages 使用不透明复合游标覆盖同毫秒消息', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    for (const value of ['one', 'two', 'three']) {
      store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks: value });
    }

    const newer = store.listMessages(s.id, { limit: 2 });
    const older = store.listMessages(s.id, { before: newer.olderCursor, limit: 2 });

    expect(newer.messages.map(message => message.blocks)).toEqual(['two', 'three']);
    expect(older.messages.map(message => message.blocks)).toEqual(['one']);
    expect(older.olderCursor).toBeUndefined();
  });

  it('listMessagesAround 围绕 Message 返回旧到新的窗口', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);
    const ids = ['one', 'two', 'three', 'four', 'five'].map(blocks => (
      store.appendMessage({ sessionId: s.id, turnId, role: 'user', blocks }).id
    ));

    const window = store.listMessagesAround(s.id, {
      anchorMessageId: ids[2]!,
      before: 1,
      after: 1,
    });
    const older = store.listMessages(s.id, { before: window.olderCursor, limit: 2 });
    const newer = store.listMessages(s.id, { after: window.newerCursor, limit: 2 });

    expect(window.messages.map(message => message.blocks)).toEqual(['two', 'three', 'four']);
    expect(window.olderCursor).toBeTypeOf('string');
    expect(window.newerCursor).toBeTypeOf('string');
    expect(older.messages.map(message => message.blocks)).toEqual(['one']);
    expect(newer.messages.map(message => message.blocks)).toEqual(['five']);
  });

  it('listMessages 拒绝同时向两个方向读取', async () => {
    const { store } = await makeStore();
    const session = store.createSession();

    expect(() => store.listMessages(session.id, {
      before: 'before',
      after: 'after',
    })).toThrow('message_cursor_direction_conflict');
  });

  it('markMessageInterrupted sets interrupted flag', async () => {
    const { store, db } = await makeStore();
    const s = store.createSession();
    const turnId = insertTurnFixture(db, s.id);

    const msg = store.appendMessage({ sessionId: s.id, turnId, role: 'assistant', blocks: [{ type: 'text', text: 'partial' }] });
    store.markMessageInterrupted(msg.id);

    const history = store.loadHistory(s.id);
    expect(history[0]!.interrupted).toBe(true);
  });

  it('rejects appending a message with a turn from another session', async () => {
    const { store, db } = await makeStore();
    const owner = store.createSession({ title: 'owner' });
    const foreign = store.createSession({ title: 'foreign' });
    const turnId = insertTurnFixture(db, owner.id);

    expect(() => store.appendMessage({
      sessionId: foreign.id,
      turnId,
      role: 'user',
      blocks: 'must fail',
    })).toThrow('session_ownership_violation');
    expect(store.listMessages(foreign.id).messages).toHaveLength(0);
  });
});
