import type { SqliteDb } from '../../database/database.js';
import type { SubagentMessageRow } from './subagent-messages.js';
import type { SubagentRow } from './subagents.js';
import type { SubagentRunRow } from './subagent-runs.js';
import type { AttachmentImageRow } from './attachment-images.js';
import type { AttachmentPastedTextRow } from './attachment-pasted-texts.js';
import type { BackgroundProcessRow } from './background-processes.js';
import type { GoalRow } from './goals.js';
import type { MessageRow } from './messages.js';
import type { SessionRow } from './sessions.js';
import { SpeechOutputsRepo, type SpeechOutputRow } from './speech-outputs.js';
import { SpeechSegmentsRepo, type SpeechSegmentRow } from './speech-segments.js';
import type { TaskRow } from './tasks.js';
import type { TurnRow } from './turns.js';
import type { UsageRecordRow } from './usage-records.js';

export interface SessionBackupToolExecutionRow {
  call_id: string;
  session_id: string;
  turn_id: string;
  subagent_id: string | null;
  tool_name: string;
  status:
    | 'prepared'
    | 'authorized'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'outcome_unknown';
  started_at: number | null;
  completed_at: number | null;
  version: number;
  created_at: number;
  updated_at: number;
}

export type SessionBackupTaskRow = TaskRow;

export interface SessionBackupSpeechOutputRow extends SpeechOutputRow {
  readonly audio_status: 'ready';
  readonly byte_size: number;
  readonly duration_ms: number;
  readonly segments: readonly SpeechSegmentRow[];
}

/** Iterable 只允许在 readSession 回调期间消费,不能把 SQLite 游标带出事务. */
export interface SessionBackupRows {
  readonly session: SessionRow;
  readonly turns: Iterable<TurnRow>;
  readonly messages: Iterable<MessageRow>;
  readonly tasks: Iterable<SessionBackupTaskRow>;
  readonly goals: Iterable<GoalRow>;
  readonly subagents: Iterable<SubagentRow>;
  readonly subagentRuns: Iterable<SubagentRunRow>;
  readonly subagentMessages: Iterable<SubagentMessageRow>;
  readonly toolExecutions: Iterable<SessionBackupToolExecutionRow>;
  readonly backgroundProcesses: Iterable<BackgroundProcessRow>;
  readonly attachmentImages: Iterable<AttachmentImageRow>;
  readonly attachmentPastedTexts: Iterable<AttachmentPastedTextRow>;
  readonly speechOutputs: Iterable<SessionBackupSpeechOutputRow>;
  readonly usageRecords: Iterable<UsageRecordRow>;
}

/** Backup 完成文件保存和未完成状态转换后传入的数据库行. */
export interface SessionBackupRestoreRows extends SessionBackupRows {}

export class SessionBackupRestoreError extends Error {
  readonly code = 'storage/session-backup-restore-invalid';

  constructor(message: string) {
    super(message);
    this.name = 'SessionBackupRestoreError';
  }
}

export class SessionBackupReader {
  constructor(private readonly db: SqliteDb) {}

