import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { requireAuth, apiErrorResponse } from "@/lib/api-auth";
import {
  canonicalSport,
  computePlayerReadiness,
  computeSportAverageScore,
  rankReadyCandidatesForSport,
  sportsMatch,
} from "@/lib/squads";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const searchParams = req?.url
      ? new URL(req.url).searchParams
      : new URL("http://localhost:3000/api/squads/candidates").searchParams;

    const sportParam = searchParams.get("sport");
    const dateParam = searchParams.get("date");
    const excludeSquadId = searchParams.get("squadId");

    if (!sportParam || !sportParam.trim()) {
      return NextResponse.json(
        { error: "sport query parameter is required" },
        { status: 400 }
      );
    }

    const normSport = canonicalSport(sportParam);
    const trimmedDate = dateParam ? dateParam.trim() : null;

    const db = await getDb();
    const otherSquadsQuery: any = trimmedDate ? { date: trimmedDate } : {};
    if (excludeSquadId && ObjectId.isValid(excludeSquadId)) {
      otherSquadsQuery._id = { $ne: new ObjectId(excludeSquadId) };
    }

    const [players, sessions, matches, dateSquads] = await Promise.all([
      db.collection("players").find().toArray(),
      db.collection("sessions").find().toArray(),
      db.collection("matches").find().toArray(),
      trimmedDate ? db.collection("squads").find(otherSquadsQuery).toArray() : Promise.resolve([]),
    ]);

    const conflictByPlayerId = new Map<string, string>();
    for (const s of dateSquads) {
      if (!Array.isArray(s.players)) continue;
      for (const m of s.players) {
        const mId = m.playerId?.toString();
        if (mId && !conflictByPlayerId.has(mId)) {
          conflictByPlayerId.set(mId, canonicalSport(s.sport) || s.sport);
        }
      }
    }

    const ranked = rankReadyCandidatesForSport(normSport, players, sessions, matches);
    const candidates = ranked.map((c) => {
      const conflictSport = conflictByPlayerId.get(c.playerId) || null;
      return {
        playerId: c.playerId,
        name: c.name,
        sport: c.sport,
        averageScore: c.averageScore,
        scoredMatchCount: c.scoredMatchCount,
        attendancePct: c.attendancePct,
        matchCount: c.matchCount,
        isReady: true,
        conflictSport,
        eligible: !conflictSport,
      };
    });

    const ineligible = players
      .filter((p) => {
        const pId = p._id.toString();
        if (!sportsMatch(p.sport, normSport)) return true;
        const readiness = computePlayerReadiness(p as any, sessions, matches);
        return !readiness.isReady || conflictByPlayerId.has(pId);
      })
      .map((p) => {
        const pId = p._id.toString();
        const readiness = computePlayerReadiness(p as any, sessions, matches);
        const avg = computeSportAverageScore(pId, normSport, matches);
        const conflictSport = conflictByPlayerId.get(pId) || null;
        let reason = "";
        if (conflictSport) {
          reason = `Already on ${conflictSport} squad for ${trimmedDate}`;
        } else if (!sportsMatch(p.sport, normSport)) {
          reason = `Plays ${canonicalSport(p.sport)}, not ${normSport}`;
        } else {
          reason = `Not Ready (${readiness.attendancePct}% att, ${readiness.matchCount} matches)`;
        }
        return {
          playerId: pId,
          name: p.name,
          sport: canonicalSport(p.sport),
          averageScore: avg.averageScore,
          scoredMatchCount: avg.scoredMatchCount,
          attendancePct: readiness.attendancePct,
          matchCount: readiness.matchCount,
          isReady: readiness.isReady,
          conflictSport,
          reason,
        };
      });

    return NextResponse.json({
      sport: normSport,
      date: trimmedDate,
      candidates,
      ineligible,
    });
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}
