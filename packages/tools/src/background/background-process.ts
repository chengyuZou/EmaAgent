import { logging } from '@ema-agent/logging';
import crypto from 'node:crypto';
import { checkAvailableMemory } from '@ema-agent/system';
import { ToolExecutionError } from '../errors.js';
import type {
  CommandProcessHandle,
  CommandRunResult,
} from '@ema-agent/sandbox';
import { BackgroundProcessError, createBackgroundProcessAbortError } from './errors.js';
import type {
  BackgroundProcessRecord,
  BackgroundProcessStore,
} from './background-process-store.js';
import { BackgroundProcessScheduler } from './background-process-scheduler.js';
import {
  BackgroundProcessOutputStore,
  decodeOutputCursor,
  encodeOutputCursor,
  type BackgroundProcessOutputWriter,
} from './output-store.js';
import type { BackgroundProcessEvent } from './events.js';
import type {
  BackgroundCommandRequest,
  BackgroundCommandResult,
  BackgroundProcessListOptions,
  BackgroundProcessOutput,
  BackgroundProcessOutputLocationResolver,
  BackgroundProcessOutputOptions,
  BackgroundProcessOutputPathFactory,
  BackgroundProcessNotifiableStatus,
  BackgroundProcessStatus,
  BackgroundProcessSummary,
} from './types.js';
import type { BackgroundProcessSettings } from './settings.js';

export const FOREGROUND_COMMAND_WAIT_MS = 3 * 60 * 1_000;

interface ActiveProcess {
  request: BackgroundCommandRequest;
  writer: BackgroundProcessOutputWriter;
  handle: CommandProcessHandle;
  /** 交互快速路径不落 DB; 转交后台或队列启动后才为 true. */
  persisted: boolean;
  version?: number;
  startedAt: number;
  detachWaitAbort?: () => void;
  terminalIntent?: 'stopped' | 'interrupted';
}

interface QueuedProcess {
  request: BackgroundCommandRequest & { timeoutMs: number };
  writer: BackgroundProcessOutputWriter;
  version: number;
}

export interface BackgroundProcessDeps {
  assertSessionWorkAllowed: (sessionId: string) => void;
  /** 持久化窄端口;SQL 实现由 Core 装配注入. */
  store: BackgroundProcessStore;
  /** 创建期:按 Session 与进程 id 推导日志位置. */
  outputPath: BackgroundProcessOutputPathFactory;
  /** 读取期:以行内存储的相对路径为唯一事实源解析绝对位置. */
  resolveOutputLocation: BackgroundProcessOutputLocationResolver;
  settings: () => Readonly<BackgroundProcessSettings>;
  emit?: (event: BackgroundProcessEvent) => void;
  /** 终态先完成 SQL 与日志写入, 然后只把执行身份和状态送往 Session 队列. */
  onCompletion?: (
    sessionId: string,
    backgroundProcessId: string,
    status: BackgroundProcessNotifiableStatus,
  ) => void;
  /** 交互等待上限, 默认 3 分钟; 仅测试用更短值. */
  immediateResultWaitMs?: number;
}

export class BackgroundProcess {
  private readonly output: BackgroundProcessOutputStore;
  /** 仅显式后台命令按提交顺序等待运行名额, 上限来自用户设置. */
  private readonly backgroundScheduler: BackgroundProcessScheduler;
  private readonly active = new Map<string, ActiveProcess>();
  private readonly queued = new Map<string, QueuedProcess>();
  private readonly changeWaiters = new Map<string, Set<() => void>>();
  private shuttingDown = false;

  constructor(private readonly deps: BackgroundProcessDeps) {
    this.output = new BackgroundProcessOutputStore(deps.outputPath);
    this.backgroundScheduler = new BackgroundProcessScheduler(
      () => deps.settings().maxConcurrent,
    );
  }

  recoverInterrupted(): BackgroundProcessSummary[] {
    return this.deps.store.recoverInterrupted(Date.now()).map(record => {
      this.emitRow(record);
      return this.toSummary(record);
    });
  }