  hasSession(sessionId: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sessionId));
  }

  readSession<T>(sessionId: string, consume: (rows: SessionBackupRows) => T): T | null {
    return this.db.transaction(() => {
      const session = this.db.prepare(
        'SELECT * FROM sessions WHERE id = ?',
      ).get(sessionId) as SessionRow | undefined;
      if (!session) return null;

      return consume({
        session,
        turns: this.iterate<TurnRow>(
          'SELECT * FROM turns WHERE session_id = ? ORDER BY created_at ASC, id ASC',
          sessionId,
        ),
        messages: this.iterate<MessageRow>(
          'SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC, id ASC',
          sessionId,
        ),
        tasks: this.iterate<SessionBackupTaskRow>(`
          SELECT id, session_id, display_number, subject, description, active_form,
                 status, created_by_turn_id, completed_by_turn_id, version,
                 created_at, updated_at, completed_at
          FROM tasks
          WHERE session_id = ?
          ORDER BY display_number ASC, id ASC
        `, sessionId),
        goals: this.iterate<GoalRow>(
          'SELECT * FROM goals WHERE session_id = ? ORDER BY created_at ASC, id ASC',
          sessionId,
        ),
        subagents: this.iterate<SubagentRow>(
          'SELECT * FROM subagents WHERE session_id = ? ORDER BY created_at ASC, id ASC',
          sessionId,
        ),
        subagentRuns: this.iterate<SubagentRunRow>(`
          SELECT run.* FROM subagent_runs run
          JOIN subagents subagent ON subagent.id = run.subagent_id
          WHERE subagent.session_id = ?
          ORDER BY run.created_at ASC, run.rowid ASC
        `, sessionId),
        subagentMessages: this.iterate<SubagentMessageRow>(`
          SELECT message.*
          FROM subagent_messages message
          JOIN subagents subagent ON subagent.id = message.subagent_id
          WHERE subagent.session_id = ?
          ORDER BY subagent.created_at ASC, subagent.id ASC, message.created_at ASC, message.id ASC
        `, sessionId),
        toolExecutions: this.iterate<SessionBackupToolExecutionRow>(
          'SELECT * FROM tool_executions WHERE session_id = ? ORDER BY created_at ASC, call_id ASC',
          sessionId,
        ),
        backgroundProcesses: this.iterate<BackgroundProcessRow>(`
          SELECT * FROM background_processes
          WHERE session_id = ?
          ORDER BY created_at ASC, id ASC
        `, sessionId),
        attachmentImages: this.iterate<AttachmentImageRow>(
          'SELECT * FROM attachment_images WHERE session_id = ? ORDER BY created_at ASC, path ASC',
          sessionId,
        ),
        attachmentPastedTexts: this.iterate<AttachmentPastedTextRow>(
          'SELECT * FROM attachment_pasted_texts WHERE session_id = ? ORDER BY created_at ASC, path ASC',
          sessionId,
        ),
        speechOutputs: this.readSpeechOutputs(sessionId),
        usageRecords: this.iterate<UsageRecordRow>(`
          SELECT * FROM usage_records
          WHERE session_id = ?
          ORDER BY created_at ASC, id ASC
        `, sessionId),
      });
    })();
  }

  private iterate<T>(sql: string, sessionId: string): Iterable<T> {
    return {
      [Symbol.iterator]: () => this.db.prepare(sql).iterate(sessionId) as IterableIterator<T>,
    };
  }

  private *readSpeechOutputs(sessionId: string): Iterable<SessionBackupSpeechOutputRow> {
    const segmentStorage = new SpeechSegmentsRepo(this.db);
    const speechStorage = new SpeechOutputsRepo(this.db);
    for (const output of speechStorage.listForSession(sessionId)) {
      // 备份只收集已完成的音频, 不把正在写入或待清理的文件当作可播放资源.
      if (output.audio_status !== 'ready') continue;
      yield {
        ...output,
        audio_status: 'ready',
        byte_size: output.byte_size!,
        duration_ms: output.duration_ms!,
        segments: segmentStorage.listForAudio(output.audio_id),
      };
    }
  }
}

export class SessionBackupRestorer {
  constructor(private readonly db: SqliteDb) {}

  restoreSession(rows: SessionBackupRestoreRows): void {
    if (!rows.session.id) throw new SessionBackupRestoreError('Session id 不能为空');
    if (rows.session.forked_from_session_id === rows.session.id) {
      throw new SessionBackupRestoreError('Session 不能把自身设为 fork 来源');
    }
    if ((rows.session.provider_id === null) !== (rows.session.model_id === null)) {
      throw new SessionBackupRestoreError('Session 模型选择必须同时包含 Provider 和 Model');
    }
    this.db.transaction(() => this.restoreInTransaction(rows))();
  }

