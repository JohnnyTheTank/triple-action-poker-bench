import React from 'react';
import type { HandRecord, ReplayGameData } from '../types';

interface ChipChartProps {
  players: ReplayGameData['players'];
  hands: HandRecord[];
  currentHandIndex: number;
  onSelectHand: (index: number) => void;
}

const PALETTE = ['#34d399', '#60a5fa', '#f59e0b', '#f472b6', '#a78bfa'];

export const ChipChart: React.FC<ChipChartProps> = ({
  players,
  hands,
  currentHandIndex,
  onSelectHand,
}) => {
  if (hands.length === 0) {
    return <div className="p-4 text-sm text-slate-400">No hands recorded yet.</div>;
  }

  const orderedPlayers = [...players].sort((a, b) => a.seatIndex - b.seatIndex);
  const startStack =
    hands[0]?.players[orderedPlayers[0]?.playerId]?.chipsBefore ?? 225;

  // Build series per player: index 0 = start, index i+1 = after hand i
  const series = orderedPlayers.map((p, idx) => {
    const points: number[] = [startStack];
    let lastVal = startStack;
    for (const h of hands) {
      const hp = h.players[p.playerId];
      if (hp) {
        lastVal = hp.chipsAfter;
      }
      points.push(lastVal);
    }
    return {
      playerId: p.playerId,
      name: p.name,
      color: PALETTE[idx % PALETTE.length],
      points,
    };
  });

  const allVals = series.flatMap((s) => s.points);
  const minVal = Math.min(0, ...allVals);
  const maxVal = Math.max(startStack * 1.5, ...allVals);
  const range = Math.max(1, maxVal - minVal);

  const width = 460;
  const height = 210;
  const padL = 42;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxX = hands.length;

  const toX = (i: number) => padL + (i / Math.max(1, maxX)) * plotW;
  const toY = (v: number) => padT + plotH - ((v - minVal) / range) * plotH;

  const zeroY = toY(0);
  const activeX = toX(currentHandIndex + 1);

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
          {/* Horizontal grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const v = Math.round(minVal + frac * range);
            const y = toY(v);
            return (
              <g key={frac}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1e293b" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" fill="#64748b" fontSize="9">
                  {v}
                </text>
              </g>
            );
          })}

          {/* Zero line */}
          <line x1={padL} y1={zeroY} x2={width - padR} y2={zeroY} stroke="#475569" strokeDasharray="3 3" strokeWidth="1" />

          {/* Current hand highlight vertical line */}
          <line x1={activeX} y1={padT} x2={activeX} y2={height - padB} stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="3 2" />

          {/* Player lines */}
          {series.map((s) => {
            const pathD = s.points
              .map((v, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`)
              .join(' ');
            const curV = s.points[currentHandIndex + 1] ?? s.points[s.points.length - 1];
            return (
              <g key={s.playerId}>
                <path d={pathD} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinejoin="round" />
                <circle cx={activeX} cy={toY(curV)} r="3.5" fill={s.color} stroke="#0f172a" strokeWidth="1.2" />
              </g>
            );
          })}

          {/* Clickable hand hit zones */}
          {hands.map((h, idx) => (
            <rect
              key={h.handNumber}
              x={toX(idx + 0.5)}
              y={padT}
              width={Math.max(4, plotW / Math.max(1, maxX))}
              height={plotH}
              fill="transparent"
              className="cursor-pointer"
              onClick={() => onSelectHand(idx)}
            />
          ))}

          {/* X-axis labels */}
          <text x={padL} y={height - 6} fill="#64748b" fontSize="9">Start</text>
          <text x={width - padR} y={height - 6} textAnchor="end" fill="#64748b" fontSize="9">
            Hand #{hands.length}
          </text>
        </svg>
      </div>

      {/* Legend */}
      <div className="grid grid-cols-2 gap-1.5 text-xs">
        {series.map((s) => {
          const curChips = s.points[currentHandIndex + 1] ?? 0;
          return (
            <div key={s.playerId} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5">
              <span className="flex items-center gap-2 truncate">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="truncate font-medium text-slate-200">{s.name}</span>
              </span>
              <span className={`font-mono font-semibold ${curChips <= 0 ? 'text-rose-400' : 'text-emerald-300'}`}>
                {curChips}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
