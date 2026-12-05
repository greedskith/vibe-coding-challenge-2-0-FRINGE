import { NextRequest } from "next/server";
import { encode } from "next-auth/jwt";
import { ObjectId } from "mongodb";

process.env.TEST_ENFORCE_AUTH = "1";
process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "tdd-test-secret-key-2026";

import { getDb } from "../lib/db";
import { POST as postSessions } from "../app/api/sessions/route";
import { PATCH as patchSessionById, DELETE as deleteSessionById } from "../app/api/sessions/[id]/route";
import { POST as postMatches } from "../app/api/matches/route";

const SECRET = process.env.NEXTAUTH_SECRET!;

async function signJwt(payload: {
  sub: string;
  role: "coach" | "scout" | "player";
  name: string;
  playerId?: string | null;
}) {
  return encode({
    token: {
      sub: payload.sub,
      name: payload.name,
      email: payload.name.toLowerCase().replace(/\s+/g, "-"),
      role: payload.role,
      playerId: payload.playerId ?? null,
    },
    secret: SECRET,
  });
}

function makeReq(
  url: string,
  options: { method?: string; body?: any; token?: string } = {}
): NextRequest {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers["cookie"] = `next-auth.session-token=${options.token}`;
  }
  return new NextRequest(url, {
    method: options.method || "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

async function runTests() {
  console.log("=================================================");
  console.log("   TDD PHASE 2 TRIAL SQUAD VERIFICATION SUITE    ");
  console.log("=================================================\n");

  const failures: string[] = [];
  function check(condition: boolean, label: string) {
    if (condition) {
      console.log(`  ✓ ${label}`);
    } else {
      console.error(`  ✗ FAIL: ${label}`);
      failures.push(label);
    }
  }

  // Dynamic import of /api/squads routes so RED phase reports missing routes cleanly
  let squadsRoute: any;
  let squadByIdRoute: any;
  let candidatesRoute: any;
  try {
    squadsRoute = await import("../app/api/squads/route");
    squadByIdRoute = await import("../app/api/squads/[id]/route");
    candidatesRoute = await import("../app/api/squads/candidates/route");
  } catch (err: any) {
    console.error("  ✗ FAIL: /api/squads route modules not yet implemented:");
    console.error(`    ${err?.message || err}`);
    console.log("\n=================================================");
    console.error("❌ TDD TRIAL SQUAD FAILED (RED: routes missing)");
    console.log("=================================================");
    process.exit(1);
  }

  const { GET: getSquads, POST: postSquads } = squadsRoute;
  const {
    GET: getSquadById,
    PATCH: patchSquadById,
    PUT: putSquadById,
    DELETE: deleteSquadById,
  } = squadByIdRoute;
  const { GET: getCandidates } = candidatesRoute;

  const db = await getDb();
  await db.collection("players").deleteMany({ name: { $regex: /^(Cric |Foot )/ } });
  await db.collection("sessions").deleteMany({});
  await db.collection("matches").deleteMany({});
  await db.collection("squads").deleteMany({});

  try {

  // Create 6 Cricket players (one with lowercase "cricket" to test case-insensitive matching),
  // 1 Ready Cricket player with 0 avg, 1 Ready Cricket player with NO score in Cricket (null),
  // 1 non-Ready Cricket player with score 100, and 4 Ready Football players.
  const cricketSpecs = [
    { name: "Cric P1 (90)", sport: "Cricket", avgScores: [90, 90] }, // avg 90
    { name: "Cric P2 (80)", sport: "cricket", avgScores: [80, 80] }, // avg 80, lowercase sport
    { name: "Cric P3 (70)", sport: "Cricket", avgScores: [70, 70] }, // avg 70
    { name: "Cric P4 (60)", sport: "Cricket", avgScores: [60, 60] }, // avg 60
    { name: "Cric P5 (50)", sport: "Cricket", avgScores: [50, 50] }, // avg 50
    { name: "Cric P6 (40)", sport: "Cricket", avgScores: [40, 40] }, // avg 40 (6th -> out)
  ];

  const cricketIds: string[] = [];
  for (const spec of cricketSpecs) {
    const res = await db.collection("players").insertOne({
      name: spec.name,
      age: 18,
      sport: spec.sport,
    });
    cricketIds.push(res.insertedId.toString());
  }

  // Zero-avg Ready Cricket player & Null-avg Ready Cricket player & Non-Ready High-Score player
  const cZeroRes = await db.collection("players").insertOne({
    name: "Cric ZeroAvg",
    age: 18,
    sport: "Cricket",
  });
  const cZeroId = cZeroRes.insertedId.toString();

  const cNullRes = await db.collection("players").insertOne({
    name: "Cric NullAvg",
    age: 18,
    sport: "Cricket",
  });
  const cNullId = cNullRes.insertedId.toString();

  const cNonReadyRes = await db.collection("players").insertOne({
    name: "Cric NonReady (100)",
    age: 18,
    sport: "Cricket",
  });
  const cNonReadyId = cNonReadyRes.insertedId.toString();

  // 4 Ready Football players
  const footballIds: string[] = [];
  for (let i = 1; i <= 4; i++) {
    const res = await db.collection("players").insertOne({
      name: `Foot P${i}`,
      age: 18,
      sport: "Football",
    });
    footballIds.push(res.insertedId.toString());
  }

  // Seed 2 closed Cricket sessions: all Ready Cricket players present, cNonReady absent
  const allReadyCricketIds = [...cricketIds, cZeroId, cNullId];
  await db.collection("sessions").insertMany([
    {
      date: "2026-11-01",
      sport: "Cricket",
      status: "closed",
      attendance: [
        ...allReadyCricketIds.map((id) => ({ playerId: new ObjectId(id), status: "present" })),
        { playerId: new ObjectId(cNonReadyId), status: "absent" },
      ],
    },
    {
      date: "2026-11-02",
      sport: "Cricket",
      status: "closed",
      attendance: [
        ...allReadyCricketIds.map((id) => ({ playerId: new ObjectId(id), status: "present" })),
        { playerId: new ObjectId(cNonReadyId), status: "absent" },
      ],
    },
  ]);

  // Seed 2 Cricket matches for cricketIds, cZeroId (score 0), cNonReadyId (score 100)
  await db.collection("matches").insertMany([
    {
      date: "2026-11-01",
      sport: "Cricket",
      opponent: "Seed CC 1",
      scores: [
        ...cricketIds.map((id, idx) => ({
          playerId: new ObjectId(id),
          score: cricketSpecs[idx].avgScores[0],
        })),
        { playerId: new ObjectId(cZeroId), score: 0 },
        { playerId: new ObjectId(cNonReadyId), score: 100 },
      ],
    },
    {
      date: "2026-11-02",
      sport: "Cricket",
      opponent: "Seed CC 2",
      scores: [
        ...cricketIds.map((id, idx) => ({
          playerId: new ObjectId(id),
          score: cricketSpecs[idx].avgScores[1],
        })),
        { playerId: new ObjectId(cZeroId), score: 0 },
        { playerId: new ObjectId(cNonReadyId), score: 100 },
      ],
    },
  ]);

  // Give cNullId 2 Football matches so matchCount >= 2 (Ready), while having NO Cricket score (averageScore: null in Cricket)
  await db.collection("matches").insertMany([
    {
      date: "2026-11-01",
      sport: "Football",
      opponent: "Seed FC 1",
      scores: [
        ...footballIds.map((id, idx) => ({ playerId: new ObjectId(id), score: (5 - idx) * 10 })),
        { playerId: new ObjectId(cNullId), score: 5 },
      ],
    },
    {
      date: "2026-11-02",
      sport: "Football",
      opponent: "Seed FC 2",
      scores: [
        ...footballIds.map((id, idx) => ({ playerId: new ObjectId(id), score: (5 - idx) * 10 })),
        { playerId: new ObjectId(cNullId), score: 5 },
      ],
    },
  ]);

  // Seed 2 closed Football sessions for the 4 Football players
  await db.collection("sessions").insertMany([
    {
      date: "2026-11-01",
      sport: "Football",
      status: "closed",
      attendance: footballIds.map((id) => ({ playerId: new ObjectId(id), status: "present" })),
    },
    {
      date: "2026-11-02",
      sport: "Football",
      status: "closed",
      attendance: footballIds.map((id) => ({ playerId: new ObjectId(id), status: "present" })),
    },
  ]);

  const coachJwt = await signJwt({ sub: new ObjectId().toString(), role: "coach", name: "Coach" });
  const scoutJwt = await signJwt({ sub: new ObjectId().toString(), role: "scout", name: "Scout" });
  const player1Jwt = await signJwt({
    sub: new ObjectId().toString(),
    role: "player",
    name: cricketSpecs[0].name,
    playerId: cricketIds[0],
  });
  const player6Jwt = await signJwt({
    sub: new ObjectId().toString(),
    role: "player",
    name: cricketSpecs[5].name,
    playerId: cricketIds[5],
  });

  // -------------------------------------------------------------
  // 1. Check 1: Top 5 by Sport Average, 6th Out, Case-Insensitive Sport
  // -------------------------------------------------------------
  console.log("▶ [1] Check 1: Top 5 by Sport Avg, 6th Out & Case-Insensitive Sport...");
  const squadDate = "2026-11-20";
  let cricketSquadId = "";
  {
    const res = await postSquads(
      makeReq("http://localhost:3000/api/squads", {
        method: "POST",
        body: { date: squadDate, sport: "Cricket", name: "Cricket Trial Squad" },
        token: coachJwt,
      })
    );
    const data = await res.json();
    cricketSquadId = data?._id?.toString() || "";
    check(res.status === 201 || res.status === 200, `POST /api/squads auto-pick Cricket -> 201/200 (got ${res.status})`);
    check(Array.isArray(data?.players) && data.players.length === 5, `Selected 5 players (got ${data?.players?.length})`);
    check(data?.isShort === false, `isShort === false for 5 players (got ${data?.isShort})`);

    const selectedIds = (data?.players || []).map((p: any) => p.playerId?.toString());
    check(
      selectedIds[0] === cricketIds[0] &&
        selectedIds[1] === cricketIds[1] &&
        selectedIds[2] === cricketIds[2] &&
        selectedIds[3] === cricketIds[3] &&
        selectedIds[4] === cricketIds[4],
      "Top 5 ordered descending by Cricket average (includes lowercase 'cricket' player P2)"
    );
    check(!selectedIds.includes(cricketIds[5]), "6th Ready player (avg 40) is OUT");
    check(!selectedIds.includes(cNonReadyId), "Non-Ready player (avg 100) is excluded from auto-pick");
  }

  // -------------------------------------------------------------
  // 2. 0 Average vs No Score (null) & Non-Ready Refusal
  // -------------------------------------------------------------
  console.log("\n▶ [2] 0 Average vs Null Score Ordering & Non-Ready Refusal...");
  {
    const candRes = await getCandidates(
      makeReq(`http://localhost:3000/api/squads/candidates?sport=Cricket&date=${squadDate}`, {
        token: coachJwt,
      })
    );
    const candData = await candRes.json();
    check(candRes.status === 200, `GET /api/squads/candidates -> 200 (got ${candRes.status})`);

    const pool: any[] = Array.isArray(candData) ? candData : candData?.candidates || candData?.ready || [];
    const zeroIdx = pool.findIndex((c: any) => (c.playerId || c.player?._id)?.toString() === cZeroId);
    const nullIdx = pool.findIndex((c: any) => (c.playerId || c.player?._id)?.toString() === cNullId);
    check(
      zeroIdx !== -1 && nullIdx !== -1 && zeroIdx < nullIdx,
      `Ready player with 0 avg (idx=${zeroIdx}) ranks ahead of Ready player with null score (idx=${nullIdx})`
    );

    // Manually adding non-Ready player (score 100) -> 400
    const nonReadyPatch = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { addPlayerId: cNonReadyId },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    check(
      nonReadyPatch.status === 400,
      `Adding non-Ready player (score 100) via PATCH -> 400 (got ${nonReadyPatch.status})`
    );
  }

  // -------------------------------------------------------------
  // 3. Check 2: Short Squad (< 5 Ready players -> isShort === true)
  // -------------------------------------------------------------
  console.log("\n▶ [3] Check 2: Short Squad (4 Ready Football players)...");
  let footballSquadId = "";
  {
    const res = await postSquads(
      makeReq("http://localhost:3000/api/squads", {
        method: "POST",
        body: { date: squadDate, sport: "Football", name: "Football Trial Squad" },
        token: coachJwt,
      })
    );
    const data = await res.json();
    footballSquadId = data?._id?.toString() || "";
    check(res.status === 201 || res.status === 200, `POST /api/squads Football -> 201/200 (got ${res.status})`);
    check(Array.isArray(data?.players) && data.players.length === 4, `Selected 4 players (got ${data?.players?.length})`);
    check(data?.isShort === true, `isShort === true for 4 players (got ${data?.isShort})`);
  }

  // -------------------------------------------------------------
  // 4. Check 3: One Squad Per Player Per Date (Cross-Sport Refusal)
  // -------------------------------------------------------------
  console.log("\n▶ [4] Check 3: Cross-Sport Same-Date Refusal & Different-Date Allowance...");
  {
    // Attempt to add Cricket squad member cricketIds[0] to Football squad on same date via PATCH -> 400
    const patchConflict = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${footballSquadId}`, {
        method: "PATCH",
        body: { addPlayerId: cricketIds[0] },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: footballSquadId }) }
    );
    check(
      patchConflict.status === 400,
      `PATCH adding same-date Cricket player to Football squad -> 400 (got ${patchConflict.status})`
    );

    // Attempt to POST a new Football squad on same date including cricketIds[0] -> 400
    const postConflict = await postSquads(
      makeReq("http://localhost:3000/api/squads", {
        method: "POST",
        body: {
          date: squadDate,
          sport: "Football",
          playerIds: [footballIds[0], cricketIds[0]],
        },
        token: coachJwt,
      })
    );
    check(
      postConflict.status === 400,
      `POST /api/squads with same-date Cricket player on Football -> 400 (got ${postConflict.status})`
    );

    // Allowed on a DIFFERENT date (e.g. 2026-11-21)
    const diffDateRes = await postSquads(
      makeReq("http://localhost:3000/api/squads", {
        method: "POST",
        body: {
          date: "2026-11-21",
          sport: "Cricket",
          playerIds: [cricketIds[0]],
        },
        token: coachJwt,
      })
    );
    check(
      diffDateRes.status === 201 || diffDateRes.status === 200,
      `Same player allowed on a different date (2026-11-21) -> 201/200 (got ${diffDateRes.status})`
    );
  }

  // -------------------------------------------------------------
  // 5. Pre-Lock Edits & Check 4: Lock Immutability
  // -------------------------------------------------------------
  console.log("\n▶ [5] Pre-Lock Edits & Check 4: Lock Immutability...");
  {
    // Rename pre-lock
    const renameRes = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { name: "Renamed Cricket Squad" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    const renameData = await renameRes.json();
    check(
      renameRes.status === 200 && renameData?.name === "Renamed Cricket Squad",
      `Pre-lock rename -> 200 (name="${renameData?.name}")`
    );

    // Remove 1 player -> 4 players, isShort === true
    const removeRes = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { removePlayerId: cricketIds[4] },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    const removeData = await removeRes.json();
    check(
      removeRes.status === 200 && removeData?.players?.length === 4 && removeData?.isShort === true,
      `Pre-lock remove recomputes isShort=true (len=${removeData?.players?.length}, isShort=${removeData?.isShort})`
    );

    // Swap/add cricketIds[5] -> 5 players, isShort === false, sorted descending
    const addRes = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { addPlayerId: cricketIds[5] },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    const addData = await addRes.json();
    check(
      addRes.status === 200 && addData?.players?.length === 5 && addData?.isShort === false,
      `Pre-lock add recomputes isShort=false (len=${addData?.players?.length}, isShort=${addData?.isShort})`
    );

    // Lock the squad
    const lockRes = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { status: "locked" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    const lockData = await lockRes.json();
    check(lockRes.status === 200 && lockData?.status === "locked", `Lock squad -> 200, status="locked"`);

    // Post-lock mutations all refused (400)
    const patchAfterLock = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { name: "Tampered Name" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    check(patchAfterLock.status === 400, `PATCH on locked squad -> 400 (got ${patchAfterLock.status})`);

    const unlockAfterLock = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { status: "open" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    check(unlockAfterLock.status === 400, `Unlock attempt on locked squad -> 400 (got ${unlockAfterLock.status})`);

    const putAfterLock = await putSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PUT",
        body: { name: "Tampered PUT" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    check(putAfterLock.status === 400, `PUT on locked squad -> 400 (got ${putAfterLock.status})`);

    const deleteAfterLock = await deleteSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "DELETE",
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    check(deleteAfterLock.status === 400, `DELETE on locked squad -> 400 (got ${deleteAfterLock.status})`);

    const postOverwriteLock = await postSquads(
      makeReq("http://localhost:3000/api/squads", {
        method: "POST",
        body: { date: squadDate, sport: "Cricket" },
        token: coachJwt,
      })
    );
    check(postOverwriteLock.status === 400, `POST overwrite on locked (date, sport) -> 400 (got ${postOverwriteLock.status})`);

    // Snapshot stays frozen
    const frozenRes = await getSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, { token: coachJwt }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    const frozenData = await frozenRes.json();
    check(
      frozenData?.name === "Renamed Cricket Squad" && frozenData?.status === "locked",
      "Locked squad snapshot stays frozen"
    );
  }

  // -------------------------------------------------------------
  // 6. Check 5: Closed Session Stays Closed + Absent Player Refused on Match
  // -------------------------------------------------------------
  console.log("\n▶ [6] Check 5: Closed Session Stays Closed + Absent Match Refusal...");
  {
    const cDate = "2026-11-22";
    const sRes = await postSessions(
      makeReq("http://localhost:3000/api/sessions", {
        method: "POST",
        body: { date: cDate, sport: "Cricket" },
        token: coachJwt,
      })
    );
    const sData = await sRes.json();
    const sId = sData._id.toString();

    await patchSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "PATCH",
        body: { playerId: cricketIds[0], status: "present" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );

    await patchSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "PATCH",
        body: { status: "closed" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );

    const reopenRes = await patchSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "PATCH",
        body: { status: "open" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );
    check(reopenRes.status === 400, `Closed session stays closed on reopen attempt -> 400 (got ${reopenRes.status})`);

    const delSessionRes = await deleteSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "DELETE",
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );
    check(delSessionRes.status === 400, `Closed session DELETE -> 400 (got ${delSessionRes.status})`);

    const absentMatchRes = await postMatches(
      makeReq("http://localhost:3000/api/matches", {
        method: "POST",
        body: {
          date: cDate,
          sport: "Cricket",
          opponent: "Check5 CC",
          scores: [{ playerId: cricketIds[1], score: 30 }], // absent on cDate
        },
        token: coachJwt,
      })
    );
    check(absentMatchRes.status === 400, `Absent player refused on match -> 400 (got ${absentMatchRes.status})`);
  }

  // -------------------------------------------------------------
  // 7. Server-Side Squad Role Isolation (Player & Scout)
  // -------------------------------------------------------------
  console.log("\n▶ [7] Server-Side Squad Role Isolation...");
  {
    // Player 1 (IN squad) sees only own in/out + own averageScore
    const p1SquadRes = await getSquads(makeReq("http://localhost:3000/api/squads", { token: player1Jwt }));
    const p1SquadData = await p1SquadRes.json();
    check(p1SquadRes.status === 200 && Array.isArray(p1SquadData), `Player GET /api/squads -> 200`);
    const p1Entry = p1SquadData.find((s: any) => s.squadId?.toString() === cricketSquadId || s._id?.toString() === cricketSquadId);
    check(
      p1Entry && p1Entry.status === "in" && p1Entry.averageScore === 90 && !Array.isArray(p1Entry.players),
      `Player sees strictly own IN result + own avg (status=${p1Entry?.status}, avg=${p1Entry?.averageScore}, playersOmitted=${!Array.isArray(p1Entry?.players)})`
    );

    // Player 6 (was swapped IN earlier before lock; check player 4/5 who was removed -> OUT)
    const p5Jwt = await signJwt({
      sub: new ObjectId().toString(),
      role: "player",
      name: cricketSpecs[4].name,
      playerId: cricketIds[4],
    });
    const p5SquadRes = await getSquads(makeReq("http://localhost:3000/api/squads", { token: p5Jwt }));
    const p5SquadData = await p5SquadRes.json();
    const p5Entry = p5SquadData.find((s: any) => s.squadId?.toString() === cricketSquadId || s._id?.toString() === cricketSquadId);
    check(
      p5Entry && p5Entry.status === "out" && p5Entry.averageScore === 50 && !Array.isArray(p5Entry.players),
      `Removed player sees strictly own OUT result + own avg (status=${p5Entry?.status}, avg=${p5Entry?.averageScore})`
    );

    // Player ?playerId=<other> -> 403
    const pOtherRes = await getSquads(
      makeReq(`http://localhost:3000/api/squads?playerId=${cricketIds[1]}`, { token: player1Jwt })
    );
    check(pOtherRes.status === 403, `Player GET /api/squads?playerId=<other> -> 403 (got ${pOtherRes.status})`);

    // Player mutations -> 403
    const pPost = await postSquads(
      makeReq("http://localhost:3000/api/squads", {
        method: "POST",
        body: { date: "2026-11-25", sport: "Cricket" },
        token: player1Jwt,
      })
    );
    check(pPost.status === 403, `Player POST /api/squads -> 403 (got ${pPost.status})`);

    const pPatch = await patchSquadById(
      makeReq(`http://localhost:3000/api/squads/${cricketSquadId}`, {
        method: "PATCH",
        body: { name: "Hack" },
        token: player1Jwt,
      }),
      { params: Promise.resolve({ id: cricketSquadId }) }
    );
    check(pPatch.status === 403, `Player PATCH /api/squads/[id] -> 403 (got ${pPatch.status})`);

    // Scout: make locked member cricketIds[3] lose readiness by adding 2 absent Cricket sessions
    await db.collection("sessions").insertMany([
      {
        date: "2026-11-23",
        sport: "Cricket",
        status: "closed",
        attendance: [{ playerId: new ObjectId(cricketIds[3]), status: "absent" }],
      },
      {
        date: "2026-11-24",
        sport: "Cricket",
        status: "closed",
        attendance: [{ playerId: new ObjectId(cricketIds[3]), status: "absent" }],
      },
    ]);

    const scoutRes = await getSquads(makeReq("http://localhost:3000/api/squads", { token: scoutJwt }));
    const scoutData = await scoutRes.json();
    check(scoutRes.status === 200 && Array.isArray(scoutData), `Scout GET /api/squads -> 200`);
    const scoutCricket = scoutData.find((s: any) => s._id?.toString() === cricketSquadId);
    const scoutMemberIds = (scoutCricket?.players || []).map((p: any) => p.playerId?.toString());
    check(
      scoutCricket &&
        !scoutMemberIds.includes(cricketIds[3]) &&
        scoutCricket.players.every((p: any) => typeof p.averageScore === "number" || p.averageScore === null),
      `Scout sees squad + averages with zero non-Ready players even when locked member loses readiness`
    );

    // Scout GET /api/squads/candidates -> 403
    const scoutCand = await getCandidates(
      makeReq(`http://localhost:3000/api/squads/candidates?sport=Cricket&date=${squadDate}`, {
        token: scoutJwt,
      })
    );
    check(scoutCand.status === 403, `Scout GET /api/squads/candidates -> 403 (got ${scoutCand.status})`);

    // Scout mutations -> 403
    const sPost = await postSquads(
      makeReq("http://localhost:3000/api/squads", {
        method: "POST",
        body: { date: "2026-11-25", sport: "Cricket" },
        token: scoutJwt,
      })
    );
    check(sPost.status === 403, `Scout POST /api/squads -> 403 (got ${sPost.status})`);

    const sDel = await deleteSquadById(
      makeReq(`http://localhost:3000/api/squads/${footballSquadId}`, {
        method: "DELETE",
        token: scoutJwt,
      }),
      { params: Promise.resolve({ id: footballSquadId }) }
    );
    check(sDel.status === 403, `Scout DELETE /api/squads/[id] -> 403 (got ${sDel.status})`);
  }
  } finally {
    await db.collection("players").deleteMany({ name: { $regex: /^(Cric |Foot )/ } });
    await db.collection("sessions").deleteMany({});
    await db.collection("matches").deleteMany({});
    await db.collection("squads").deleteMany({});

    const remainingPlayers = await db.collection("players").find().toArray();
    if (remainingPlayers.length < 3) {
      await db.collection("players").deleteMany({});
      await db.collection("players").insertMany([
        { name: "Rohit Kumar", age: 17, sport: "Football" },
        { name: "Priya Murmu", age: 16, sport: "Football" },
        { name: "Amit Soren", age: 18, sport: "Football" },
      ]);
    }
  }

  console.log("\n=================================================");
  if (failures.length > 0) {
    console.error(`❌ TDD TRIAL SQUAD FAILED (${failures.length} failures):`);
    failures.forEach((f, i) => console.error(`  ${i + 1}. ${f}`));
    console.log("=================================================");
    process.exit(1);
  }
  console.log("✅ ALL TDD TRIAL SQUAD TESTS PASSED!");
  console.log("=================================================");
  process.exit(0);
}

runTests().catch((err) => {
  console.error("❌ Unhandled test error:", err);
  process.exit(1);
});
