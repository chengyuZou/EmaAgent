import type { JSX } from 'react';
import { Markdown } from '@ema-agent/ui';
import type { SkillToolResult } from './skill-tool.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asSkillToolResult(data: unknown): SkillToolResult | null {
  if (!isRecord(data)) return null;
  if (typeof data['name'] !== 'string' || typeof data['path'] !== 'string' || typeof data['instructions'] !== 'string') return null;
  return data as unknown as SkillToolResult;
}

export function skillResultCopyText(data: unknown): string | null {
  return asSkillToolResult(data)?.instructions ?? null;
}

export function SkillArgsView({ args }: { args: unknown }): JSX.Element | null {
  if (!isRecord(args) || typeof args['name'] !== 'string' || typeof args['path'] !== 'string') return null;
  return (
    <span className="font-mono text-xs text-[var(--ema-text-secondary)]">
      {args['name']} · {args['path']}
    </span>
  );
}

export function SkillResultView({ data }: { data: unknown }): JSX.Element | null {
  const result = asSkillToolResult(data);
  if (!result) return null;

  return (
    <div className="ema-tool-text-scroll ema-tool-result-details flex flex-col gap-1">
      <span className="text-[11px] text-[var(--ema-text-tertiary)]">
        已加载技能 {result.name}{result.version ? ` · v${result.version}` : ''}
      </span>
      <div className="text-[11px]">
        <Markdown source={result.instructions} />
      </div>
    </div>
  );
}
