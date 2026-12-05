import { ObjectId } from "mongodb";
import {
  Player,
  PlayerSquadResult,
  ReadyResult,
  TrialSquadPlayer,
} from "./types";

const CANONICAL_SPORTS: Record<string, string> = {
  cricket: "Cricket",
  football: "Football",
};

export function canonicalSport(sport?: string | null): string {
  const trimmed = (sport || "").trim();
  if (!trimmed) return "";
  return CANONICAL_SPORTS[trimmed.toLowerCase()] || trimmed;
}

export function sportsMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function idStr(id: any): string {
  if (!id) return "";
  if (typeof id === "object" && id._id) return id._id.toString();
  return id.toString();
}

export function computePlayerReadiness(
  player: Player,
  sessions: any[],
  matches: any[]
): ReadyResult {
  const pIdStr = player._id?.toString() || "";
  const relevantSessions = sessions.filter(
    (s) => !s.sport || !player.sport || sportsMatch(s.sport, player.sport)
  );

  let sessionsHeld = 0;
  let sessionsPresent = 0;

  for (const session of relevantSessions) {
    if (!Array.isArray(session.attendance)) continue;
    const record = session.attendance.find(
      (a: any) => idStr(a.playerId) === pIdStr
    );
    if (record) {
      sessionsHeld++;
      if (record.status === "present" || record.status === "PRESENT") {
        sessionsPresent++;
      }
    }
  }

  if (sessionsHeld === 0 && relevantSessions.length > 0) {
    sessionsHeld = relevantSessions.length;
  }

  const attendancePct =
    sessionsHeld > 0 ? Math.round((sessionsPresent / sessionsHeld) * 100) : 0;

  const matchCount = matches.filter(
    (m) =>
      Array.isArray(m.scores) &&
      m.scores.some((s: any) => idStr(s.playerId) === pIdStr)
  ).length;

  const isReady = attendancePct >= 75 && matchCount >= 2;

  return {
    player,
    sessionsHeld,
    sessionsPresent,
    attendancePct,
    matchCount,
    isReady,
  };
}

export function computeSportAverageScore(
  playerId: string,
  sport: string,
  matches: any[]
): {
  averageScore: number | null;
  rawAverage: number | null;
  scoredMatchCount: number;
} {
  const numericScores: number[] = [];

  for (const match of matches) {
    const matchSport = match.sport || "Football";
    if (!sportsMatch(matchSport, sport)) continue;
    if (!Array.isArray(match.scores)) continue;

    const entry = match.scores.find((s: any) => idStr(s.playerId) === playerId);
    if (
      entry &&
      entry.score !== null &&
      entry.score !== undefined &&
      !Number.isNaN(Number(entry.score))
    ) {
      numericScores.push(Number(entry.score));
    }
  }

  if (numericScores.length === 0) {
    return { averageScore: null, rawAverage: null, scoredMatchCount: 0 };
  }

  const sum = numericScores.reduce((acc, v) => acc + v, 0);
  const rawAverage = sum / numericScores.length;
  const averageScore = Math.round(rawAverage * 100) / 100;

  return {
    averageScore,
    rawAverage,
    scoredMatchCount: numericScores.length,
  };
}

export interface RankedCandidate {
  playerId: string;
  player: Player;
  name: string;
  sport: string;
  averageScore: number | null;
  rawAverage: number | null;
  scoredMatchCount: number;
  attendancePct: number;
  matchCount: number;
  isReady: boolean;
}

function compareRankedCandidates(
  a: { rawAverage: number | null; name: string },
  b: { rawAverage: number | null; name: string }
): number {
  if (a.rawAverage !== null && b.rawAverage === null) return -1;
  if (a.rawAverage === null && b.rawAverage !== null) return 1;
  if (a.rawAverage !== null && b.rawAverage !== null && b.rawAverage !== a.rawAverage) {
    return b.rawAverage - a.rawAverage;
  }
  return a.name.localeCompare(b.name);
}

export function rankReadyCandidatesForSport(
  sport: string,
  players: any[],
  sessions: any[],
  matches: any[]
): RankedCandidate[] {
  const candidates: RankedCandidate[] = [];

  for (const rawPlayer of players) {
    const player = rawPlayer as Player;
    if (!sportsMatch(player.sport, sport)) continue;

    const readiness = computePlayerReadiness(player, sessions, matches);
    if (!readiness.isReady) continue;

    const pIdStr = player._id?.toString() || "";
    const avg = computeSportAverageScore(pIdStr, sport, matches);

    candidates.push({
      playerId: pIdStr,
      player,
      name: player.name,
      sport: canonicalSport(player.sport),
      averageScore: avg.averageScore,
      rawAverage: avg.rawAverage,
      scoredMatchCount: avg.scoredMatchCount,
      attendancePct: readiness.attendancePct,
      matchCount: readiness.matchCount,
      isReady: true,
    });
  }

  candidates.sort(compareRankedCandidates);
  return candidates;
}

export class SquadValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "SquadValidationError";
    this.status = status;
  }
}

