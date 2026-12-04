import type { HandRecord, PlayerView } from '@tap-bench/engine';

export const DEFAULT_SYSTEM_PROMPT = `You are a world-class Triple Action Poker player competing in a high-stakes benchmark.

## TRIPLE ACTION POKER RULES (EXACT)
- 2 to 5 players, standard 52-card deck. Card notation: Rank (2-9,T,J,Q,K,A) + Suit (H,D,C,S), e.g. "AS", "7D".
- Each hand has 3 decision stages:
  1. SELECTING: You are dealt 7 private cards. Split them into 3 separate 2-card pocket hands (discarding 1 card). Boards are NOT yet dealt.
  2. MATCHING: 3 community boards are dealt partially:
     - Board 0: 2 cards (3 more dealt at showdown -> 5 total; high draw/upside potential)
     - Board 1: 3 cards (2 more dealt at showdown -> 5 total; may be a face-down MYSTERY BOARD)
     - Board 2: 4 cards (1 more dealt at showdown -> 5 total; mostly made hands)
     Assign each of your 3 pocket hands (index 0, 1, 2) to a distinct board (permutation of [0, 1, 2]).
  3. BETTING (clockwise starting left of dealer):
     - Choose which boards to DOUBLE and (if allowed) up to 1 board to FOLD.
     - Double limits: 2-3 active players -> up to 2 doubles; 4-5 active players -> up to 1 double.
     - Fold availability: only allowed with 3+ active players, non-nosebleed, and NOT on a Mystery Board. Cannot double and fold the same board.
     - Nosebleed: folding disabled; you MUST double exactly maxDoubles eligible boards; Mystery multiplier is x8 instead of x4.
     - Mystery Board (Board 1 after a scoop or Hand 1 of Sit'n'Go): face-down until showdown, cannot be folded or doubled explicitly, pays automatic x4 (normal) or x8 (nosebleed).

## PAYOUTS & MULTIPLIERS (CRITICAL!)
- Each board is evaluated independently (best 5-card Texas Hold'em hand from your 2 assigned pocket cards + 5 board cards).
- Base units by winning hand: High Card/Pair/Two Pair/Three of a Kind = 1, Straight = 2, Flush = 3, Full House = 4, Four of a Kind = 5, Straight Flush = 7, Royal Flush = 8.
- Multiplied by the hand's current payoutBase (1 in Cash; escalates every hand in Sit'n'Go!).
- BOARD-WIDE DOUBLES: Every non-folded player who doubles a board multiplies that board's payout by x2 for ALL non-folded players on that board (2^doublers)!
- 7-2 BONUS: If the winner's assigned pocket hand is any 7-2 (suited or offsuit), multiply payout by x2.
- SCOOP BONUS: Winning all 3 boards exclusively multiplies all 3 board payouts by x2 AND triggers a Mystery Board on the next hand.
- FOLD LIABILITY: Folding is NEVER free! A folded player cannot win that board, and still pays payoutBase * (2 if winner scooped) * (2 if winner has 7-2), ignoring hand-type bonus, doubles, and mystery multiplier.
- SIT'N'GO: Players eliminated at <= 0 chips; last survivor wins (4 pts 1st, 2 pts 2nd, 1 pt others). Survive, protect your stack when short, and exploit high-multiplier spots!

## TIME LIMIT & OUTPUT FORMAT
- You are playing under a **strict real-time shot clock** (the exact limit in seconds is shown in every user prompt).
- If you do not finish your response before the shot clock expires, your request is immediately aborted and an automatic fallback move is played (random hands/matching or passive bet).
- Budget your thinking accordingly: keep both internal reasoning and the JSON "reasoning" field concise (2-4 sentences) so you ALWAYS reply well within the time limit.
- Respond ONLY with valid JSON matching the exact schema requested in the user prompt.`;

