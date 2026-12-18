import { z } from 'zod';
import { buildTool, contextOk, type ToolInvocation } from '@ema-agent/tools';
import { BuiltinTools } from '../../builtin-tool-identity.js';
import { fetchPublicPage } from './network/http-client.js';
import { WEB_FETCH_DESCRIPTION } from './prompt.js';
import { webRequestFailure } from './network/web-requests.js';
import type { WebDownload } from './storage/web-downloads.js';

const MAX_RESPONSE_CHARS = 100_000;

const inputSchema = z.object({
  url: z.url().describe('HTTP or HTTPS URL to fetch.'),
  max_length: z
    .number()
    .int()
    .min(1)
    .max(MAX_RESPONSE_CHARS)
    .optional()
    .default(MAX_RESPONSE_CHARS)
    .describe('Maximum characters of text content to return. Does not truncate binary downloads or their notices.'),
  start_index: z
    .number()
    .int()
    .min(0)
    .optional()
    .default(0)
    .describe('Character offset to start reading text from (for pagination). Does not apply to binary downloads.'),
  raw: z
    .boolean()
    .default(false)
    .describe('Return decoded source text without HTML extraction or Markdown conversion.'),
}).strict();

type WebFetchInput = z.infer<typeof inputSchema>;

export interface WebFetchResult {
  /** 重定向后的最终 URL, 分页读取仍使用同一个结果地址. */
  url: string;
  /** 原始响应体字节数, 供 UI 展示接收体积. */
  bytes: number;
  code: number;
  codeText: string;
  /** 分页后的正文或完整的下载说明. 下载说明不受正文分页参数影响. */
  content: string;
  truncated: boolean;
  totalLength: number;
  download?: WebDownload;
  /** 该跨来源目标未被请求, 需要另一次 WebFetch 权限检查. */
  redirectTo?: string;
}

export const WebFetchTool = buildTool<WebFetchInput, WebFetchResult, void>({
  id: BuiltinTools.WebFetch.id,
  name: BuiltinTools.WebFetch.name,
  description: WEB_FETCH_DESCRIPTION,
  // 业务上限是 100K 个 UTF-16 字符单元, 按每单元至多 3 个 UTF-8 字节计算结果预算.
  maxResultBytes: 300_000,

  inputSchema,
  isConcurrencySafe: () => true,

  getToolUseSummary: (input) => input.url,

  validateInput(input) {
    // 只校验合法 HTTP/HTTPS 地址, 是否批准访问交给权限规则.
    try {
      const url = new URL(input.url);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('bad protocol');
      }
      return { valid: true };
    } catch {
      return {
        valid: false,
        code: 'web_fetch/invalid_url',
        message: 'URL 必须是合法的 http/https 地址.',
      };
    }
  },

  // 用户权限规则优先于预批准域名, 其余请求交给通用工具权限流程.
  async checkPermissions(input) {
    return { kind: 'webFetch', url: input.url };
  },

  validateContext() {
    return contextOk(undefined);
  },

  async execute(
    input: WebFetchInput,
    _context: void,
    invocation: ToolInvocation,
  ): Promise<WebFetchResult> {
    const { url, max_length, start_index, raw } = input;
    let page;
    try {
      page = await fetchPublicPage(url, invocation.signal, { raw, sessionId: invocation.sessionId });
    } catch (error) {
      throw webRequestFailure(error, invocation.signal);
    }

    const totalLength = page.content.length;
    const notice = Boolean(page.download || page.redirectTo);
    const truncated = !notice && start_index + max_length < totalLength;
    let content = page.content;
    if (!notice) {
      content = page.content.slice(start_index, start_index + max_length);
      if (truncated) {
        content += `\n[Output truncated: ${totalLength.toLocaleString()} chars -> ${max_length.toLocaleString()} chars shown. Use start_index to paginate.]`;
      }
    }

    return {
      url: page.finalUrl,
      bytes: page.bytes,
      code: page.status,
      codeText: page.statusText,
      content,
      truncated,
      totalLength,
      ...(page.download ? { download: page.download } : {}),
      ...(page.redirectTo ? { redirectTo: page.redirectTo } : {}),
    };
  },

  // 模型接收正文或下载说明, HTTP 状态和体积由工具卡消费.
  mapResultToModelContent(output) {
    return output.content;
  },
});