  /**
   * 执行一条命令.两条路径:
   * runInBackground=true: 直接落库排队, 立即返回 processReference.
   * 普通命令直接启动, 3 分钟内完成则返回普通结果. 超过等待时间则转交后台,
   * 解除原调用的取消绑定, 后续终态由完成通知接管, 不占显式后台队列名额.
   */
  async runCommand(request: BackgroundCommandRequest): Promise<BackgroundCommandResult> {
    this.deps.assertSessionWorkAllowed(request.sessionId);
    if (this.shuttingDown) {
      throw new BackgroundProcessError('shutting_down', 'Background process runtime is shutting down');
    }
    this.ensureCommandMemory();
    const id = crypto.randomUUID();
    const writer = this.output.create(request.sessionId, id);
    const timeoutMs = this.resolveTimeout(request.timeoutMs);
    // 进度透传只在调用存活期有效:本函数一旦返回/抛出(包括转交后台),
    // 调用方的 onProgress 通道随之关闭,进程后续输出只进日志.
    let forwardToCaller = true;
    const callerOutput = request.onOutput;
    const frozenRequest = Object.freeze({
      ...request,
      timeoutMs,
      ...(callerOutput
        ? { onOutput: (chunk: Parameters<NonNullable<typeof callerOutput>>[0]) => {
            if (!forwardToCaller) return;
            try {
              callerOutput(chunk);
            } catch {
              // 界面进度不是命令日志. 通知失败只关闭这个通知出口, 日志仍继续写入.
              forwardToCaller = false;
            }
          } }
        : {}),
    });
    try {
      return await this.runCommandInner(id, writer, request, frozenRequest);
    } finally {
      forwardToCaller = false;
    }
  }

  private async runCommandInner(
    id: string,
    writer: BackgroundProcessOutputWriter,
    request: BackgroundCommandRequest,
    frozenRequest: BackgroundCommandRequest & { timeoutMs: number },
  ): Promise<BackgroundCommandResult> {

    if (request.runInBackground) {
      const record = this.deps.store.insert({
        id,
        sessionId: request.sessionId,
        originTurnId: request.turnId,
        toolCallId: request.toolCallId,
        command: request.command,
        description: request.description,
        cwd: request.cwd,
        status: 'queued',
        timeoutMs: frozenRequest.timeoutMs,
        outputRelativePath: writer.location.relativeDirectory,
        createdAt: Date.now(),
      });
      this.queued.set(id, { request: frozenRequest, writer, version: record.version });
      this.emitRow(record);
      this.enqueuePersistent(id);
      return {
        kind: 'processReference',
        backgroundProcessId: id,
        status: this.active.has(id) ? 'running' : 'queued',
        outputPreview: 'Command accepted by the background process queue.',
        outputRelativePath: writer.location.relativeDirectory,
      };
    }

    if (request.waitSignal.aborted) {
      writer.close();
      this.output.remove(writer.location);
      throw createBackgroundProcessAbortError();
    }

    let active: ActiveProcess;
    try {
      active = this.startProcess(id, frozenRequest, writer, false, true);
    } catch (error) {
      writer.close();
      this.output.remove(writer.location);
      throw error;
    }

    const transfer = Symbol('transfer');
    let winner: CommandRunResult | typeof transfer;
    try {
      winner = await Promise.race([
        active.handle.completion,
        delay(this.deps.immediateResultWaitMs ?? FOREGROUND_COMMAND_WAIT_MS, transfer),
      ]);
    } catch (error) {
      active.detachWaitAbort?.();
      this.active.delete(id);
      writer.close();
      this.output.remove(writer.location);
      this.notifyChanged(id);
      throw error;
    }

    if (winner !== transfer) {
      active.detachWaitAbort?.();
      this.active.delete(id);
      writer.close();
      this.output.remove(writer.location);
      this.notifyChanged(id);
      return {
        kind: 'commandResult',
        result: winner,
        durationMs: Date.now() - active.startedAt,
      };
    }

    // 停止请求可能先于计时器到达, 但进程还没有退出.
    // 此时继续等进程退出再清理日志, 不能转为后台继续运行.
    if (request.waitSignal.aborted || active.terminalIntent !== undefined) {
      active.handle.stop();
      active.detachWaitAbort?.();
      this.active.delete(id);
      await active.handle.completion.catch(() => undefined);
      writer.close();
      this.output.remove(writer.location);
      this.notifyChanged(id);
      throw createBackgroundProcessAbortError();
    }

    // 结果所有权已转交后台:从此不再响应原 Turn 的取消信号.
    active.detachWaitAbort?.();
    active.detachWaitAbort = undefined;
    const record = this.deps.store.insert({
      id,
      sessionId: request.sessionId,
      originTurnId: request.turnId,
      toolCallId: request.toolCallId,
      command: request.command,
      description: request.description,
      cwd: request.cwd,
      status: 'running',
      timeoutMs: frozenRequest.timeoutMs,
      outputRelativePath: writer.location.relativeDirectory,
      createdAt: active.startedAt,
      startedAt: active.startedAt,
      stdoutBytes: writer.stdoutBytes,
      stderrBytes: writer.stderrBytes,
      outputTruncated: writer.truncated,
    });
    active.persisted = true;
    active.version = record.version;
    this.emitRow(record);
    void this.finishActive(id, active);
    return {
      kind: 'processReference',
      backgroundProcessId: id,
      status: 'running',
      outputPreview:
        `Command is still running; ${writer.stdoutBytes + writer.stderrBytes} output bytes captured.`,
      outputRelativePath: writer.location.relativeDirectory,
    };
  }

