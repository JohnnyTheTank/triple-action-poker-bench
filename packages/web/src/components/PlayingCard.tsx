import React from 'react';

interface PlayingCardProps {
  code: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  faceDown?: boolean;
  highlight?: boolean;
  dimmed?: boolean;
  mystery?: boolean;
}

const SUIT_META: Record<string, { symbol: string; colorClass: string }> = {
  H: { symbol: '♥', colorClass: 'text-rose-600' },
  D: { symbol: '♦', colorClass: 'text-rose-600' },
  S: { symbol: '♠', colorClass: 'text-slate-900' },
  C: { symbol: '♣', colorClass: 'text-slate-900' },
};

const SIZE_CLASSES: Record<NonNullable<PlayingCardProps['size']>, string> = {
  xs: 'w-6 h-8 text-[10px] rounded',
  sm: 'w-8 h-11 text-xs rounded-md',
  md: 'w-11 h-15 text-sm rounded-lg',
  lg: 'w-13 h-18 text-base rounded-lg',
};

export const PlayingCard: React.FC<PlayingCardProps> = ({
  code,
  size = 'md',
  faceDown = false,
  highlight = false,
  dimmed = false,
  mystery = false,
}) => {
  const sizeCls = SIZE_CLASSES[size];

  if (faceDown || code === '??') {
    return (
      <div
        className={`${sizeCls} relative inline-flex items-center justify-center border font-bold select-none shadow-md transition-transform ${
          mystery
            ? 'border-purple-400/70 bg-gradient-to-br from-purple-900 via-indigo-950 to-slate-900 text-purple-200'
            : 'border-slate-500/60 bg-gradient-to-br from-slate-800 to-slate-950 text-slate-400'
        } ${dimmed ? 'opacity-40' : ''}`}
      >
        <span className="text-[11px]">{mystery ? '?' : '✦'}</span>
      </div>
    );
  }

  const rank = code[0] === 'T' ? '10' : code[0];
  const suit = SUIT_META[code[1]] ?? { symbol: '?', colorClass: 'text-slate-800' };

  return (
    <div
      className={`${sizeCls} relative inline-flex flex-col items-center justify-between bg-gradient-to-b from-white to-slate-100 px-1 py-0.5 font-bold select-none shadow-md border transition-all ${
        highlight
          ? 'border-amber-400 ring-2 ring-amber-400/80 -translate-y-1 shadow-amber-500/30'
          : 'border-slate-300'
      } ${dimmed ? 'opacity-35 grayscale' : ''}`}
    >
      <span className={`self-start leading-none tracking-tighter ${suit.colorClass}`}>{rank}</span>
      <span className={`leading-none ${size === 'xs' ? 'text-xs' : size === 'sm' ? 'text-sm' : 'text-lg'} ${suit.colorClass}`}>
        {suit.symbol}
      </span>
    </div>
  );
};
