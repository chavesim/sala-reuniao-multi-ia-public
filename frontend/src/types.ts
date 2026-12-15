export type Speaker = 'user' | 'estrategista' | 'tecnico' | 'system';
export type AiRole = 'estrategista' | 'tecnico';
export type MeetingMode = 'three_way' | 'solo_estrategista' | 'solo_tecnico';
export type VoiceMode = 'realtime' | 'hybrid' | 'text';

export interface Project {
  id: string;
  slug: string;
  name: string;
  status: 'active' | 'proposal' | 'archived';
  description: string;
  drive_folder_path: string;
}

export interface MemoryItem {
  id: string;
  project_id: string | null;
  category: string;
  title: string;
  content: string;
  fact_type: 'fact' | 'suggestion' | 'approved_decision';
  author: string;
  source: string;
  approval_status: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Decision {
  id: string;
  project_id: string | null;
  title: string;
  description: string;
  status: 'pending' | 'approved' | 'rejected' | 'superseded';
  proposed_by: string;
  created_at: string;
}

export interface TaskItem {
  id: string;
  project_id: string | null;
  title: string;
  description: string;
  owner: string;
  due_date: string | null;
  status: 'pending' | 'in_progress' | 'done' | 'cancelled';
  priority: 'low' | 'medium' | 'high';
}

export interface DocumentItem {
  id: string;
  project_id: string | null;
  title: string;
  mime_type: string;
  preview?: string;
  created_at: string;
}

export interface MeetingRecord {
  id: string;
  project_id: string | null;
  project_name?: string;
  title: string;
  mode: MeetingMode;
  voice_mode: VoiceMode;
  status: 'active' | 'review_pending' | 'closed';
  started_at: string;
  duration_seconds: number;
  minutes_markdown?: string | null;
  total_estimated_cost_usd: number;
}

export interface TranscriptEntry {
  id: string;
  speaker: Speaker;
  content: string;
  turn_type: string;
  created_at: string;
}

export interface HealthInfo {
  status: string;
  db: string;
  providers: {
    geminiConfigured: boolean;
    geminiTextModel: string;
    geminiLiveModel: string;
    strategistVoice: string;
    techVoice: string;
  };
  budget: {
    monthlySpentUsd: number;
    monthlyLimitUsd: number;
  };
}

export interface RoomState {
  meetingId: string | null;
  projectId: string | null;
  projectName: string;
  mode: MeetingMode;
  voiceMode: VoiceMode;
  activeSpeaker: 'none' | 'user' | 'estrategista' | 'tecnico';
  muted: Record<AiRole, boolean>;
  isDebating: boolean;
  debateRound: number;
  debateMaxRounds: number;
  realtimeReady: Record<AiRole, boolean>;
}