  list(
    sessionId: string,
    options: BackgroundProcessListOptions = {},
  ): BackgroundProcessSummary[] {
    return this.deps.store.listForSession(sessionId, options)
      .map(record => this.toSummary(record));
  }

  async readOutput(
    sessionId: string,
    id: string,
    options: BackgroundProcessOutputOptions = {},
  ): Promise<BackgroundProcessOutput> {
    let record = this.requireOwned(sessionId, id);
    const cursor = decodeOutputCursor(options.cursor);
    let chunk = this.output.read(this.locationFor(record), cursor, isLive(record.status));

    const waitMs = Math.min(Math.max(options.waitMs ?? 0, 0), 30_000);
    if (waitMs > 0 && !chunk.stdout && !chunk.stderr && isLive(record.status)) {
      await this.waitForChange(id, waitMs);
      record = this.requireOwned(sessionId, id);
      chunk = this.output.read(this.locationFor(record), cursor, isLive(record.status));
    }

    return {
      process: this.toSummary(record),
      stdout: chunk.stdout,
      stderr: chunk.stderr,
      nextCursor: encodeOutputCursor({
        stdoutOffset: chunk.stdoutOffset,
        stderrOffset: chunk.stderrOffset,
      }),
      hasMore: chunk.hasMore,
    };
  }

  /**
   * 停止指定进程.排队中的同步落终态;运行中的等待进程退出后再返回,
   * 调用方拿到的始终是真实终态快照,不是"停止前的 running".
   */
  async stop(sessionId: string, id: string): Promise<BackgroundProcessSummary> {
    const record = this.requireOwned(sessionId, id);
    if (!isLive(record.status)) return this.toSummary(record);

    const queued = this.queued.get(id);
    if (queued) {
      this.backgroundScheduler.cancel(id);
      this.queued.delete(id);
      queued.writer.close();
      const terminal = this.deps.store.finish(id, record.version, {
        status: 'stopped',
        completedAt: Date.now(),
        terminationReason: 'Stopped by user',
        stdoutBytes: queued.writer.stdoutBytes,
        stderrBytes: queued.writer.stderrBytes,
        outputTruncated: queued.writer.truncated,
      });
      if (!terminal) throw new BackgroundProcessError('state_changed_before_stop', 'Background process state changed before stop');
      this.emitRow(terminal);
      this.notifyChanged(id);
      return this.toSummary(terminal);
    }

    const active = this.active.get(id);
    if (!active) {
      throw new BackgroundProcessError('not_attached', 'Background process is no longer attached to this application process');
    }
    active.terminalIntent = 'stopped';
    active.handle.stop();
    // finishActive 的 await 注册早于本调用,进程死亡后它先完成终态落库,
    // 这里再读到的就是真实终态.
    await active.handle.completion.catch(() => undefined);
    return this.toSummary(this.requireOwned(sessionId, id));
  }

