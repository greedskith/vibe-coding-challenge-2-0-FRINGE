import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAuth, apiErrorResponse } from "@/lib/api-auth";
import { canonicalSport, escapeRegex } from "@/lib/squads";
import { ObjectId } from "mongodb";

export async function GET(req: NextRequest): Promise<NextResponse>;
export async function GET(): Promise<NextResponse>;
export async function GET(req?: NextRequest): Promise<NextResponse> {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const db = await getDb();
    const query: any = {};

    if (req?.url) {
      const { searchParams } = new URL(req.url);
      const dateParam = searchParams.get("date");
      const sportParam = searchParams.get("sport");
      const statusParam = searchParams.get("status");
      const playerIdParam = searchParams.get("playerId");

      if (dateParam) {
        query.date = dateParam.trim();
      }
      if (sportParam) {
        query.sport = { $regex: new RegExp(`^${escapeRegex(sportParam.trim())}$`, "i") };
      }
      if (statusParam) {
        query.status = statusParam.trim();
      }
      if (playerIdParam) {
        const pIdStr = playerIdParam.trim();
        const possibleIds: any[] = [pIdStr];
        if (ObjectId.isValid(pIdStr)) {
          possibleIds.push(new ObjectId(pIdStr));
        }
        query["attendance.playerId"] = { $in: possibleIds };
      }
    }

    const sessions = await db.collection("sessions").find(query).sort({ date: -1 }).toArray();

    // Populate player names if players exist
    const allPlayerIds: (ObjectId | string)[] = [];
    const seenIds = new Set<string>();
    sessions.forEach((s) => {
      if (Array.isArray(s.attendance)) {
        s.attendance.forEach((a: any) => {
          if (a.playerId) {
            const raw = a.playerId;
            const str = raw.toString();
            if (!seenIds.has(str)) {
              seenIds.add(str);
              allPlayerIds.push(raw);
              if (ObjectId.isValid(str)) {
                if (typeof raw === "string") {
                  try {
                    allPlayerIds.push(new ObjectId(str));
                  } catch {}
                } else if (raw instanceof ObjectId) {
                  allPlayerIds.push(str);
                }
              }
            }
          }
        });
      }
    });

    if (allPlayerIds.length > 0) {
      const players = await db
        .collection("players")
        .find({ _id: { $in: allPlayerIds as any } })
        .toArray();
      const playerMap = new Map(players.map((p) => [p._id.toString(), p.name]));

      const populatedSessions = sessions.map((s) => {
        if (!Array.isArray(s.attendance)) return s;
        return {
          ...s,
          attendance: s.attendance.map((a: any) => ({
            ...a,
            playerName: playerMap.get(a.playerId?.toString()) || a.playerName || "",
          })),
        };
      });
      return NextResponse.json(populatedSessions);
    }

    return NextResponse.json(sessions);
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const { date, sport } = body;

    if (!date) {
      return NextResponse.json({ error: "Session date is required" }, { status: 400 });
    }

    const sessionSport = canonicalSport(sport || "Football");
    const db = await getDb();

    // Check if session already exists for this date and sport (case-insensitive)
    // Closed sessions stay permanently closed — never silently reopen
    const existing = await db.collection("sessions").findOne({
      date: date.trim(),
      sport: { $regex: new RegExp(`^${escapeRegex(sessionSport)}$`, "i") },
    });
    if (existing) {
      if (Array.isArray(existing.attendance) && existing.attendance.length > 0) {
        const playerIds: (ObjectId | string)[] = [];
        const seenIds = new Set<string>();
        existing.attendance.forEach((a: any) => {
          if (a.playerId) {
            const raw = a.playerId;
            const str = raw.toString();
            if (!seenIds.has(str)) {
              seenIds.add(str);
              playerIds.push(raw);
              if (ObjectId.isValid(str)) {
                if (typeof raw === "string") {
                  try {
                    playerIds.push(new ObjectId(str));
                  } catch {}
                } else if (raw instanceof ObjectId) {
                  playerIds.push(str);
                }
              }
            }
          }
        });
        const players = await db
          .collection("players")
          .find({ _id: { $in: playerIds as any } })
          .toArray();
        const playerMap = new Map(players.map((p) => [p._id.toString(), p.name]));
        return NextResponse.json(
          {
            ...existing,
            attendance: existing.attendance.map((a: any) => ({
              ...a,
              playerName: playerMap.get(a.playerId?.toString()) || a.playerName || "",
            })),
          },
          { status: 200 }
        );
      }
      return NextResponse.json(existing, { status: 200 });
    }

    // Load players to pre-fill attendance list
    let targetPlayers = await db
      .collection("players")
      .find({ sport: { $regex: new RegExp(`^${escapeRegex(sessionSport)}$`, "i") } })
      .toArray();
    if (targetPlayers.length === 0) {
      targetPlayers = await db.collection("players").find().toArray();
    }

    const attendance = targetPlayers.map((p) => ({
      playerId: p._id,
      playerName: p.name,
      status: "absent" as const, // default to absent until marked present
    }));

    const sessionDoc = {
      date: date.trim(),
      sport: sessionSport,
      status: "open" as const,
      attendance,
    };

    const res = await db.collection("sessions").insertOne(sessionDoc);
    return NextResponse.json({ ...sessionDoc, _id: res.insertedId }, { status: 201 });
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}
