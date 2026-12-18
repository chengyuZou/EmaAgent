import { characterStageVocabulary } from '@ema-agent/characters';
import { closeWebRequests } from '@ema-agent/builtin-tools';
import type { BackgroundProcessNotifiableStatus } from '@ema-agent/tools';
import { AppEvents } from '../application/app-events.js';
import { SessionSocketConnections } from '../routes/ws/session.js';
import type { TurnEventDispatchDeps } from '../application/turn-event-dispatch.js';
import { openBackup, type BackupComposition } from './backup.js';
import { openCharacters, type CharactersComposition } from './characters.js';
import { openCommands, type CommandsComposition } from './commands.js';
import { openDatabases, type DatabaseComposition } from './database.js';
import { openMemory, type MemoryComposition } from './memory.js';
import { openNarrative, type NarrativeComposition } from './narrative.js';
import { openProviders, type ProvidersComposition } from './providers.js';
import { openSettings, type SettingsComposition } from './settings.js';
import { openSpeech, type SpeechComposition } from './speech.js';
import { openTools, type ToolsComposition } from './tools.js';
import { openTurns, type TurnComposition } from './turn.js';
import { openVishotCapture } from './vishot-capture.js';
import { openComputerUse } from './computer-use.js';

export interface Composition {
  readonly database: DatabaseComposition;
  readonly settings: SettingsComposition;
  readonly providers: ProvidersComposition;
  readonly tools: ToolsComposition;
  readonly characters: CharactersComposition;
  readonly narrative: NarrativeComposition;
  readonly speech: SpeechComposition;
  readonly turn: TurnComposition;
  readonly vishotCapture: ReturnType<typeof openVishotCapture>;
  readonly computerUse: ReturnType<typeof openComputerUse>;
  readonly commands: CommandsComposition;
  readonly memory: MemoryComposition;
  readonly backup: BackupComposition;
  readonly sessionConnections: SessionSocketConnections;
  readonly appEvents: AppEvents;
  /** 先停执行对象和后台工作, 最后关闭数据库. */
  close(): Promise<void>;
}

