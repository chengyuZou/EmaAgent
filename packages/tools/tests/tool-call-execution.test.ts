import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type {
  PermissionRequest,
  SessionPermissionApproval,
  PermissionContext,
} from '@ema-agent/permission';
import {
  buildTool,
  contextOk,
  ToolExecutionState,
  ToolPool,
  ToolExecutionError,
  type Tool,
  type ToolExecutionEvent,
  type ToolExecutionRecord,
  type ToolExecutionStateStore,
  type ToolExecutionStatus,
} from '../src/index.js';
import { ToolCallExecution } from '../src/execution/tool-call-execution.js';
import type { ToolExecutionContext } from '../src/execution/tool-execution-context.js';

const SESSION_ID = '00000000-0000-4000-8000-0000000000a1';
const TURN_ID = '00000000-0000-4000-8000-0000000000b1';

const PERMISSION_CONTEXT: PermissionContext = {
  mode: 'default',
  sessionId: 'permission-test', rules: [],
  workspaceRoots: [],
};

/** 内存版原子存储:与 SQL 实现同语义(version CAS + from 集合). */
class InMemoryStore implements ToolExecutionStateStore {
  private readonly rows = new Map<string, ToolExecutionRecord>();

  insertPrepared(value: Parameters<ToolExecutionStateStore['insertPrepared']>[0]) {
    if (this.rows.has(value.callId)) return undefined;
    const record: ToolExecutionRecord = {
      ...value,
      status: 'prepared',
      version: 0,
      updatedAt: value.createdAt,
    };
    this.rows.set(value.callId, record);
    return record;
  }

  findByCallId(callId: Parameters<ToolExecutionStateStore['findByCallId']>[0]) {
    return this.rows.get(callId);
  }

  listForTurn(turnId: string) {
    return [...this.rows.values()].filter(row => row.turnId === turnId);
  }

  transition(
    callId: Parameters<ToolExecutionStateStore['transition']>[0],
    expectedVersion: number,
    from: readonly ToolExecutionStatus[],
    to: ToolExecutionStatus,
    at: number,
    terminal?: { completedAt: number },
  ) {
    const row = this.rows.get(callId);
    if (!row || row.version !== expectedVersion || !from.includes(row.status)) return undefined;
    const updated: ToolExecutionRecord = {
      ...row,
      status: to,
      version: row.version + 1,
      updatedAt: at,
      ...(to === 'running' && row.startedAt === undefined ? { startedAt: at } : {}),
      ...(terminal ? { completedAt: terminal.completedAt } : {}),
    };
    this.rows.set(callId, updated);
    return updated;
  }

  listInterrupted() {
    return [...this.rows.values()].filter(
      row => row.status === 'prepared' || row.status === 'authorized' || row.status === 'running',
    );
  }
}

/** 真实状态机 + 内存 store;测试直接断言持久记录而非迁移录音. */
function makeState() {
  const store = new InMemoryStore();
  return { state: new ToolExecutionState(store), store };
}

type EchoInput = { value: number };
type AnyTestTool = Tool<EchoInput, unknown, Record<string, never>, never>;

function echoTool(overrides: Partial<Parameters<
  typeof buildTool<EchoInput, unknown, Record<string, never>, never>
>[0]> = {}): AnyTestTool {
  return buildTool({
    name: 'Echo',
    description: 'echo',
    inputSchema: z.object({ value: z.number() }),
    validateContext: () => contextOk({}),

    isConcurrencySafe: () => true,
    checkPermissions: async () => ({ kind: 'tool' as const, defaultDecision: 'allow' as const }),
    execute: async (input: EchoInput) => ({ echoed: input.value }),
    ...overrides,
  }) as AnyTestTool;
}

function makeEnv(options: {
  tools: AnyTestTool[];
  askPermission?: ToolExecutionContext['askPermission'];
  state?: ToolExecutionState;
  subagentId?: string;
}): ToolExecutionContext {
  const environment = {
    sessionId: SESSION_ID,
    turnId: TURN_ID,
    abortSignal: new AbortController().signal,
    toolPool: new ToolPool(options.tools as never),
    permissionContext: PERMISSION_CONTEXT,
    ...(options.askPermission ? { askPermission: options.askPermission } : {}),
    toolContext: { cwd: '', platform: process.platform },
    ...(options.state ? { toolExecutionState: options.state } : {}),
  };
  return options.subagentId
    ? { ...environment, subagentId: options.subagentId, runId: 'test-run' }
    : environment;
}

function makeCall(env: ToolExecutionContext, name: string, args: unknown): {
  execution: ToolCallExecution;
  events: ToolExecutionEvent[];
} {
  const events: ToolExecutionEvent[] = [];
  const execution = new ToolCallExecution(
    env,
    { callId: 'call-1', name, args },
    event => events.push(event),
  );
  return { execution, events };
}

