import React from 'react';

const HARNESS_META: Record<string, { label: string; className: string }> = {
  'claude-code': {
    label: 'Claude Code',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
  },
  antigravity: {
    label: 'Antigravity',
    className: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
  },
  opencode: {
    label: 'OpenCode',
    className: 'border-violet-500/40 bg-violet-500/15 text-violet-200',
  },
  codex: {
    label: 'Codex',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  },
  openrouter: {
    label: 'OpenRouter',
    className: 'border-slate-600/60 bg-slate-800/80 text-slate-300',
  },
};

export const HarnessBadge: React.FC<{ harness?: string | null; type?: string }> = ({ harness, type }) => {
  const effective = harness ?? (type === 'openrouter' ? 'openrouter' : null);
  if (!effective) return null;

  const meta = HARNESS_META[effective] ?? {
    label: effective,
    className: 'border-teal-500/40 bg-teal-500/15 text-teal-200',
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-tight ${meta.className}`}
    >
      {meta.label}
    </span>
  );
};
