import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db";
import { requireAuth, apiErrorResponse } from "@/lib/api-auth";
import {
  computePlayerReadiness,
  projectSquadForScout,
  projectSquadsForPlayer,
  SquadValidationError,
  validateAndBuildSquadPlayers,
} from "@/lib/squads";
import { ReadyResult } from "@/lib/types";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req, ["coach", "scout", "player"]);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    if (!id || !ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid squad ID format" }, { status: 400 });
    }

    const db = await getDb();
    const squad = await db.collection("squads").findOne({ _id: new ObjectId(id) });
    if (!squad) {
      return NextResponse.json({ error: "Squad not found" }, { status: 404 });
    }

    if (auth.user.role === "player") {
      if (!auth.user.playerId) {
        return NextResponse.json(
          { error: "Forbidden: no player profile linked to account" },
          { status: 403 }
        );
      }
      const [players, matches] = await Promise.all([
        db.collection("players").find().toArray(),
        db.collection("matches").find().toArray(),
      ]);
      const projected = projectSquadsForPlayer(
        auth.user.playerId,
        [squad],
        players,
        matches
      );
      if (projected.length === 0) {
        return NextResponse.json(
          { error: "Forbidden: squad does not belong to your sport" },
          { status: 403 }
        );
      }
      return NextResponse.json(projected[0]);
    }

    if (auth.user.role === "scout") {
      const [players, sessions, matches] = await Promise.all([
        db.collection("players").find().toArray(),
        db.collection("sessions").find().toArray(),
        db.collection("matches").find().toArray(),
      ]);
      const readyMap = new Map<string, ReadyResult>();
      for (const p of players) {
        readyMap.set(
          p._id.toString(),
          computePlayerReadiness(p as any, sessions, matches)
        );
      }
      return NextResponse.json(projectSquadForScout(squad, readyMap));
    }

    return NextResponse.json(squad);
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    if (!id || !ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid squad ID format" }, { status: 400 });
    }

    const db = await getDb();
    const squadObjId = new ObjectId(id);
    const existing = await db.collection("squads").findOne({ _id: squadObjId });
    if (!existing) {
      return NextResponse.json({ error: "Squad not found" }, { status: 404 });
    }

    if (existing.status === "locked") {
      return NextResponse.json(
        { error: "Squad is locked and cannot be modified or unlocked." },
        { status: 400 }
      );
    }

    const body = await req.json();
    const { name, status, playerIds, addPlayerId, removePlayerId, replacePlayer, autoPick } =
      body;

    const updateFields: Record<string, any> = {
      updatedAt: new Date().toISOString(),
    };

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return NextResponse.json({ error: "Squad name cannot be empty" }, { status: 400 });
      }
      updateFields.name = name.trim();
    }

    const mutatesRoster =
      autoPick === true ||
      playerIds !== undefined ||
      addPlayerId !== undefined ||
      removePlayerId !== undefined ||
      replacePlayer !== undefined;

    if (mutatesRoster) {
      const currentIds: string[] = (
        Array.isArray(existing.players) ? existing.players : []
      ).map((m: any) => m.playerId?.toString());

      let nextIds: string[] | undefined;

      if (autoPick === true) {
        nextIds = undefined;
      } else if (playerIds !== undefined) {
        nextIds = playerIds;
      } else {
        nextIds = [...currentIds];

        if (removePlayerId !== undefined) {
          const rmStr = String(removePlayerId).trim();
          nextIds = nextIds.filter((pid) => pid !== rmStr);
        }

        if (replacePlayer && typeof replacePlayer === "object") {
          const rmStr = String(replacePlayer.removeId || "").trim();
          const addStr = String(replacePlayer.addId || "").trim();
          nextIds = nextIds.filter((pid) => pid !== rmStr);
          if (addStr && !nextIds.includes(addStr)) {
            nextIds.push(addStr);
          }
        }

        if (addPlayerId !== undefined) {
          const addStr = String(addPlayerId).trim();
          if (nextIds.includes(addStr)) {
            return NextResponse.json(
              { error: "Player is already in this Trial Squad" },
              { status: 400 }
            );
          }
          nextIds.push(addStr);
        }
      }

      const [players, sessions, matches, otherSquadsOnDate] = await Promise.all([
        db.collection("players").find().toArray(),
        db.collection("sessions").find().toArray(),
        db.collection("matches").find().toArray(),
        db
          .collection("squads")
          .find({ date: existing.date, _id: { $ne: squadObjId } })
          .toArray(),
      ]);

      const { squadPlayers, isShort } = validateAndBuildSquadPlayers({
        sport: existing.sport,
        date: existing.date,
        playerIds: nextIds,
        players,
        sessions,
        matches,
        otherSquadsOnDate,
        autoPick: autoPick === true,
      });

      updateFields.players = squadPlayers;
      updateFields.isShort = isShort;
    }

    if (status === "locked") {
      updateFields.status = "locked";
      updateFields.lockedAt = new Date().toISOString();
    }

    await db.collection("squads").updateOne({ _id: squadObjId }, { $set: updateFields });
    const updated = await db.collection("squads").findOne({ _id: squadObjId });
    return NextResponse.json(updated);
  } catch (error: unknown) {
    if (error instanceof SquadValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return apiErrorResponse(error);
  }
}

export const PUT = PATCH;

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    if (!id || !ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid squad ID format" }, { status: 400 });
    }

    const db = await getDb();
    const squadObjId = new ObjectId(id);
    const existing = await db.collection("squads").findOne({ _id: squadObjId });
    if (!existing) {
      return NextResponse.json({ error: "Squad not found" }, { status: 404 });
    }

    if (existing.status === "locked") {
      return NextResponse.json(
        { error: "Squad is locked and cannot be deleted." },
        { status: 400 }
      );
    }

    await db.collection("squads").deleteOne({ _id: squadObjId });
    return NextResponse.json({ success: true, deletedId: id });
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}
