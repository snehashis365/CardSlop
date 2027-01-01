import type { BotDifficulty, ConnectionStatus } from '../game/types';
import type { EventSoundSlot, MatchEventSounds } from '../game/soundboardData';

export type UnoColor = 'red' | 'yellow' | 'green' | 'blue';
export type UnoCardKind =
  | 'number'
  | 'skip'
  | 'reverse'
  | 'draw2'
  | 'wild'
  | 'wild4';

export interface UnoCard {
  id: string;
  color: UnoColor | 'wild';
  kind: UnoCardKind;
  value?: number; // 0..9 for number cards
}

export type UnoPhase =
  | 'lobby'
  | 'choosing_initial_color'
  | 'playing'
  | 'round_over'
  | 'game_over';

export interface UnoRules {
  maxPlayers: number;
  /** 0 = single-round quick game, 500 = official 500-point match */
  scoreTarget: 0 | 500;
  /** Default true per user preference; false = strict official */
  allowStacking: boolean;
  /** Default true: +2 only stacks on +2 and +4 only stacks on +4. False allows +4 on +2. */
  strictMatchingStacks: boolean;
  /** Default false (draw 1, play if valid or pass); true = draw until playable */
  drawUntilPlayable: boolean;
  /** Official Wild Draw Four bluff challenge rule */
  allowWild4Challenge: boolean;
  /** Official UNO call & +2 catch penalty */
  unoCallEnabled: boolean;
  /** Default true: auto-applies +2 after 2s grace if UNO isn't called; false = manual Catch button */
  autoUnoCatch: boolean;
  /** Disallow finishing on Skip/Reverse/+2/Wild/+4; calling UNO with only a power card gives +2 penalty */
  disallowPowerCardFinish: boolean;
  /** Multiplier for power/special cards in the deck (0.5 to 2.0, default 1.0 = official 108-card deck) */
  powerCardFrequency: number;
  turnTimerSec: 0 | 15 | 30 | 60;
}

export interface UnoPlayerServer {
  id: string;
  name: string;
  accentColor: string;
  avatarDataUrl: string | null;
  hand: UnoCard[];
  score: number;
  saidUno: boolean;
  connectionStatus: ConnectionStatus;
  isHost: boolean;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
}

export interface UnoPlayerPublic {
  id: string;
  name: string;
  accentColor: string;
  avatarDataUrl: string | null;
  handCount: number;
  score: number;
  saidUno: boolean;
  connectionStatus: ConnectionStatus;
  isHost: boolean;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
}

export interface PendingChallenge {
  offenderId: string;
  offenderName: string;
  victimId: string;
  previousColor: UnoColor;
  offenderHadColorMatch: boolean;
  drawCount: number;
}

export interface UnoRoundSummary {
  winnerId: string;
  winnerName: string;
  pointsAwarded: number;
  scoresByPlayer: Record<string, number>;
  /** Revealed hands at round end for fun wrap-up */
  remainingCounts: Record<string, number>;
}

export interface UnoLogEvent {
  id: string;
  ts: number;
  kind:
    | 'start'
    | 'play'
    | 'draw'
    | 'pass'
    | 'skip'
    | 'reverse'
    | 'draw2'
    | 'wild'
    | 'wild4'
    | 'stack'
    | 'uno'
    | 'catch'
    | 'reshuffle'
    | 'power_penalty'
    | 'challenge_win'
    | 'challenge_fail'
    | 'round_over'
    | 'game_over';
  actorId?: string;
  actorName?: string;
  targetId?: string;
  targetName?: string;
  color?: UnoColor;
  amount?: number;
  message: string;
}

