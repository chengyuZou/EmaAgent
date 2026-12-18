import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { assembleToolPool } from '../src/assembly/assemble-tool-pool.js';
import { ToolRegistry } from '../src/assembly/tool-registry.js';
import { buildTool } from '../src/definition/build-tool.js';
import { contextFail, contextOk } from '../src/definition/tool.js';
import type { ToolUseContext } from '../src/interface/tool-use-context.js';


function makeTool(
  id: string,
  name: string,
  capability: 'always' | 'workspace' | 'askUser',
  origin: { kind: 'builtin' } | {
    kind: 'mcp';
    serverName: string;
    serverToolName: string;
  } = { kind: 'builtin' },
) {
  return buildTool({
    id,
    name,
    origin,
    description: `${name} description`,
    inputSchema: z.object({}),
    validateContext: (context: ToolUseContext) => {
      if (capability === 'workspace' && !context.cwd) {
        return contextFail('缺少工作区');
      }
      if (capability === 'askUser' && !context.askUser) {
        return contextFail('缺少用户问询端口');
      }
      return contextOk({});
    },

    isConcurrencySafe: () => true,
    checkPermissions: async () => ({ kind: 'tool' as const, defaultDecision: 'allow' as const }),
    execute: async () => 'ok',
  });
}

describe('assembleToolPool', () => {
  it('装配不检查执行环境, 并复用原 Tool 对象', () => {
    const registry = new ToolRegistry();
    const always = makeTool('builtin.always', 'Always', 'always');
    const workspace = makeTool('builtin.workspace', 'Workspace', 'workspace');
    registry.register(always);
    registry.register(workspace);
    const ask = makeTool('builtin.ask', 'Ask', 'askUser');
    registry.register(ask);

    const pool = assembleToolPool(registry);

    expect(pool.tools).toEqual([always, ask, workspace]);
    expect(pool.get('Always')).toBe(always);
    expect(pool.get('Ask')).toBe(ask);
    expect(Object.isFrozen(pool.tools)).toBe(true);
  });

  it('Builtin 是稳定前缀,MCP 按原始来源形成稳定后缀', () => {
    const registry = new ToolRegistry();
    const mcpZ = makeTool(
      'mcp.z',
      'mcp__z__read',
      'always',
      { kind: 'mcp', serverName: 'z', serverToolName: 'read' },
    );
    const builtinZ = makeTool('builtin.z', 'Zed', 'always');
    const builtinA = makeTool('builtin.a', 'Alpha', 'always');
    const mcpA = makeTool(
      'mcp.a',
      'mcp__a__read',
      'always',
      { kind: 'mcp', serverName: 'a', serverToolName: 'read' },
    );
    registry.register(builtinZ);
    registry.register(builtinA);
    registry.registerMcpBatch([mcpZ, mcpA]);

    expect(assembleToolPool(registry).tools)
      .toEqual([builtinA, builtinZ, mcpA, mcpZ]);
  });

  it('Registry 热更新不改变已建立的Turn ToolPool', () => {
    const registry = new ToolRegistry();
    const first = makeTool(
      'mcp.remote.read',
      'mcp__remote__read',
      'always',
      { kind: 'mcp', serverName: 'remote', serverToolName: 'read' },
    );
    registry.registerMcpBatch([first]);
    const currentTurn = assembleToolPool(registry);

    const reconnected = makeTool(
      'mcp.remote.read',
      'mcp__remote__read',
      'always',
      { kind: 'mcp', serverName: 'remote', serverToolName: 'read' },
    );
    registry.registerMcpBatch([reconnected]);
    const nextTurn = assembleToolPool(registry);

    expect(currentTurn.get(first.name)).toBe(first);
    expect(nextTurn.get(first.name)).toBe(reconnected);
  });
});
