export type BotDifficulty = 'easy' | 'medium' | 'hard';
export type ConnectionStatus = 'connected' | 'reconnecting' | 'offline' | 'local';

export interface LocalProfile {
  id: string;
  name: string;
  accentColor: string;
  tokenShape: string;
  avatarDataUrl: string | null;
}
