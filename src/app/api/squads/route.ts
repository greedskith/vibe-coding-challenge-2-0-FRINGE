import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { requireAuth, apiErrorResponse } from "@/lib/api-auth";
import {
  canonicalSport,
  computePlayerReadiness,
  escapeRegex,
  projectSquadForScout,
  projectSquadsForPlayer,
  SquadValidationError,
  validateAndBuildSquadPlayers,
} from "@/lib/squads";
import { ReadyResult } from "@/lib/types";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["coach", "scout", "player"]);
  if (!auth.ok) return auth.response;

  try {
    const searchParams = req?.url
      ? new URL(req.url).searchParams
      : new URL("http://localhost:3000/api/squads").searchParams;

    const sportParam = searchParams.get("sport");
    const dateParam = searchParams.get("date");
    const statusParam = searchParams.get("status");
    const requestedPlayerId = searchParams.get("playerId");

    if (auth.user.role === "player") {
      if (!auth.user.playerId) {
        return NextResponse.json(
          { error: "Forbidden: no player profile linked to account" },
          { status: 403 }
        );
      }
      if (requestedPlayerId && requestedPlayerId.trim() !== auth.user.playerId) {
        return NextResponse.json(
          { error: "Forbidden: players can only access their own squad results" },
          { status: 403 }
        );
      }
    }

    const query: any = {};
    if (sportParam) {
      query.sport = { $regex: new RegExp(`^${escapeRegex(sportParam.trim())}$`, "i") };
    }
    if (dateParam) {
      query.date = dateParam.trim();
    }
    if (statusParam) {
      query.status = statusParam.trim();
    }

    const db = await getDb();
    const squads = await db
      .collection("squads")
      .find(query)
      .sort({ date: -1, sport: 1 })
      .toArray();

    if (auth.user.role === "player") {
      const [players, matches] = await Promise.all([
        db.collection("players").find().toArray(),
        db.collection("matches").find().toArray(),
      ]);
      const playerResults = projectSquadsForPlayer(
        auth.user.playerId!,
        squads,
        players,
        matches
      );
      return NextResponse.json(playerResults);
    }

    if (auth.user.role === "scout") {
      const [players, sessions, matches] = await Promise.all([
        db.collection("players").find().toArray(),
        db.collection("sessions").find().toArray(),
        db.collection("matches").find().toArray(),
      ]);
      const readyMap = new Map<string, ReadyResult>();
      for (const p of players) {
        const res = computePlayerReadiness(p as any, sessions, matches);
        readyMap.set(p._id.toString(), res);
      }
      return NextResponse.json(
        squads.map((s) => projectSquadForScout(s, readyMap))
      );
    }

    // Coach: full access (optionally filtered by playerId if passed)
    if (requestedPlayerId) {
      const pIdStr = requestedPlayerId.trim();
      return NextResponse.json(
        squads.filter(
          (s) =>
            Array.isArray(s.players) &&
            s.players.some((m: any) => m.playerId?.toString() === pIdStr)
        )
      );
    }

    return NextResponse.json(squads);
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const { date, sport, name, playerIds } = body;

    if (!date || typeof date !== "string" || !date.trim()) {
      return NextResponse.json({ error: "Squad date is required" }, { status: 400 });
    }
    if (!sport || typeof sport !== "string" || !sport.trim()) {
      return NextResponse.json({ error: "Squad sport is required" }, { status: 400 });
    }

    const trimmedDate = date.trim();
    const normSport = canonicalSport(sport);
    const db = await getDb();

    const existing = await db.collection("squads").findOne({
      date: trimmedDate,
      sport: { $regex: new RegExp(`^${escapeRegex(normSport)}$`, "i") },
    });

    if (existing && existing.status === "locked") {
      return NextResponse.json(
        { error: "Squad for this date and sport is locked and cannot be overwritten." },
        { status: 400 }
      );
    }

    const otherSquadsFilter: any = { date: trimmedDate };
    if (existing?._id) {
      otherSquadsFilter._id = { $ne: existing._id };
    }

    const [players, sessions, matches, otherSquadsOnDate] = await Promise.all([
      db.collection("players").find().toArray(),
      db.collection("sessions").find().toArray(),
      db.collection("matches").find().toArray(),
      db.collection("squads").find(otherSquadsFilter).toArray(),
    ]);

    const { squadPlayers, isShort } = validateAndBuildSquadPlayers({
      sport: normSport,
      date: trimmedDate,
      playerIds,
      players,
      sessions,
      matches,
      otherSquadsOnDate,
      autoPick: playerIds === undefined,
    });

    const now = new Date().toISOString();
    const squadName =
      typeof name === "string" && name.trim()
        ? name.trim()
        : existing?.name || `${normSport} Trial Squad (${trimmedDate})`;

    if (existing) {
      await db.collection("squads").updateOne(
        { _id: existing._id },
        {
          $set: {
            name: squadName,
            sport: normSport,
            players: squadPlayers,
            isShort,
            updatedAt: now,
          },
        }
      );
      const updated = await db.collection("squads").findOne({ _id: existing._id });
      return NextResponse.json(updated, { status: 200 });
    }

    const squadDoc = {
      name: squadName,
      date: trimmedDate,
      sport: normSport,
      status: "open" as const,
      isShort,
      players: squadPlayers,
      lockedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const res = await db.collection("squads").insertOne(squadDoc);
    return NextResponse.json({ ...squadDoc, _id: res.insertedId }, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof SquadValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return apiErrorResponse(error);
  }
}
