export type P2PConnectionStatus = 'idle' | 'connecting' | 'waiting' | 'connected' | 'error';

export interface SoundboardBroadcast {
  soundId: string;
  senderId: string;
  senderName: string;
  ts: number;
}
