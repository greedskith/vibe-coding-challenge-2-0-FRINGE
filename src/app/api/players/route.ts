import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAuth, apiErrorResponse } from "@/lib/api-auth";
import { canonicalSport, escapeRegex } from "@/lib/squads";
import bcrypt from "bcryptjs";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const db = await getDb();
    const sport = req?.url ? new URL(req.url).searchParams.get("sport") : null;
    const query = sport
      ? { sport: { $regex: new RegExp(`^${escapeRegex(sport.trim())}$`, "i") } }
      : {};

    const players = await db.collection("players").find(query).sort({ name: 1 }).toArray();
    const users = await db.collection("users").find({ role: "player" }).toArray();

    const userMap = new Map<string, string>();
    for (const u of users) {
      if (u.playerId) {
        userMap.set(u.playerId.toString(), u.username);
      }
    }

    const enhancedPlayers = players.map((p) => ({
      ...p,
      username: userMap.get(p._id?.toString() || "") || p.name.toLowerCase().replace(/\s+/g, "-"),
    }));

    return NextResponse.json(enhancedPlayers);
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ["coach"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const { name, age, sport, password, imageUrl } = body;

    if (!name || typeof name !== "string" || !name.trim()) {
      return NextResponse.json({ error: "Player name is required" }, { status: 400 });
    }

    const trimmedName = name.trim();
    const parsedAge = Number(age);
    if (isNaN(parsedAge) || parsedAge <= 0) {
      return NextResponse.json({ error: "Valid age is required" }, { status: 400 });
    }

    const selectedSport = canonicalSport(sport || "Cricket");
    const db = await getDb();

    // 1. Insert into `players` → get insertedId
    const playerDoc: Record<string, any> = {
      name: trimmedName,
      age: parsedAge,
      sport: selectedSport,
    };
    if (imageUrl && typeof imageUrl === "string" && imageUrl.trim()) {
      playerDoc.imageUrl = imageUrl.trim();
    }
    const playerResult = await db.collection("players").insertOne(playerDoc);
    const playerId = playerResult.insertedId;

    // 2. Derive unique username = name.toLowerCase().replace(/\s+/g, "-")
    // Disambiguate if username is already taken to prevent account collision and hijacking
    const baseUsername = trimmedName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "player";

    let username = baseUsername;
    let suffix = 1;
    while (await db.collection("users").findOne({ username })) {
      suffix++;
      username = `${baseUsername}${suffix}`;
    }

    // 3. Hash password with bcrypt
    const rawPassword =
      password && String(password).trim()
        ? String(password).trim()
        : `${username}123`;
    const hashedPassword = await bcrypt.hash(rawPassword, 10);

    // 4. Insert into `users` with { role: "player", playerId: insertedId }
    try {
      await db.collection("users").insertOne({
        username,
        password: hashedPassword,
        role: "player",
        name: trimmedName,
        playerId,
      });
    } catch (userErr) {
      // Roll back player document if user creation failed
      await db.collection("players").deleteOne({ _id: playerId });
      throw userErr;
    }

    // 5. Return created player
    const createdPlayer = {
      _id: playerId,
      ...playerDoc,
      username,
    };

    return NextResponse.json(
      {
        ...createdPlayer,
        player: createdPlayer,
        credentials: { username, tempPassword: rawPassword },
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    return apiErrorResponse(error);
  }
}
