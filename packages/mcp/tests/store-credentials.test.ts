import { describe, expect, it } from 'vitest';
import { McpServerConflictError } from '../src/errors.js';
import { McpServerStore } from '../src/store.js';

function memoryRepo() {
  const rows = new Map<string, Record<string, unknown>>();
  return {
    rows,
    findByName: (name: string) => [...rows.values()].find((r) => r.name === name) ?? null,
    insert: (row: Record<string, unknown>) => { rows.set(row.id as string, row); },
    update: (id: string, patch: Record<string, unknown>) => {
      const row = rows.get(id);
      if (!row) return;
      for (const [key, value] of Object.entries(patch)) {
        // 模拟 Repo 将 camelCase 字段映射到 snake_case 列.
        const col = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
        row[col] = value;
      }
    },
    deleteById: (id: string) => { rows.delete(id); },
    listSettings: () => [...rows.values()].map((row) => ({
      id: row.id,
      name: row.name,
      install_source: row.install_source,
      market_entry_id: row.market_entry_id,
      config_json: row.config_json,
      enabled: row.enabled,
      auth_type: row.auth_type ?? 'none',
      cached_tool_count: typeof row.tools_cache === 'string'
        ? (JSON.parse(row.tools_cache) as unknown[]).length
        : 0,
    })),
    listEnabled: () => [...rows.values()].filter((r) => r.enabled === 1),
  };
}

describe('McpServerStore 凭据边界', () => {
  it('stdio env 值明文落库,读取回原值', () => {
    const repo = memoryRepo();
    const store = new McpServerStore(repo as never);

    store.create('github', {
      type: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_TOKEN: 'ghp_secret', DEBUG: '1' },
    });

    const persisted = JSON.parse(repo.findByName('github')!.config_json as string);
    expect(persisted.env.GITHUB_TOKEN).toBe('ghp_secret');
    expect(persisted.env.DEBUG).toBe('1');

    const record = store.findByName('github')!;
    expect(record.config).toMatchObject({
      type: 'stdio',
      env: { GITHUB_TOKEN: 'ghp_secret', DEBUG: '1' },
    });
  });

  it('http headers 值明文落库,读取回原值', () => {
    const repo = memoryRepo();
    const store = new McpServerStore(repo as never);

    store.create('remote', {
      type: 'http',
      url: 'https://mcp.example.com/x/mcp',
      headers: { Authorization: 'Bearer tok_123' },
    });

    const persisted = JSON.parse(repo.findByName('remote')!.config_json as string);
    expect(persisted.headers.Authorization).toBe('Bearer tok_123');

    expect(store.findByName('remote')!.config).toMatchObject({
      type: 'http',
      headers: { Authorization: 'Bearer tok_123' },
    });
  });

  it('create 拒绝同名重复, update 沿用既有 id 并覆盖配置', () => {
    const repo = memoryRepo();
    const store = new McpServerStore(repo as never);

    const createdId = store.create('s', { type: 'http', url: 'https://a.example/mcp', headers: { 'X-Key': 'one' } });
    expect(() => store.create('s', { type: 'http', url: 'https://b.example/mcp' }))
      .toThrow(McpServerConflictError);

    store.update('s', { type: 'http', url: 'https://b.example/mcp', headers: { 'X-Key': 'two' } });

    expect(store.listSummaries()).toHaveLength(1);
    const updated = store.findByName('s')!;
    expect(updated.id).toBe(createdId);
    expect(updated.config).toMatchObject({
      url: 'https://b.example/mcp',
      headers: { 'X-Key': 'two' },
    });
  });

  it('固定市场 provenance 往返', () => {
    const repo = memoryRepo();
    const store = new McpServerStore(repo as never);

    store.create('marked', { type: 'http', url: 'https://a.example/mcp' }, {
      sourceKind: 'official',
      marketEntryId: 'io.example/x',
    });
    expect(store.findByName('marked')!.provenance).toEqual({
      sourceKind: 'official',
      marketEntryId: 'io.example/x',
    });
  });
});