describe('ToolCallExecution', () => {
  it.each(['tool/error', 'tool/cancelled'])('已建立 Run 的 %s 分别保留业务引用与错误', async code => {
    const reference = { subagentId: 'child', runId: 'run-1' };
    const tool = echoTool({ execute: async () => { throw new ToolExecutionError(reference, '子任务失败', code); } });
    const { execution } = makeCall(makeEnv({ tools: [tool] }), 'Echo', { value: 1 });
    const completion = await execution.run();
    expect(completion.result).toMatchObject({ isError: true, errorCode: code, data: reference, content: '子任务失败' });
    expect(completion.terminalEvent).toMatchObject({ type: 'tool_result', output: reference, error: { code, message: '子任务失败' } });
  });
  it('ToolInvocation 只包含本次调用身份, Subagent 归属仍写入执行记录', async () => {
    const invocations: unknown[] = [];
    const tool = echoTool({
      execute: async (_input: EchoInput, _context: Record<string, never>, invocation) => {
        invocations.push(invocation);
        return { ok: true };
      },
    });
    const { state, store } = makeState();
    const { execution } = makeCall(
      makeEnv({ tools: [tool], state, subagentId: 'parent-agent-call' }),
      'Echo',
      { value: 1 },
    );

    await execution.run();

    expect(invocations).toEqual([expect.objectContaining({
      sessionId: SESSION_ID,
      turnId: TURN_ID,
      toolCallId: 'call-1',
    })]);
    expect(invocations[0]).not.toHaveProperty('subagentId');
    expect(store.findByCallId('call-1')?.subagentId).toBe('parent-agent-call');
  });

  it('模型幻觉不存在的工具名 → tool/unavailable,不产生状态迁移', async () => {
    const { state, store } = makeState();
    const { execution } = makeCall(makeEnv({ tools: [], state }), 'Ghost', {});

    const { result } = await execution.run();

    expect(result.isError).toBe(true);
    expect(result.errorCode).toBe('tool/unavailable');
    expect(store.listForTurn(TURN_ID)).toHaveLength(0);
  });

  it('Schema 解析失败 → tool/validation_failed', async () => {
    const { execution } = makeCall(makeEnv({ tools: [echoTool()] }), 'Echo', { value: 'x' });

    const { result } = await execution.run();

    expect(result.errorCode).toBe('tool/validation_failed');
  });

  it('validateContext 失败 → tool/context_unavailable', async () => {
    const tool = echoTool({
      validateContext: () => ({ valid: false as const, reason: '没有工作区' }),
    });
    const { execution } = makeCall(makeEnv({ tools: [tool] }), 'Echo', { value: 1 });

    const { result } = await execution.run();

    expect(result.errorCode).toBe('tool/context_unavailable');
  });

  it('validateInput 失败 → 业务错误码,不进入权限阶段', async () => {
    const checkPermissions = vi.fn(async () => ({ kind: 'tool' as const, defaultDecision: 'allow' as const }));
    const tool = echoTool({
      validateInput: () => ({ valid: false as const, message: '已存在', code: 'file/exists' }),
      checkPermissions,
    });
    const { state, store } = makeState();
    const { execution } = makeCall(
      {
        ...makeEnv({ tools: [tool], state }),
        permissionContext: { ...PERMISSION_CONTEXT, rules: [{ key: { toolName: 'Echo' }, decision: 'deny', from: 'userSettings' }] },
      },
      'Echo',
      { value: 1 },
    );

    const { result } = await execution.run();

    expect(result.errorCode).toBe('file/exists');
    expect(checkPermissions).not.toHaveBeenCalled();
    expect(store.listForTurn(TURN_ID)).toHaveLength(0);
  });

  it('用户规则拒绝 → permission/denied,不越过 running 边界', async () => {
    const tool = echoTool();
    const { state, store } = makeState();
    const { execution } = makeCall(
      {
        ...makeEnv({ tools: [tool], state }),
        permissionContext: {
          ...PERMISSION_CONTEXT,
          rules: [{ key: { toolName: 'Echo' }, decision: 'deny', from: 'userSettings' }],
        },
      },
      'Echo',
      { value: 1 },
    );

    const { result } = await execution.run();

    expect(result.errorCode).toBe('permission/denied');
    expect(store.findByCallId('call-1')?.status).toBe('prepared');
  });

  it('ask 决策走交互通道:请求携带身份和摘要,allowSession 后放行', async () => {
    const seen: PermissionRequest[] = [];
    const rules: SessionPermissionApproval[] = [];
    const tool = echoTool({
      getToolUseSummary: () => '回显一个数字',
      checkPermissions: async () => ({
        kind: 'tool' as const, defaultDecision: 'ask' as const, sessionApproval: 'input' as const,
        message: '需要确认',
      }),
    });
    const { execution } = makeCall(
      makeEnv({
        tools: [tool],
        askPermission: async (request, _signal, rule) => {
          seen.push(request);
          if (rule) rules.push(rule);
          return { action: 'allowSession' };
        },
      }),
      'Echo',
      { value: 1 },
    );

    const { result } = await execution.run();

    expect(result.isError).toBe(false);
    expect(seen).toHaveLength(1);
    expect(rules).toEqual([{ key: { toolName: 'Echo', condition: 'input:{"value":1}' }, description: expect.any(String) }]);
    expect(seen[0]).not.toHaveProperty('sessionApproval');
    expect(seen[0]).toMatchObject({
      toolName: 'Echo',
      summary: '回显一个数字',
      message: '需要确认',
      sessionApprovalDescription: expect.any(String),
      toolCallId: 'call-1',
      sessionId: SESSION_ID,
      turnId: TURN_ID,
    });
  });

  it('ask 决策被用户拒绝 → permission/denied 并带用户理由', async () => {
    const tool = echoTool({
      checkPermissions: async () => ({ kind: 'tool' as const, defaultDecision: 'ask' as const, sessionApproval: 'input' as const, message: '需要确认' }),
    });
    const { execution } = makeCall(
      makeEnv({
        tools: [tool],
        askPermission: async () => ({ action: 'deny' as const, reason: '不想做' }),
      }),
      'Echo',
      { value: 1 },
    );

    const { result } = await execution.run();

    expect(result.errorCode).toBe('permission/denied');
    expect(result.content).toBe('不想做');
  });

  it('ask 决策无交互通道 → deny(headless),不调用任何通道', async () => {
    const tool = echoTool({
      checkPermissions: async () => ({ kind: 'tool' as const, defaultDecision: 'ask' as const, sessionApproval: 'input' as const, message: '需要确认' }),
    });
    const { execution } = makeCall(makeEnv({ tools: [tool] }), 'Echo', { value: 1 });

    const { result } = await execution.run();

    expect(result.errorCode).toBe('permission/denied');
  });

  it('成功执行:结果规范化,终态事件齐备,commitResult 后落 succeeded', async () => {
    const { state, store } = makeState();
    const { execution, events } = makeCall(
      makeEnv({ tools: [echoTool()], state }),
      'Echo',
      { value: 42 },
    );

    const { result, terminalEvent } = await execution.run();
    execution.commitResult();

    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content as string)).toEqual({ echoed: 42 });
    expect(terminalEvent.type).toBe('tool_result');
    expect(store.findByCallId('call-1')?.status).toBe('succeeded');
    expect(events.some(e => e.type === 'tool_result')).toBe(false);
  });

  it('自定义 mapResultToModelContent 优先于缺省 JSON 投影,data 槽携带 TOutput 本体', async () => {
    const tool = echoTool({
      mapResultToModelContent: (output) =>
        `echo 完成:${(output as { echoed: number }).echoed}`,
    });
    const { execution } = makeCall(makeEnv({ tools: [tool] }), 'Echo', { value: 7 });

    const { result } = await execution.run();

    expect(result.content).toBe('echo 完成:7');
    expect(result.data).toEqual({ echoed: 7 });
  });

  it('map 返回多模态 parts 时原样直通,不做文本外置也不 JSON 化', async () => {
    const parts = [
      { type: 'text' as const, text: '看图:' },
      { type: 'image_data' as const, data: 'aGVsbG8=', mimeType: 'image/png' },
    ];
    const tool = echoTool({ mapResultToModelContent: () => parts });
    const { execution } = makeCall(makeEnv({ tools: [tool] }), 'Echo', { value: 1 });

    const { result } = await execution.run();

    expect(result.content).toBe(parts);
    expect(result.isError).toBe(false);
  });

  it('取消后工具仍返回部分结果: data 保留引用, error 单独标记取消', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const executing = new Promise<void>(resolve => { started = resolve; });
    const reference = { subagentId: 'child', runId: 'run' };
    const tool = echoTool({ execute: async () => { started(); await gate; return reference; } });
    const { execution } = makeCall(makeEnv({ tools: [tool] }), 'Echo', { value: 1 });
    const pending = execution.run();
    // 等到 execute 已开始, 再取消原调用.
    await executing;
    execution.abort();
    release();
    const { result, terminalEvent } = await pending;
    expect(result).toMatchObject({ data: reference, isError: true, errorCode: 'tool/cancelled' });
    expect(terminalEvent).toMatchObject({ output: reference, error: { code: 'tool/cancelled' } });
  });

  it('执行中被用户取消:终态是 cancelled 而不是 succeeded(回归)', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let markStarted!: () => void;
    const started = new Promise<void>(resolve => { markStarted = resolve; });
    const tool = echoTool({
      execute: async () => {
        markStarted();
        await gate;
        throw new DOMException('The operation was aborted', 'AbortError');
      },
    });
    const { state, store } = makeState();
    const { execution } = makeCall(
      makeEnv({ tools: [tool], state }),
      'Echo',
      { value: 1 },
    );

    const pending = execution.run();
    await started;
    execution.abort();
    release();
    const { result, terminalEvent } = await pending;
    execution.commitResult();

    expect(result.isError).toBe(true);
    expect(result.errorCode).toBe('tool/cancelled');
    // 模型看到的是取消;审计按 outcome_unknown 记录终态——running 后的取消无法证明干净.
    expect(store.findByCallId('call-1')?.status).toBe('outcome_unknown');
    expect(terminalEvent).toMatchObject({
      error: { code: 'tool/cancelled' },
    });
  });
});