export function validateAndBuildSquadPlayers(opts: {
  sport: string;
  date: string;
  playerIds?: string[];
  players: any[];
  sessions: any[];
  matches: any[];
  otherSquadsOnDate: any[];
  autoPick?: boolean;
}): {
  squadPlayers: TrialSquadPlayer[];
  isShort: boolean;
} {
  const { sport, date, playerIds, players, sessions, matches, otherSquadsOnDate, autoPick } =
    opts;

  // Map players already assigned to another squad on the same date
  const conflictByPlayerId = new Map<string, string>();
  for (const other of otherSquadsOnDate) {
    if (!Array.isArray(other.players)) continue;
    for (const member of other.players) {
      const mId = idStr(member.playerId);
      if (mId && !conflictByPlayerId.has(mId)) {
        conflictByPlayerId.set(mId, canonicalSport(other.sport) || other.sport);
      }
    }
  }

  let selectedCandidates: RankedCandidate[] = [];

  if (autoPick || playerIds === undefined) {
    const ranked = rankReadyCandidatesForSport(sport, players, sessions, matches);
    selectedCandidates = ranked
      .filter((c) => !conflictByPlayerId.has(c.playerId))
      .slice(0, 5);
  } else {
    if (!Array.isArray(playerIds)) {
      throw new SquadValidationError("playerIds must be an array");
    }
    if (playerIds.length > 5) {
      throw new SquadValidationError("A Trial Squad can have at most 5 players");
    }

    const seen = new Set<string>();
    const playerById = new Map<string, Player>();
    for (const p of players) {
      playerById.set(p._id?.toString() || "", p as Player);
    }

    for (const rawId of playerIds) {
      const pIdStr = String(rawId || "").trim();
      if (!pIdStr || !ObjectId.isValid(pIdStr)) {
        throw new SquadValidationError(`Invalid player ID: ${rawId}`);
      }
      if (seen.has(pIdStr)) {
        throw new SquadValidationError("Duplicate player in Trial Squad");
      }
      seen.add(pIdStr);

      const player = playerById.get(pIdStr);
      if (!player) {
        throw new SquadValidationError(`Player not found: ${pIdStr}`);
      }

      // Check same-date cross-sport conflict BEFORE sport mismatch
      const conflictSport = conflictByPlayerId.get(pIdStr);
      if (conflictSport) {
        throw new SquadValidationError(
          `Player ${player.name} is already on the ${conflictSport} squad for ${date}. One squad per player per date.`
        );
      }

      if (!sportsMatch(player.sport, sport)) {
        throw new SquadValidationError(
          `Player ${player.name} plays ${player.sport}, not ${canonicalSport(sport)}.`
        );
      }

      const readiness = computePlayerReadiness(player, sessions, matches);
      if (!readiness.isReady) {
        throw new SquadValidationError(
          `Player ${player.name} is not Ready (requires >= 75% attendance and >= 2 matches).`
        );
      }

      const avg = computeSportAverageScore(pIdStr, sport, matches);
      selectedCandidates.push({
        playerId: pIdStr,
        player,
        name: player.name,
        sport: canonicalSport(player.sport),
        averageScore: avg.averageScore,
        rawAverage: avg.rawAverage,
        scoredMatchCount: avg.scoredMatchCount,
        attendancePct: readiness.attendancePct,
        matchCount: readiness.matchCount,
        isReady: true,
      });
    }

    selectedCandidates.sort(compareRankedCandidates);
  }

  const squadPlayers: TrialSquadPlayer[] = selectedCandidates.map((c) => ({
    playerId: new ObjectId(c.playerId),
    name: c.name,
    sport: c.sport,
    averageScore: c.averageScore,
    scoredMatchCount: c.scoredMatchCount,
    attendancePct: c.attendancePct,
    matchCount: c.matchCount,
  }));

  return {
    squadPlayers,
    isShort: squadPlayers.length < 5,
  };
}

export function projectSquadForScout(
  squad: any,
  readyMap: Map<string, ReadyResult>
): any {
  const readyPlayers = (Array.isArray(squad.players) ? squad.players : []).filter(
    (member: any) => {
      const mId = idStr(member.playerId);
      return readyMap.get(mId)?.isReady === true;
    }
  );

  return {
    ...squad,
    isShort: readyPlayers.length < 5,
    players: readyPlayers,
  };
}

export function projectSquadsForPlayer(
  playerId: string,
  squads: any[],
  players: any[],
  matches: any[]
): PlayerSquadResult[] {
  const player = players.find((p) => p._id?.toString() === playerId);
  const playerSport = player?.sport || "";

  const results: PlayerSquadResult[] = [];
  for (const squad of squads) {
    const members: any[] = Array.isArray(squad.players) ? squad.players : [];
    const inIdx = members.findIndex((m) => idStr(m.playerId) === playerId);
    const sameSport = playerSport ? sportsMatch(squad.sport, playerSport) : false;

    if (inIdx === -1 && !sameSport) continue;

    const avg =
      inIdx >= 0
        ? {
            averageScore: members[inIdx].averageScore ?? null,
            scoredMatchCount: members[inIdx].scoredMatchCount ?? 0,
          }
        : computeSportAverageScore(playerId, squad.sport, matches);

    results.push({
      squadId: squad._id?.toString() || "",
      name: squad.name,
      date: squad.date,
      sport: canonicalSport(squad.sport),
      squadStatus: squad.status,
      isShort: Boolean(squad.isShort),
      status: inIdx >= 0 ? "in" : "out",
      rank: inIdx >= 0 ? inIdx + 1 : null,
      averageScore: avg.averageScore,
      scoredMatchCount: avg.scoredMatchCount,
    });
  }

  return results;
}