  private restoreInTransaction(rows: SessionBackupRestoreRows): void {
    const session = rows.session;
    const projectId = session.project_id !== null && this.exists('projects', session.project_id)
      ? session.project_id
      : null;
    const forkedFromSessionId = session.forked_from_session_id !== null
      && this.exists('sessions', session.forked_from_session_id)
      ? session.forked_from_session_id
      : null;
    const forkedFromTurnId = forkedFromSessionId !== null
      && session.forked_from_turn_id !== null
      && this.db.prepare('SELECT 1 FROM turns WHERE id = ? AND session_id = ?')
        .get(session.forked_from_turn_id, forkedFromSessionId)
      ? session.forked_from_turn_id
      : null;

    this.db.prepare(`
      INSERT INTO sessions (
        id, title, cwd, project_id, pinned, archived_at,
        forked_from_session_id, forked_from_turn_id,
        last_viewed_at, last_activity_at, created_at, updated_at,
        provider_id, model_id, reasoning_effort, permission_mode, tts_enabled,
        sidebar_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      session.id, session.title, session.cwd, projectId, session.pinned,
      session.archived_at, forkedFromSessionId, forkedFromTurnId,
      session.last_viewed_at, session.last_activity_at, session.created_at, session.updated_at,
      session.provider_id, session.model_id, session.reasoning_effort,
      session.permission_mode, session.tts_enabled, session.sidebar_order,
    );

    const insertTurn = this.db.prepare(`
      INSERT INTO turns (
        id, session_id, status, trigger_type, tts_enabled,
        provider_id, model_id, protocol, character_name,
        iterations,
        created_at, completed_at, error_code, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.turns) {
      insertTurn.run(
        row.id, session.id, row.status, row.trigger_type,
        row.tts_enabled, row.provider_id, row.model_id,
        row.protocol, row.character_name, row.iterations,
        row.created_at, row.completed_at,
        row.error_code, row.error_message,
      );
    }

    const insertMessage = this.db.prepare(`
      INSERT INTO messages (
        id, session_id, turn_id, role, kind, blocks_json, interrupted, created_at,
        summarized_through_message_id, summary_saved_tokens
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.messages) {
      insertMessage.run(
        row.id, session.id, row.turn_id, row.role, row.kind,
        row.blocks_json, row.interrupted, row.created_at,
        row.summarized_through_message_id,
        row.summary_saved_tokens,
      );
    }

    const insertTask = this.db.prepare(`
      INSERT INTO tasks (
        id, session_id, display_number, subject, description, active_form, status,
        created_by_turn_id, completed_by_turn_id, version,
        created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.tasks) {
      insertTask.run(
        row.id, session.id, row.display_number, row.subject, row.description,
        row.active_form, row.status, row.created_by_turn_id,
        row.completed_by_turn_id, row.version, row.created_at, row.updated_at, row.completed_at,
      );
    }

    const insertGoal = this.db.prepare(`
      INSERT INTO goals (
        id, session_id, objective, feedback, status, version, reason, error,
        created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.goals) {
      insertGoal.run(
        row.id, session.id, row.objective, row.feedback, row.status, row.version,
        row.reason, row.error, row.created_at, row.updated_at, row.completed_at,
      );
    }

    const insertSubagent = this.db.prepare(`
      INSERT INTO subagents (
        id, session_id, title, description, provider_id, model_id, protocol,
        permission_mode, reasoning_effort, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.subagents) {
      insertSubagent.run(
        row.id, session.id, row.title, row.description, row.provider_id, row.model_id,
        row.protocol, row.permission_mode, row.reasoning_effort, row.status,
        row.created_at, row.updated_at,
      );
    }

    const insertSubagentRun = this.db.prepare(`
      INSERT INTO subagent_runs (
        id, subagent_id, parent_tool_call_id, context_mode, description,
        provider_id, model_id, protocol, permission_mode, reasoning_effort, status, error, iterations, tool_call_count,
        input_tokens, output_tokens, final_text, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.subagentRuns) {
      insertSubagentRun.run(
        row.id, row.subagent_id, row.parent_tool_call_id, row.context_mode, row.description,
        row.provider_id, row.model_id, row.protocol, row.permission_mode, row.reasoning_effort, row.status, row.error,
        row.iterations, row.tool_call_count, row.input_tokens, row.output_tokens,
        row.final_text, row.created_at, row.updated_at, row.completed_at,
      );
    }

    const insertSubagentMessage = this.db.prepare(`
      INSERT INTO subagent_messages (
        id, subagent_id, run_id, role, kind, blocks_json, interrupted, created_at,
        summarized_through_message_id, summary_saved_tokens, provider_id, model_id, protocol
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.subagentMessages) {
      insertSubagentMessage.run(
        row.id, row.subagent_id, row.run_id, row.role, row.kind, row.blocks_json, row.interrupted,
        row.created_at, row.summarized_through_message_id, row.summary_saved_tokens,
        row.provider_id, row.model_id, row.protocol,
      );
    }

    const insertToolExecution = this.db.prepare(`
      INSERT INTO tool_executions (
        call_id, session_id, turn_id, subagent_id, tool_name,
        status, started_at, completed_at, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.toolExecutions) {
      insertToolExecution.run(
        row.call_id, session.id, row.turn_id, row.subagent_id, row.tool_name,
        row.status, row.started_at, row.completed_at,
        row.version, row.created_at, row.updated_at,
      );
    }

    const insertBackgroundProcess = this.db.prepare(`
      INSERT INTO background_processes (
        id, session_id, origin_turn_id, tool_call_id, command, description, cwd,
        status, timeout_ms, version, created_at, started_at, completed_at, exit_code,
        termination_reason, stdout_bytes, stderr_bytes, output_truncated,
        output_relative_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.backgroundProcesses) {
      insertBackgroundProcess.run(
        row.id, session.id, row.origin_turn_id, row.tool_call_id,
        row.command, row.description, row.cwd, row.status, row.timeout_ms,
        row.version, row.created_at, row.started_at, row.completed_at,
        row.exit_code, row.termination_reason, row.stdout_bytes, row.stderr_bytes,
        row.output_truncated, row.output_relative_path,
      );
    }

    const insertAttachmentImage = this.db.prepare(`
      INSERT INTO attachment_images (path, session_id, turn_id, name, byte_size, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.attachmentImages) {
      insertAttachmentImage.run(
        row.path, session.id, row.turn_id, row.name, row.byte_size, row.created_at,
      );
    }

    const insertAttachmentPastedText = this.db.prepare(`
      INSERT INTO attachment_pasted_texts (path, session_id, turn_id, byte_size, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const row of rows.attachmentPastedTexts) {
      insertAttachmentPastedText.run(
        row.path, session.id, row.turn_id, row.byte_size, row.created_at,
      );
    }

    const speechStorage = new SpeechOutputsRepo(this.db);
    const segmentStorage = new SpeechSegmentsRepo(this.db);
    for (const row of rows.speechOutputs) {
      speechStorage.insertAudio({
        audioId: row.audio_id,
        characterName: row.character_name,
        turnId: row.turn_id,
        sessionId: session.id,
        storagePath: row.storage_path,
        mimeType: row.mime_type,
        audioStatus: 'ready',
        failureMessage: null,
        byteSize: row.byte_size,
        durationMs: row.duration_ms,
        createdAt: row.created_at,
      });
      segmentStorage.insertForAudio(row.audio_id, row.segments.map(segment => ({
        segmentIndex: segment.segment_index,
        textForTTS: segment.text_for_tts,
        startMs: segment.start_ms,
        endMs: segment.end_ms,
      })));
    }

    const insertUsage = this.db.prepare(`
      INSERT INTO usage_records (
        id, session_id, turn_id, provider_id, model_id, capability, status,
        input_tokens, output_tokens, cache_read_input_tokens, cache_write_input_tokens,
        quantity, unit, duration_ms, error_code, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows.usageRecords) {
      insertUsage.run(
        row.id, session.id, row.turn_id, row.provider_id, row.model_id,
        row.capability, row.status, row.input_tokens, row.output_tokens,
        row.cache_read_input_tokens, row.cache_write_input_tokens,
        row.quantity, row.unit, row.duration_ms, row.error_code, row.created_at,
      );
    }

    const foreignKeyError = (this.db.pragma('foreign_key_check') as unknown[])[0];
    if (foreignKeyError) {
      throw new SessionBackupRestoreError(
        `恢复后外键检查失败: ${JSON.stringify(foreignKeyError)}`,
      );
    }
  }

  private exists(table: 'projects' | 'sessions', id: string): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id));
  }
}
