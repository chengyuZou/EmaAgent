import type { ToolResultContentPart } from '@ema-agent/llm';
import type { ToolPermissionCheck } from '@ema-agent/permission';
import type { z } from 'zod';
import type { ToolInvocation } from './tool-invocation.js';
import type { ToolUseContext } from '../interface/tool-use-context.js';

/** 工具实现的可信来源;MCP 身份始终使用 Server 返回的原始名称. */
export type ToolOrigin =
  | { readonly kind: 'builtin' }
  | {
      readonly kind: 'mcp';
      readonly serverName: string;
      readonly serverToolName: string;
    };

/** validateContext 的校验与投影结果;成功时只交出工具真正需要的能力. */
export type ToolContextValidation<TContext> =
  | { readonly valid: true; readonly context: TContext }
  | { readonly valid: false; readonly reason: string };

/** Schema 解析后的业务校验结果;失败会在权限询问前返回给模型. */
export type ToolInputValidationResult =
  | { readonly valid: true }
  | {
      readonly valid: false;
      readonly message: string;
      readonly code?: string;
    };

/** 工具执行期间产生的增量进度;完成结果仍由 execute 的 Promise 唯一返回. */
export type ToolProgressCallback<TProgress> = (progress: TProgress) => void;

/**
 * Tool 是工具系统唯一的作者契约和可执行契约.
 *
 * ToolUseContext 是宿主能力全集;具体工具必须通过 validateContext 投影出窄
 * TContext.ToolInvocation 只描述本次调用身份与取消,不承载业务能力.
 */
export interface Tool<TInput, TOutput, TContext, TProgress = never> {
  /** 权限,日志和恢复使用的稳定内部身份,不随模型展示名称变化. */
  readonly id: string;
  /** 发送给模型并用于匹配 tool_use 的名称. */
  readonly name: string;
  readonly origin: ToolOrigin;
  /** 写给模型看的用途与使用约束,不承担批准卡片的简短摘要 */
  readonly description: string;
  /** 根据规范化输入生成批准卡片摘要. */
  readonly getToolUseSummary?: (input: TInput) => string | undefined;
  /** 所有模型输入必须先通过该 Schema,注册表不会直接执行原始参数. */
  readonly inputSchema: z.ZodType<TInput, unknown>;
  /** MCP 等已有可信 JSON Schema 的工具可以覆盖 Zod 派生结果. */
  readonly inputJsonSchemaOverride?: Readonly<Record<string, unknown>>;
  /** 模型可见结果超过该 UTF-8 字节数时由结果层落盘. */
  readonly maxResultBytes: number;

  /**
   * 真正调用前检查宿主能力, 并取出该工具需要的执行环境.
   * valid:false 时返回 tool/context_unavailable, 不进入权限询问和执行.
   */
  readonly validateContext: (context: ToolUseContext) => ToolContextValidation<TContext>;

  /** Schema 只检查结构;路径,文件状态等业务规则在 Permission 之前检查. */
  readonly validateInput?: (
    input: TInput,
    context: TContext,
    invocation: ToolInvocation,
  ) => ToolInputValidationResult | Promise<ToolInputValidationResult>;

  /** true 表示可与其他并发安全工具同时执行; false 表示必须独占执行. */
  readonly isConcurrencySafe: (input: TInput) => boolean;
  /** AskUser 等工具会暂停当前 Turn;普通权限审批不属于工具交互. */
  readonly requiresUserInteraction: (input: TInput) => boolean;

  /**
   * 提供本次调用的路径, 命令或操控状态等信息.
   * Permission 在包内调用此入口并统一判断规则; 工具不读取规则或保存批准.
   */
  readonly checkPermissions: (
    input: TInput,
    context: TContext,
  ) => Promise<ToolPermissionCheck>;

  /** 工具只取得窄业务 Context,调用身份和自己的进度出口. */
  readonly execute: (
    input: TInput,
    context: TContext,
    invocation: ToolInvocation,
    onProgress?: ToolProgressCallback<TProgress>,
  ) => Promise<TOutput>;

  /**
   * 把 TOutput 投影为模型可见内容,执行期调用一次并持久化.
   * 缺省时执行层按"string 原样,其余 JSON 化"处理--简单工具零样板;
   * 复杂工具必须自定义(FileEdit 只报"修改成功",FileRead 图片给图片块),
   * 不得把 UI/审计专用数据混进模型内容.
   */
  readonly mapResultToModelContent?: (output: TOutput) => string | ToolResultContentPart[];
}

/** 投影成功,携带具体 Tool 真正需要的窄 Context. */
export const contextOk = <T>(context: T): ToolContextValidation<T> =>
  ({ valid: true, context });

/** 投影失败意味着宿主没有提供该 Tool 必需的业务能力. */
export const contextFail = <T = never>(reason: string): ToolContextValidation<T> =>
  ({ valid: false, reason });

// 注册和调度需要容纳不同参数类型的工具. 每次调用仍由自己的 Schema 校验输入.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = Tool<any, any, any, any>;