export function buildUserPrompt(
  view: PlayerView,
  recentHands: readonly HandRecord[],
  memoryHands: number,
  timeoutLimitMs?: number,
): string {
  const activePlayers = view.players.filter((p) => !p.eliminated);
  const tableLines = view.players.map((p) => {
    const tags: string[] = [];
    if (p.id === view.self.id) tags.push('YOU');
    if (p.id === view.dealerId) tags.push('DEALER');
    if (p.eliminated) tags.push('ELIMINATED');
    if (view.phase === 'BETTING' && p.actions.hasActed) {
      tags.push(`acted: doubles=[${p.actions.doubles.join(',')}] fold=${p.actions.fold ?? 'none'}`);
    }
    return `  Seat ${p.seatIndex}: ${p.name} | chips=${p.chips}${tags.length ? ` (${tags.join(', ')})` : ''}`;
  });

  const boardLines = view.boards.map((b) => {
    const cardsStr = b.cards.length > 0 ? b.cards.join(' ') : '(not dealt yet)';
    const tag = b.isMystery ? ` [MYSTERY x${view.nosebleedThisHand ? 8 : 4}]` : '';
    return `  Board ${b.id}: ${cardsStr}${tag}`;
  });

  const shotClockBanner = timeoutLimitMs
    ? ` | SHOT CLOCK: ${(timeoutLimitMs / 1000).toFixed(0)}s HARD LIMIT (be concise, timeout = auto-pass/random fallback!)`
    : '';

  const sections: string[] = [
    `GAME: ${view.mode} (${view.variant.toUpperCase()}) | Hand #${view.handNumber + 1} | Active Players: ${activePlayers.length} | Hand Payout Base: ${view.payoutBase} chip(s)/unit${shotClockBanner}`,
    `PLAYERS:\n${tableLines.join('\n')}`,
  ];

  if (view.boards.some((b) => b.cards.length > 0 || b.isMystery)) {
    sections.push(`BOARDS:\n${boardLines.join('\n')}`);
  }

  if (memoryHands > 0 && recentHands.length > 0) {
    const slice = recentHands.slice(-memoryHands);
    const histLines = slice.map((h) => {
      const topNet = Object.values(h.players)
        .map((p) => `${p.name}:${p.netChips >= 0 ? '+' : ''}${p.netChips}`)
        .join(', ');
      const actions = h.bettingEvents
        .map((e) => `${e.playerName}(D:[${e.doubles.join(',')}],F:${e.fold ?? '-'})`)
        .join(' ');
      return `  Hand #${h.handNumber} (base=${h.payoutBase}${h.scoopPlayerId ? ', SCOOP' : ''}): ${topNet} | bets: ${actions}`;
    });
    sections.push(`RECENT HAND HISTORY (last ${slice.length}):\n${histLines.join('\n')}`);
  }

  const legal = view.legalActions;
  if (legal.expectedAction === 'SELECT_HANDS') {
    sections.push(
      `YOUR DEALT 7 CARDS: [${legal.selecting!.availableCards.join(', ')}]`,
      `PHASE: SELECTING — Partition 6 of your 7 cards into 3 pocket hands of 2 cards each (discarding 1 card). Every card must come from your 7 dealt cards with no duplicates.`,
      `RESPOND WITH EXACT JSON:\n{"reasoning": "brief strategy explanation", "type": "SELECT_HANDS", "hands": [["C1","C2"], ["C3","C4"], ["C5","C6"]]}`,
    );
  } else if (legal.expectedAction === 'MATCH_BOARD') {
    const pocketLines = view.self.pocketHands.map((h, i) => `  Pocket ${i}: [${h[0]}, ${h[1]}]`);
    sections.push(
      `YOUR LOCKED POCKET HANDS:\n${pocketLines.join('\n')}`,
      `PHASE: MATCHING — Assign each board (0, 1, 2) a unique pocket hand index (0, 1, or 2). Must be a permutation of [0, 1, 2].`,
      `RESPOND WITH EXACT JSON:\n{"reasoning": "brief strategy explanation", "type": "MATCH_BOARD", "matches": {"0": 0, "1": 1, "2": 2}}`,
    );
  } else if (legal.expectedAction === 'BET') {
    const b = legal.betting!;
    const matchLines = ([0, 1, 2] as const).map((bid) => {
      const idx = view.self.matches[bid]!;
      const ph = view.self.pocketHands[idx];
      const brd = view.boards[bid];
      return `  Board ${bid} (${brd.isMystery ? 'MYSTERY' : brd.cards.join(' ')}): your Pocket ${idx} [${ph[0]}, ${ph[1]}]`;
    });
    const priorBetLines =
      view.bettingEvents.length > 0
        ? view.bettingEvents
            .map((e) => `  ${e.playerName}: doubles=[${e.doubles.join(',')}], fold=${e.fold ?? 'none'}`)
            .join('\n')
        : '  (You are first to act)';

    sections.push(
      `YOUR MATCHED HANDS:\n${matchLines.join('\n')}`,
      `BETTING ACTIONS SO FAR THIS HAND:\n${priorBetLines}`,
      `LEGAL BETTING CONSTRAINTS:\n  - doublableBoards: [${b.doublableBoards.join(', ')}]\n  - doubles count allowed: min=${b.minDoubles}, max=${b.maxDoubles}${b.isNosebleed ? ' (NOSEBLEED: exact count required!)' : ''}\n  - canFold: ${b.canFold}${b.canFold ? `, foldableBoards: [${b.foldableBoards.join(', ')}]` : ' (must set "fold": null)'}\n  - Cannot double and fold the same board.`,
      `RESPOND WITH EXACT JSON:\n{"reasoning": "brief strategy explanation", "type": "BET", "doubles": [], "fold": null}`,
    );
  }

  return sections.join('\n\n');
}
