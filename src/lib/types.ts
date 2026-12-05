import { ObjectId } from "mongodb";

export type Role = "coach" | "player" | "scout";

export interface User {
  _id?: ObjectId;
  username: string;
  password: string; // bcrypt hashed
  role: Role;
  name: string;
  playerId?: ObjectId; // only for role "player"
}

export interface Player {
  _id?: ObjectId | string;
  name: string;
  age: number;
  sport: string;
  username?: string;
  imageUrl?: string | null;
}

export interface AttendanceEntry {
  playerId: ObjectId;
  status: "present" | "absent";
}

export interface Session {
  _id?: ObjectId;
  date: string;       // YYYY-MM-DD
  sport: string;
  status: "open" | "closed";
  attendance: AttendanceEntry[];
}

export interface ScoreEntry {
  playerId: ObjectId | string;
  score: number;
  playerName?: string;
  coachOverride?: boolean;
}

export interface Match {
  _id?: ObjectId | string;
  date: string;       // YYYY-MM-DD
  sport: string;
  opponent: string;
  outcome?: "win" | "draw" | "loss";
  scores: ScoreEntry[];
  coachOverrides?: string[];
}

export interface ReadyResult {
  player: Player;
  sessionsHeld: number;
  sessionsPresent: number;
  attendancePct: number;
  matchCount: number;
  isReady: boolean;
  averageScore?: number | null;
  scoredMatchCount?: number;
}

export interface TrialSquadPlayer {
  playerId: ObjectId | string;
  name: string;
  sport: string;
  averageScore: number | null;
  scoredMatchCount: number;
  attendancePct: number;
  matchCount: number;
}

export interface TrialSquad {
  _id?: ObjectId | string;
  name: string;
  date: string; // YYYY-MM-DD
  sport: string;
  status: "open" | "locked";
  isShort: boolean;
  players: TrialSquadPlayer[];
  lockedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlayerSquadResult {
  squadId: string;
  name: string;
  date: string;
  sport: string;
  squadStatus: "open" | "locked";
  isShort: boolean;
  status: "in" | "out";
  rank: number | null;
  averageScore: number | null;
  scoredMatchCount: number;
}