  /**
   * Session 永久删除前关闭日志句柄,停止进程树并等待退出,
   * 避免 Windows 因子进程仍持有日志句柄而无法删除 Session 目录.
   * 数据库行随后由 Session 外键级联删除.
   */
  async discardSession(sessionId: string): Promise<void> {
    for (const [id, queued] of this.queued) {
      if (queued.request.sessionId !== sessionId) continue;
      this.backgroundScheduler.cancel(id);
      this.queued.delete(id);
      queued.writer.close();
      this.notifyChanged(id);
    }
    const completions: Promise<CommandRunResult>[] = [];
    for (const [id, active] of this.active) {
      if (active.request.sessionId !== sessionId) continue;
      active.terminalIntent = 'interrupted';
      active.writer.close();
      active.handle.stop();
      completions.push(active.handle.completion);
      this.notifyChanged(id);
    }
    await Promise.allSettled(completions);
  }

  hasLiveProcesses(): boolean {
    return this.queued.size > 0 || this.active.size > 0;
  }

  /** 立即通知会话的所有命令停止, 再等待退出; 保留日志和每条命令的停止记录. */
  async stopForSession(sessionId: string): Promise<void> {
    const queued = [...this.queued.entries()]
      .filter(([, process]) => process.request.sessionId === sessionId);
    const active = [...this.active.entries()]
      .filter(([, process]) => process.request.sessionId === sessionId);
    const completions: Promise<unknown>[] = [];
    for (const [id] of queued) {
      completions.push(this.stop(sessionId, id));
    }
    for (const [id, process] of active) {
      if (process.persisted) {
        completions.push(this.stop(sessionId, id));
      } else {
        process.terminalIntent = 'stopped';
        process.handle.stop();
        completions.push(process.handle.completion);
      }
    }
    const results = await Promise.allSettled(completions);
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    for (const [id, queued] of this.queued) {
      const record = this.deps.store.findById(id);
      this.backgroundScheduler.cancel(id);
      queued.writer.close();
      if (record) {
        const terminal = this.deps.store.finish(id, record.version, {
          status: 'interrupted',
          completedAt: Date.now(),
          terminationReason: 'Application is shutting down',
          stdoutBytes: queued.writer.stdoutBytes,
          stderrBytes: queued.writer.stderrBytes,
          outputTruncated: queued.writer.truncated,
        });
        if (terminal) this.emitRow(terminal);
      }
    }
    this.queued.clear();
    const completions: Promise<CommandRunResult>[] = [];
    for (const active of this.active.values()) {
      active.terminalIntent = 'interrupted';
      active.handle.stop();
      completions.push(active.handle.completion);
    }
    await Promise.allSettled(completions);
  }

  private enqueuePersistent(id: string): void {
    const queued = this.queued.get(id);
    if (!queued) return;
    const completion = this.backgroundScheduler.enqueue({
      id,
      run: async () => {
        const current = this.queued.get(id);
        if (!current) {
          return;
        }
        this.queued.delete(id);
        const startedAt = Date.now();
        const record = this.deps.store.transitionToRunning(id, current.version, startedAt);
        if (!record) {
          current.writer.close();
          return;
        }
        try {
          const active = this.startProcess(id, current.request, current.writer, true, false);
          active.version = record.version;
          this.emitRow(record);
          await this.finishActive(id, active);
        } catch (error) {
          current.writer.close();
          const failed = this.deps.store.finish(id, record.version, {
            status: 'failed',
            completedAt: Date.now(),
            terminationReason: error instanceof Error ? error.message : String(error),
            stdoutBytes: current.writer.stdoutBytes,
            stderrBytes: current.writer.stderrBytes,
            outputTruncated: current.writer.truncated,
          });
          if (failed) {
            this.emitRow(failed);
            this.deps.onCompletion?.(failed.sessionId, failed.id, 'failed');
          }
          this.notifyChanged(id);
        }
      },
    });
    // 启动失败由上面的 run 保存为 failed. 持久化本身出错时保留错误供 Server 日志排查.
    void completion.catch(error => logging({
      level: 'error',
      target: 'tools',
      event: 'tools.background_save_failed',
      error,
    }));
  }