export async function buildComposition(input: { activeDataDir: string; initializeBuiltinCharacters: boolean }): Promise<Composition> {
  const appEvents = new AppEvents();
  const database = await openDatabases(input.activeDataDir, event => appEvents.emit(event));
  const settings = openSettings(database.profileDb);
  const providers = openProviders(database.profileDb, providerId => {
    appEvents.emit({ type: 'provider_models_changed', providerId });
  });
  const sessionConnections = new SessionSocketConnections();
  const stopPublishingSessionRunning = database.sessionRunning.subscribe((sessionId, running) => {
    sessionConnections.publish(sessionId, { type: 'session_running_changed', running });
  });
  // Tools 在 Composition 返回前没有调用入口, 因此装配期间不可能产生真实完成通知.
  // 先放空出口打断构造顺序, openTurns 完成后再接到唯一 Session 队列.
  let notifyBackgroundCompletion = (_sessionId: string, _backgroundProcessId: string, _status: BackgroundProcessNotifiableStatus): void => undefined;
  const tools = openTools({
    assertSessionWorkAllowed: sessionId => database.session.getSessionForWork(sessionId),
    profileDb: database.profileDb,
    dataDb: database.dataDb,
    activeDataDir: input.activeDataDir,
    settings: settings.settings,
    emitBackgroundEvent: event => appEvents.emit(event),
    onBackgroundCompletion: (sessionId, backgroundProcessId, status) => {
      notifyBackgroundCompletion(sessionId, backgroundProcessId, status);
    },
    emitMcpEvent: event => appEvents.emit(event),
  });
  const characters = openCharacters(database.profileDb, input.initializeBuiltinCharacters);
  const narrative = openNarrative(
    database.narrativeDb, providers.providers, providers.providerModels,
    providers.modelBindings, settings.settings, database.usageRecorder,
  );
  const speech = openSpeech(
    database.dataDb,
    input.activeDataDir,
    database.usageRecorder,
    providers.providers,
    providers.modelBindings,
    characters.store,
    event => appEvents.emit(event),
  );

  // 换角色:舞台词汇(情绪+动作)跟随 + 各 Session 舞台状态整体重置 + 应用事件广播.
  // 旧角色的情绪语义名在新角色映射下无意义,不重置会把旧情绪补发给新角色.
  characters.store.onSwitched((next, presentation) => {
    const vocabulary = characterStageVocabulary(presentation);
    characters.stage.updateVocabulary(vocabulary.emotions, vocabulary.motions);
    characters.stage.reset();
    appEvents.emit({ type: 'character_switched', characterName: next.name, displayName: next.displayName });
  });
  characters.store.onResourcesChanged((character) => {
    appEvents.emit({ type: 'character_resources_changed', characterName: character.name });
  });
  characters.store.onPresentationChanged((character, presentation) => {
    if (character.name === characters.store.current().name) {
      const vocabulary = characterStageVocabulary(presentation);
      characters.stage.updateVocabulary(vocabulary.emotions, vocabulary.motions);
    }
    appEvents.emit({ type: 'character_presentation_changed', characterName: character.name });
  });
  // 设置变更:前端设置页以外的视图据此刷新.
  settings.settings.subscribe(() => {
    appEvents.emit({ type: 'settings_changed' });
  });

  // Memory 只依赖 database 层的 TurnStore/SessionStore,必须先于 openTurns 创建:
  // Turn completed 终态事务内的提取入队闭包由它提供.
  const memory = openMemory({
    dataDb: database.dataDb,
    providers: providers.providers,
    modelBindings: providers.modelBindings,
    session: database.session,
    turns: database.turns,
    usageRecorder: database.usageRecorder,
  });
  const turnEventDispatch: TurnEventDispatchDeps = {
    publishTurnEvent: (sessionId, turnId, event) => {
      if (event.type === 'user_messages_stored') {
        sessionConnections.publish(sessionId, event);
      } else {
        sessionConnections.publish(sessionId, { type: 'turn_event', turnId, event });
      }
    },
    emitAppEvent: event => appEvents.emit(event),
    speech,
  };
  // 截图对象创建时没有目标 Session, 不会执行这些队列回调.
  let turn: TurnComposition;
  const computerUse = openComputerUse();
  const vishotCapture = openVishotCapture(
    database, settings.settings, providers,
    sessionId => turn.messageQueue.canAcceptIdleInput(sessionId),
    (sessionId, image) => turn.messageQueue.enqueueScreenCaptureIfIdle(sessionId, image),
    appEvents,
    computerUse,
  );
  turn = openTurns({
    database,
    settings: settings.settings,
    providers,
    tools,
    narrative,
    characters: characters.store,
    stage: characters.stage,
    emitAppEvent: event => appEvents.emit(event),
    onTurnCompletedInTransaction: turnId => memory.enqueueTurnExtraction(turnId),
    publishSubagent: (sessionId, event) => {
      sessionConnections.publish(sessionId, { type: 'subagent_event', event });
    },
    publishQueuedInput: (sessionId, event) => sessionConnections.publish(sessionId, event),
    publishInteraction: event => sessionConnections.publish(event.sessionId, event),
    turnEventDispatch,
    computerUse,
    captureScreen: async (sessionId, turnId, signal) => {
      const bytes = await vishotCapture.capture.capture(signal);
      signal.throwIfAborted();
      database.session.getSessionForWork(sessionId);
      const image = await database.imageStore.saveImage(sessionId, bytes, '屏幕截图');
      signal.throwIfAborted();
      database.imageStore.claimForTurn(sessionId, turnId, [image.path]);
      return image.path;
    },
  });
  notifyBackgroundCompletion = (sessionId, backgroundProcessId, status) => {
    turn.messageQueue.notifyBackgroundCompleted({
      sessionId,
      source: 'background_process_completed',
      backgroundProcessId,
      status,
    });
  };
  const stopGoalContinuation = appEvents.subscribe(event => {
    if (event.type === 'goal_created' || event.type === 'goal_activated') {
      turn.messageQueue.requestStartNextTurn(event.goal.sessionId);
    } else if (event.type === 'goal_edited') {
      turn.messageQueue.notifyGoalEdited(event.goal);
    }
  });
  const commands = openCommands({
    database,
    settings,
    providers,
    tools,
    characters,
    turn,
    publishCompactEvent: event => sessionConnections.publish(event.sessionId, event),
  });
  const backup = openBackup(database.dataDb, input.activeDataDir, providers.providerModels);
  return {
    database,
    settings,
    providers,
    tools,
    characters,
    narrative,
    speech,
    turn,
    commands,
    vishotCapture,
    computerUse,
    memory,
    backup,
    sessionConnections,
    appEvents,
    async close() {
      // 先停止队列和 Goal 自动续接, 防止正在收尾的 Turn 再启动下一 Turn.
      turn.messageQueue.shutdown();
      stopGoalContinuation();
      // abortAll 同步发出取消信号, 返回的 Promise 等 Turn 和手动 Compact 收尾.
      // 先让 Turn 停止接受新工作, 再等工具和电脑操控清理完毕.
      const turnsStopped = database.sessionRunning.abortAll();
      const memoryStopped = memory.shutdown();
      await vishotCapture.close();
      // 等消息保存和运行记录清理完成, 再关闭原生操控进程; 数据库留到最后关闭.
      await turnsStopped;
      await computerUse?.close();
      await speech.speechGenerator.close();
      stopPublishingSessionRunning();
      await turn.subagents.shutdown('Application is shutting down');
      await tools.backgroundProcesses.shutdown();
      await tools.mcp.disconnectAll();
      await closeWebRequests();
      tools.clearFileStateCaches();
      await memoryStopped;
      database.close();
    },
  };
}
