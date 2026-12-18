import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ToolRegistry } from '@ema-agent/tools';
import type { McpServerStore } from '../src/store.js';
import type { McpServerRecord } from '../src/types.js';

const connection = vi.hoisted(() => ({
  openConnection: vi.fn(),
}));

vi.mock('../src/connections/connection.js', () => ({
  openConnection: connection.openConnection,
}));

import { McpServerManager } from '../src/server-manager.js';

interface FakeClient extends Client {
  onclose?: () => void;
  onerror?: (error: Error) => void;
}

function server(config: McpServerRecord['config'] = { type: 'stdio', command: 'mock-mcp-server', args: [] }): McpServerRecord {
  return {
    id: 'server-local',
    name: 'local',
    provenance: { sourceKind: 'manual' },
    config,
    enabled: true,
    authType: 'none',
  };
}

function openedConnection() {
  const client = {
    listTools: vi.fn(async () => ({
      tools: [{
        name: 'search',
        description: 'Search',
        inputSchema: { type: 'object' },
      }],
    })),
    setNotificationHandler: vi.fn(),
    callTool: vi.fn(async () => ({
      content: [{ type: 'text', text: 'ok' }],
    })),
    close: vi.fn(async () => undefined),
  } as unknown as FakeClient;
  return {
    client,
    cleanup: vi.fn(async () => {
      client.onclose?.();
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => vi.useRealTimers());

describe('McpServerManager 连接生命周期', () => {
  it('列表只返回工具数量, 单项详情才返回工具 schema', async () => {
    const cachedTool = {
      serverToolName: 'cached-search',
      qualifiedName: 'mcp__local__cached_search',
      originalServerName: 'local',
      description: 'Cached search',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      reportedDestructive: false,
    };
    const record = { ...server(), cachedTools: [cachedTool] };
    const store = {
      findByName: vi.fn(() => record),
      listEnabled: vi.fn(() => [record]),
      listSummaries: vi.fn(() => [{
        id: record.id,
        name: record.name,
        provenance: record.provenance,
        config: record.config,
        enabled: record.enabled,
        authType: record.authType,
        cachedToolCount: 1,
      }]),
      cacheTools: vi.fn(),
    } as unknown as McpServerStore;
    const toolRegistry = new ToolRegistry();
    const registry = new McpServerManager(store, toolRegistry);
    registry.registerCachedToolsOnStartup();
    expect(toolRegistry.has(cachedTool.qualifiedName)).toBe(true);

    expect(registry.listServers()).toEqual([{
      id: 'server-local',
      name: 'local',
      provenance: { sourceKind: 'manual' },
      config: record.config,
      enabled: true,
      authType: 'none',
      connectionStatus: 'disconnected',
      toolCount: 1,
    }]);
    expect(registry.listServers()[0]).not.toHaveProperty('tools');
    expect(registry.getServer('local')).toMatchObject({
      connectionStatus: 'disconnected',
      toolCount: 1,
      tools: [cachedTool],
    });

    const opened = openedConnection();
    connection.openConnection.mockResolvedValueOnce(opened);
    await registry.connect('local');

    expect(toolRegistry.has(cachedTool.qualifiedName)).toBe(false);
    expect(toolRegistry.has('mcp__local__search')).toBe(true);

    expect(registry.listServers()[0]).toMatchObject({
      connectionStatus: 'connected',
      toolCount: 1,
    });
    expect(registry.getServer('local')?.tools[0]).toMatchObject({
      serverToolName: 'search',
      description: 'Search',
    });
  });

  it('Transport 意外关闭后标记 failed, 并在下一次调用时重新连接', async () => {
    const first = openedConnection();
    const second = openedConnection();
    connection.openConnection
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const store = {
      findByName: vi.fn(() => server()),
      cacheTools: vi.fn(),
    } as unknown as McpServerStore;
    const toolRegistry = new ToolRegistry();
    const registry = new McpServerManager(store, toolRegistry);

    await expect(registry.connect('local')).resolves.toMatchObject({
      status: 'connected',
    });
    expect(toolRegistry.has('mcp__local__search')).toBe(true);

    const crash = new Error('stdio child exited');
    first.client.onerror?.(crash);
    first.client.onclose?.();

    expect(registry.getServer('local')).toMatchObject({
      connectionStatus: 'failed',
      connectionError: 'stdio child exited',
    });
    expect(toolRegistry.has('mcp__local__search')).toBe(false);

    await expect(registry.callTool('local', 'search', {})).resolves.toEqual({
      content: [{ type: 'text', text: 'ok' }],
    });
    expect(registry.getServer('local')).toMatchObject({ connectionStatus: 'connected' });
    expect(connection.openConnection).toHaveBeenCalledTimes(2);
  });

  it('显式断开触发的 onclose 不得把 disconnected 改成 failed', async () => {
    const opened = openedConnection();
    connection.openConnection.mockResolvedValueOnce(opened);
    const store = {
      findByName: vi.fn(() => server()),
      cacheTools: vi.fn(),
    } as unknown as McpServerStore;
    const registry = new McpServerManager(store, new ToolRegistry());

    await registry.connect('local');
    await registry.disconnect('local');

    expect(registry.getServer('local')).toMatchObject({
      connectionStatus: 'disconnected',
      tools: [],
    });
  });

  it('HTTP 连接意外关闭后按 1/2/4/8/16 秒重试五次', async () => {
    vi.useFakeTimers();
    const first = openedConnection();
    connection.openConnection.mockResolvedValueOnce(first);
    connection.openConnection.mockRejectedValue(new Error('remote unavailable'));
    const record = server({ type: 'http', url: 'https://example.com/mcp' });
    const store = {
      findByName: vi.fn(() => record),
      cacheTools: vi.fn(),
    } as unknown as McpServerStore;
    const registry = new McpServerManager(store, new ToolRegistry());

    await registry.connect('local');
    first.client.onclose?.();
    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000]) {
      await vi.advanceTimersByTimeAsync(delay);
    }

    expect(connection.openConnection).toHaveBeenCalledTimes(6);
    expect(registry.getServer('local')).toMatchObject({ connectionStatus: 'failed' });
  });
});