  private startProcess(
    id: string,
    request: BackgroundCommandRequest & { timeoutMs: number },
    writer: BackgroundProcessOutputWriter,
    persisted: boolean,
    bindWaitSignal: boolean,
  ): ActiveProcess {
    this.deps.assertSessionWorkAllowed(request.sessionId);
    // 排队时可用内存会变化, 获取运行名额后再检查, 不能只依赖提交时的读数.
    this.ensureCommandMemory();
    const startedAt = Date.now();
    const handle = request.runner.start(request.command, {
      cwd: request.cwd,
      timeoutMs: request.timeoutMs,
      onOutput: chunk => {
        writer.append(chunk);
        // 交互期把增量透传给调用方(进度展示);转交后台后由调用方关闭通道.
        request.onOutput?.(chunk);
        this.notifyChanged(id);
      },
    });
    let detachWaitAbort: (() => void) | undefined;
    if (bindWaitSignal) {
      const onAbort = (): void => handle.stop();
      request.waitSignal.addEventListener('abort', onAbort, { once: true });
      detachWaitAbort = () => request.waitSignal.removeEventListener('abort', onAbort);
    }
    const active: ActiveProcess = {
      request,
      writer,
      handle,
      persisted,
      startedAt,
      ...(detachWaitAbort ? { detachWaitAbort } : {}),
    };
    this.active.set(id, active);
    return active;
  }

  private async finishActive(id: string, active: ActiveProcess): Promise<void> {
    let result: CommandRunResult;
    let failureReason: string | undefined;
    try {
      result = await active.handle.completion;
    } catch (error) {
      failureReason = error instanceof Error ? error.message : String(error);
      result = {
        stdout: '',
        stderr: failureReason,
        exitCode: -1,
        timedOut: false,
        truncated: false,
        aborted: false,
      };
    }
    active.detachWaitAbort?.();
    active.writer.close();
    this.active.delete(id);

    if (!active.persisted || active.version === undefined) {
      this.notifyChanged(id);
      return;
    }
    const status = failureReason === undefined ? terminalStatus(active, result) : 'failed';
    const record = this.deps.store.finish(id, active.version, {
      status,
      completedAt: Date.now(),
      exitCode: result.exitCode,
      terminationReason: failureReason ?? terminalReason(active, result),
      stdoutBytes: active.writer.stdoutBytes,
      stderrBytes: active.writer.stderrBytes,
      outputTruncated: active.writer.truncated,
    });
    if (record) {
      this.emitRow(record);
      if (isNotifiable(record.status)) {
        this.deps.onCompletion?.(record.sessionId, record.id, record.status);
      }
    }
    this.notifyChanged(id);
  }

  private ensureCommandMemory(): void {
    const minimum = this.deps.settings().minAvailableMemoryBytes;
    if (minimum === 0) return;
    let availableBytes: number;
    try {
      availableBytes = checkAvailableMemory();
    } catch {
      throw new ToolExecutionError(undefined,
        'Command was not started: available memory could not be read. Check the host or disable the memory precheck in settings.',
        'tools/memory_check_unavailable');
    }
    if (availableBytes < minimum) {
      const mib = 1024 * 1024;
      throw new ToolExecutionError(undefined,
        `Command was not started: ${Math.floor(availableBytes / mib)} MiB available, below the ${Math.ceil(minimum / mib)} MiB threshold. Free memory or reduce concurrent work before trying again.`,
        'tools/low_memory');
    }
  }

  private resolveTimeout(requested?: number): number {
    const max = this.deps.settings().maxRuntimeHours * 60 * 60 * 1_000;
    return Math.min(Math.max(requested ?? max, 1_000), max);
  }

  private requireOwned(sessionId: string, id: string): BackgroundProcessRecord {
    const record = this.deps.store.findById(id);
    if (!record || record.sessionId !== sessionId) {
      throw new BackgroundProcessError('not_found', 'Background process not found in the current Session');
    }
    return record;
  }