export interface UnoState {
  roomId: string;
  sessionId: string | null;
  stateVersion: number;
  phase: UnoPhase;
  rules: UnoRules;
  players: UnoPlayerServer[];
  turnOrder: string[];
  activePlayerIndex: number;
  direction: 1 | -1;
  roundNumber: number;
  drawPile: UnoCard[];
  discardPile: UnoCard[];
  activeColor: UnoColor;
  /** Accumulated penalty draw from +2 / +4 stacking */
  pendingDraw: number;
  /** Type of card that started/continued the current draw stack */
  pendingDrawSource: 'draw2' | 'wild4' | null;
  /** Set when a player just drew 1+ cards and the last drawn card is playable */
  drawnCardId: string | null;
  /** Active Wild +4 challenge opportunity for the current player */
  pendingChallenge: PendingChallenge | null;
  /** Player who dropped to 1 card without pressing UNO; catchable after grace expires */
  unoCatchTargetId: string | null;
  /** Timestamp (ms) until which player has grace period to press UNO after playing */
  unoGraceUntil: number | null;
  turnDeadline: number | null;
  lastRoundSummary: UnoRoundSummary | null;
  winnerId: string | null;
  eventSounds?: MatchEventSounds;
  events: UnoLogEvent[];
  seq: number;
}

export interface UnoClientView {
  roomId: string;
  sessionId: string | null;
  stateVersion: number;
  phase: UnoPhase;
  rules: UnoRules;
  players: UnoPlayerPublic[];
  myHand: UnoCard[];
  turnOrder: string[];
  activePlayerIndex: number;
  direction: 1 | -1;
  roundNumber: number;
  drawCount: number;
  topDiscard: UnoCard | null;
  recentDiscards: UnoCard[];
  activeColor: UnoColor;
  pendingDraw: number;
  pendingDrawSource: 'draw2' | 'wild4' | null;
  drawnCardId: string | null;
  pendingChallenge: Omit<PendingChallenge, 'offenderHadColorMatch'> | null;
  unoCatchTargetId: string | null;
  unoGraceUntil: number | null;
  turnDeadline: number | null;
  lastRoundSummary: UnoRoundSummary | null;
  winnerId: string | null;
  eventSounds?: MatchEventSounds;
  events: UnoLogEvent[];
  seq: number;
}

export type UnoAction =
  | {
      type: 'JOIN_LOBBY';
      player: {
        id: string;
        name: string;
        accentColor: string;
        avatarDataUrl: string | null;
        isHost?: boolean;
        isBot?: boolean;
        botDifficulty?: BotDifficulty;
      };
    }
  | { type: 'LEAVE_LOBBY'; playerId: string }
  | { type: 'UPDATE_RULES'; playerId: string; rules: Partial<UnoRules> }
  | {
      type: 'UPDATE_PROFILE';
      playerId: string;
      name?: string;
      accentColor?: string;
      avatarDataUrl?: string | null;
    }
  | { type: 'START_GAME'; playerId: string; now?: number }
  | { type: 'START_NEXT_ROUND'; playerId: string; now?: number }
  | { type: 'CHOOSE_INITIAL_COLOR'; playerId: string; color: UnoColor; now?: number }
  | { type: 'PLAY_CARD'; playerId: string; cardId: string; chosenColor?: UnoColor; now?: number }
  | { type: 'DRAW_CARD'; playerId: string; now?: number }
  | { type: 'PASS_TURN'; playerId: string; now?: number }
  | { type: 'CHALLENGE_WILD4'; playerId: string; now?: number }
  | { type: 'ACCEPT_WILD4'; playerId: string; now?: number }
  | { type: 'SAY_UNO'; playerId: string; now?: number }
  | { type: 'CATCH_UNO'; playerId: string; targetId: string; now?: number }
  | { type: 'AUTO_CATCH_UNO'; now?: number }
  | { type: 'TURN_TIMEOUT'; now?: number }
  | { type: 'SET_PLAYER_STATUS'; playerId: string; status: ConnectionStatus }
  | { type: 'SET_EVENT_SOUND'; playerId: string; slot: EventSoundSlot; soundId: string }
  | { type: 'RETURN_TO_LOBBY'; playerId: string };

export interface UnoReduceResult {
  state: UnoState;
  newEvents: UnoLogEvent[];
  error?: string;
}

export const DEFAULT_UNO_RULES: UnoRules = {
  maxPlayers: 8,
  scoreTarget: 0,
  allowStacking: true,
  strictMatchingStacks: true,
  drawUntilPlayable: false,
  allowWild4Challenge: false,
  unoCallEnabled: true,
  autoUnoCatch: true,
  disallowPowerCardFinish: false,
  powerCardFrequency: 1,
  turnTimerSec: 30,
};

export const UNO_COLORS: UnoColor[] = ['red', 'yellow', 'green', 'blue'];
