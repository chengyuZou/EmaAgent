import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentPastedTextsRepo, Database } from '@ema-agent/storage';
import { PastedTextStore } from '../src/paste-store.js';
import { AttachmentPreparationError } from '../src/errors.js';
import { PASTE_TEXT_MIN_CHARS, PASTE_TEXT_PREVIEW_CHARS } from '../src/limits.js';

const sessionId = 'session-paste';

const temporary: string[] = [];
let database: Database;
let dataDir: string;
let repo: AttachmentPastedTextsRepo;
let store: PastedTextStore;

beforeEach(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'ema-att-paste-'));
  temporary.push(dataDir);
  database = new Database({ memory: true, kind: 'data' });
  await database.migrate();
  database.sqlite.prepare(`
    INSERT INTO sessions (id, title, cwd, pinned, last_activity_at, created_at, updated_at)
    VALUES (?, 's', 'D:/work', 0, 1, 1, 1)
  `).run(sessionId);
  repo = new AttachmentPastedTextsRepo(database.sqlite);
  store = new PastedTextStore(repo, dataDir);
});

afterEach(() => {
  database.close();
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('PastedTextStore.savePastedText', () => {
  it('达到阈值的粘贴落成 txt 并入账, 内容原样可读', async () => {
    const content = '长文本'.repeat(PASTE_TEXT_MIN_CHARS);
    const saved = await store.savePastedText(sessionId, content);

    expect(path.dirname(saved.path)).toBe(path.join(dataDir, 'attachments', sessionId, 'pasted'));
    expect(await readFile(saved.path, 'utf8')).toBe(content);
    expect(saved.byteSize).toBe(Buffer.byteLength(content, 'utf8'));
    expect(saved.preview).toBe(content.slice(0, PASTE_TEXT_PREVIEW_CHARS));
    expect(saved.preview.length).toBe(PASTE_TEXT_PREVIEW_CHARS);

    const row = repo.listBySession(sessionId)[0];
    expect(row).toMatchObject({ path: saved.path, byte_size: saved.byteSize });
  });

  it('低于阈值的粘贴拒绝落盘', async () => {
    await expect(store.savePastedText(sessionId, '短文本'))
      .rejects.toBeInstanceOf(AttachmentPreparationError);
    expect(repo.listBySession(sessionId)).toHaveLength(0);
  });

  it('恰好达到阈值时保存完整正文', async () => {
    const content = 'x'.repeat(PASTE_TEXT_MIN_CHARS);
    const saved = await store.savePastedText(sessionId, content);
    expect(await readFile(saved.path, 'utf8')).toBe(content);
    expect(saved.preview).toBe(content.slice(0, PASTE_TEXT_PREVIEW_CHARS));
  });
});

describe('PastedTextStore.sweep', () => {
  const AGE_MS = 30 * 24 * 60 * 60 * 1_000;

  it('贴了没发的超龄行删文件销账; 年轻的保留', async () => {
    const stale = await store.savePastedText(sessionId, '旧'.repeat(PASTE_TEXT_MIN_CHARS));
    const young = await store.savePastedText(sessionId, '新'.repeat(PASTE_TEXT_MIN_CHARS));
    database.sqlite.prepare(
      'UPDATE attachment_pasted_texts SET created_at = ? WHERE path = ?',
    ).run(Date.now() - 60 * 24 * 60 * 60 * 1_000, stale.path);

    const report = await store.sweep(sessionId, AGE_MS);

    expect(report.deletedFiles).toBe(1);
    expect(repo.listBySession(sessionId).map((row) => row.path)).toEqual([young.path]);
  });
});