  /** 日志位置以行内存储的相对路径为唯一事实源,解析到当前数据目录. */
  private locationFor(record: BackgroundProcessRecord) {
    return this.deps.resolveOutputLocation(record.outputRelativePath);
  }

  private toSummary(record: BackgroundProcessRecord): BackgroundProcessSummary {
    const end = record.completedAt ?? Date.now();
    return {
      id: record.id,
      sessionId: record.sessionId,
      ...(record.originTurnId ? { originTurnId: record.originTurnId } : {}),
      ...(record.toolCallId ? { toolCallId: record.toolCallId } : {}),
      command: record.command,
      ...(record.description ? { description: record.description } : {}),
      cwd: record.cwd,
      status: record.status,
      createdAt: record.createdAt,
      ...(record.startedAt !== undefined ? { startedAt: record.startedAt } : {}),
      ...(record.completedAt !== undefined ? { completedAt: record.completedAt } : {}),
      // 时长只计运行期;排队等待不计(queued 尚无 startedAt,时长为 0).
      durationMs: record.startedAt === undefined
        ? 0
        : Math.max(0, end - record.startedAt),
      ...(record.exitCode !== undefined ? { exitCode: record.exitCode } : {}),
      ...(record.terminationReason
        ? { terminationReason: record.terminationReason }
        : {}),
      stdoutBytes: record.stdoutBytes,
      stderrBytes: record.stderrBytes,
      outputTruncated: record.outputTruncated,
      outputDir: this.locationFor(record).absoluteDirectory,
    };
  }

  private emitRow(record: BackgroundProcessRecord): void {
    this.deps.emit?.({
      type: 'background_process_changed',
      sessionId: record.sessionId,
      backgroundProcessId: record.id,
      ...(record.originTurnId ? { originTurnId: record.originTurnId } : {}),
      ...(record.toolCallId ? { toolCallId: record.toolCallId } : {}),
      status: record.status,
      changedAt: record.completedAt ?? record.startedAt ?? record.createdAt,
      ...(record.exitCode !== undefined ? { exitCode: record.exitCode } : {}),
      ...(record.terminationReason
        ? { terminationReason: record.terminationReason }
        : {}),
    });
  }

  private notifyChanged(id: string): void {
    const waiters = this.changeWaiters.get(id);
    if (!waiters) return;
    this.changeWaiters.delete(id);
    for (const resolve of waiters) resolve();
  }

  private waitForChange(id: string, waitMs: number): Promise<void> {
    return new Promise(resolve => {
      const waiters = this.changeWaiters.get(id) ?? new Set<() => void>();
      let timer: ReturnType<typeof setTimeout>;
      const finish = (): void => {
        clearTimeout(timer);
        waiters.delete(finish);
        if (waiters.size === 0) this.changeWaiters.delete(id);
        resolve();
      };
      waiters.add(finish);
      this.changeWaiters.set(id, waiters);
      timer = setTimeout(finish, waitMs);
      timer.unref?.();
    });
  }
}

function terminalStatus(
  active: ActiveProcess,
  result: CommandRunResult,
): 'completed' | 'failed' | 'timedOut' | 'stopped' | 'interrupted' {
  if (active.terminalIntent) return active.terminalIntent;
  if (result.timedOut) return 'timedOut';
  return active.request.isSuccessfulExitCode(result.exitCode) ? 'completed' : 'failed';
}

function terminalReason(
  active: ActiveProcess,
  result: CommandRunResult,
): string | undefined {
  if (active.terminalIntent === 'stopped') return 'Stopped by user';
  if (active.terminalIntent === 'interrupted') return 'Application is shutting down';
  if (result.timedOut) return 'Maximum runtime exceeded';
  if (!active.request.isSuccessfulExitCode(result.exitCode)) {
    return `Command exited with code ${result.exitCode}`;
  }
  return undefined;
}

function isLive(status: BackgroundProcessStatus): boolean {
  return status === 'queued' || status === 'running';
}

function isNotifiable(status: BackgroundProcessStatus): status is BackgroundProcessNotifiableStatus {
  return status === 'completed' || status === 'failed' || status === 'timedOut';
}

function delay<T>(ms: number, value: T): Promise<T> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(value), ms);
    timer.unref?.();
  });
}
