import { NextRequest } from "next/server";
import { encode } from "next-auth/jwt";
import { ObjectId } from "mongodb";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

process.env.TEST_ENFORCE_AUTH = "1";
process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "tdd-test-secret-key-2026";

import { getDb } from "../lib/db";
import { GET as getPlayers, POST as postPlayers } from "../app/api/players/route";
import {
  GET as getPlayerById,
  PUT as putPlayerById,
  DELETE as deletePlayerById,
} from "../app/api/players/[id]/route";
import { GET as getSessions, POST as postSessions } from "../app/api/sessions/route";
import {
  GET as getSessionById,
  PATCH as patchSessionById,
  DELETE as deleteSessionById,
} from "../app/api/sessions/[id]/route";
import { GET as getMatches, POST as postMatches } from "../app/api/matches/route";
import {
  GET as getMatchById,
  PATCH as patchMatchById,
  DELETE as deleteMatchById,
} from "../app/api/matches/[id]/route";
import { GET as getReady } from "../app/api/ready/route";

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
  console.log("   TDD PHASE 1 FIXES VERIFICATION SUITE          ");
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

  const db = await getDb();
  await db.collection("sessions").deleteMany({});
  await db.collection("matches").deleteMany({});

  const players = await db.collection("players").find().toArray();
  if (players.length < 3) {
    throw new Error(`Expected at least 3 seeded players, found ${players.length}`);
  }
  const [p1, p2, p3] = players;
  const p1Id = p1._id.toString();
  const p2Id = p2._id.toString();
  const p3Id = p3._id.toString();

  // Seed readiness for p1 (100% attendance across 2 sessions + 2 matches) so scout has >= 1 Ready player,
  // while p2 and p3 remain non-Ready (0% / <2 matches)
  const readyDate1 = "2026-10-01";
  const readyDate2 = "2026-10-02";
  await db.collection("sessions").insertMany([
    {
      date: readyDate1,
      sport: p1.sport || "Football",
      status: "closed",
      attendance: [
        { playerId: p1._id, status: "present" },
        { playerId: p2._id, status: "absent" },
        { playerId: p3._id, status: "absent" },
      ],
    },
    {
      date: readyDate2,
      sport: p1.sport || "Football",
      status: "closed",
      attendance: [
        { playerId: p1._id, status: "present" },
        { playerId: p2._id, status: "absent" },
        { playerId: p3._id, status: "absent" },
      ],
    },
  ]);
  await db.collection("matches").insertMany([
    {
      date: readyDate1,
      sport: p1.sport || "Football",
      opponent: "Setup FC 1",
      scores: [{ playerId: p1._id, score: 2 }],
    },
    {
      date: readyDate2,
      sport: p1.sport || "Football",
      opponent: "Setup FC 2",
      scores: [{ playerId: p1._id, score: 3 }],
    },
  ]);

  const coachJwt = await signJwt({ sub: new ObjectId().toString(), role: "coach", name: "Coach" });
  const scoutJwt = await signJwt({ sub: new ObjectId().toString(), role: "scout", name: "Scout" });
  const player1Jwt = await signJwt({
    sub: new ObjectId().toString(),
    role: "player",
    name: p1.name,
    playerId: p1Id,
  });

  // -------------------------------------------------------------
  // 1. Unauthenticated requests -> 401
  // -------------------------------------------------------------
  console.log("▶ [1] Unauthenticated Requests (401)...");
  {
    const rPlayers = await getPlayers(makeReq("http://localhost:3000/api/players"));
    check(rPlayers.status === 401, `GET /api/players unauthenticated -> 401 (got ${rPlayers.status})`);

    const rSessions = await getSessions(makeReq("http://localhost:3000/api/sessions"));
    check(rSessions.status === 401, `GET /api/sessions unauthenticated -> 401 (got ${rSessions.status})`);

    const rMatches = await getMatches(makeReq("http://localhost:3000/api/matches"));
    check(rMatches.status === 401, `GET /api/matches unauthenticated -> 401 (got ${rMatches.status})`);

    const rReady = await getReady(makeReq("http://localhost:3000/api/ready"));
    check(rReady.status === 401, `GET /api/ready unauthenticated -> 401 (got ${rReady.status})`);

    const rPostPlayer = await postPlayers(
      makeReq("http://localhost:3000/api/players", {
        method: "POST",
        body: { name: "Unauth", age: 18, sport: "Football" },
      })
    );
    check(rPostPlayer.status === 401, `POST /api/players unauthenticated -> 401 (got ${rPostPlayer.status})`);
  }

  // -------------------------------------------------------------
  // 2. Player JWT Isolation & Role Enforcement (403)
  // -------------------------------------------------------------
  console.log("\n▶ [2] Player JWT Role & Row Isolation...");
  {
    // GET /api/ready with no playerId returns strictly own row
    const rOwn = await getReady(makeReq("http://localhost:3000/api/ready", { token: player1Jwt }));
    const dOwn = await rOwn.json();
    check(
      rOwn.status === 200 &&
        Array.isArray(dOwn) &&
        dOwn.length === 1 &&
        dOwn[0]?.player?._id?.toString() === p1Id,
      `Player GET /api/ready returns only own row (status=${rOwn.status}, len=${Array.isArray(dOwn) ? dOwn.length : "non-array"})`
    );

    // GET /api/ready?playerId=<other> -> 403
    const rOther = await getReady(
      makeReq(`http://localhost:3000/api/ready?playerId=${p2Id}`, { token: player1Jwt })
    );
    check(rOther.status === 403, `Player GET /api/ready?playerId=<other> -> 403 (got ${rOther.status})`);

    // GET /api/players, /api/sessions, /api/matches -> 403
    const rP = await getPlayers(makeReq("http://localhost:3000/api/players", { token: player1Jwt }));
    check(rP.status === 403, `Player GET /api/players -> 403 (got ${rP.status})`);

    const rS = await getSessions(makeReq("http://localhost:3000/api/sessions", { token: player1Jwt }));
    check(rS.status === 403, `Player GET /api/sessions -> 403 (got ${rS.status})`);

    const rM = await getMatches(makeReq("http://localhost:3000/api/matches", { token: player1Jwt }));
    check(rM.status === 403, `Player GET /api/matches -> 403 (got ${rM.status})`);

    // Mutations -> 403
    const dummyId = new ObjectId().toString();
    const m1 = await postPlayers(
      makeReq("http://localhost:3000/api/players", {
        method: "POST",
        body: { name: "Hack", age: 18, sport: "Football" },
        token: player1Jwt,
      })
    );
    check(m1.status === 403, `Player POST /api/players -> 403 (got ${m1.status})`);

    const m2 = await putPlayerById(
      makeReq(`http://localhost:3000/api/players/${p1Id}`, {
        method: "PUT",
        body: { name: "Hack" },
        token: player1Jwt,
      }),
      { params: Promise.resolve({ id: p1Id }) }
    );
    check(m2.status === 403, `Player PUT /api/players/[id] -> 403 (got ${m2.status})`);

    const m3 = await deletePlayerById(
      makeReq(`http://localhost:3000/api/players/${p1Id}`, {
        method: "DELETE",
        token: player1Jwt,
      }),
      { params: Promise.resolve({ id: p1Id }) }
    );
    check(m3.status === 403, `Player DELETE /api/players/[id] -> 403 (got ${m3.status})`);

    const m4 = await postSessions(
      makeReq("http://localhost:3000/api/sessions", {
        method: "POST",
        body: { date: "2026-10-10", sport: "Football" },
        token: player1Jwt,
      })
    );
    check(m4.status === 403, `Player POST /api/sessions -> 403 (got ${m4.status})`);

    const m5 = await patchSessionById(
      makeReq(`http://localhost:3000/api/sessions/${dummyId}`, {
        method: "PATCH",
        body: { status: "closed" },
        token: player1Jwt,
      }),
      { params: Promise.resolve({ id: dummyId }) }
    );
    check(m5.status === 403, `Player PATCH /api/sessions/[id] -> 403 (got ${m5.status})`);

    const m6 = await deleteSessionById(
      makeReq(`http://localhost:3000/api/sessions/${dummyId}`, {
        method: "DELETE",
        token: player1Jwt,
      }),
      { params: Promise.resolve({ id: dummyId }) }
    );
    check(m6.status === 403, `Player DELETE /api/sessions/[id] -> 403 (got ${m6.status})`);

    const m7 = await postMatches(
      makeReq("http://localhost:3000/api/matches", {
        method: "POST",
        body: { date: "2026-10-10", sport: "Football", scores: [{ playerId: p1Id, score: 1 }] },
        token: player1Jwt,
      })
    );
    check(m7.status === 403, `Player POST /api/matches -> 403 (got ${m7.status})`);

    const m8 = await patchMatchById(
      makeReq(`http://localhost:3000/api/matches/${dummyId}`, {
        method: "PATCH",
        body: { opponent: "Hack" },
        token: player1Jwt,
      }),
      { params: Promise.resolve({ id: dummyId }) }
    );
    check(m8.status === 403, `Player PATCH /api/matches/[id] -> 403 (got ${m8.status})`);

    const m9 = await deleteMatchById(
      makeReq(`http://localhost:3000/api/matches/${dummyId}`, {
        method: "DELETE",
        token: player1Jwt,
      }),
      { params: Promise.resolve({ id: dummyId }) }
    );
    check(m9.status === 403, `Player DELETE /api/matches/[id] -> 403 (got ${m9.status})`);
  }

  // -------------------------------------------------------------
  // 3. Scout JWT Role & Ready-Only Enforcement (403)
  // -------------------------------------------------------------
  console.log("\n▶ [3] Scout JWT Role & Ready-Only Enforcement...");
  {
    const rNoFilter = await getReady(makeReq("http://localhost:3000/api/ready", { token: scoutJwt }));
    const dNoFilter = await rNoFilter.json();
    check(
      rNoFilter.status === 200 &&
        Array.isArray(dNoFilter) &&
        dNoFilter.length > 0 &&
        dNoFilter.every((r: any) => r.isReady === true),
      `Scout GET /api/ready (no filter) returns ONLY isReady===true (len=${Array.isArray(dNoFilter) ? dNoFilter.length : "err"}, allReady=${Array.isArray(dNoFilter) && dNoFilter.every((r: any) => r.isReady === true)})`
    );

    const rReadyFalse = await getReady(
      makeReq("http://localhost:3000/api/ready?readyOnly=false", { token: scoutJwt })
    );
    const dReadyFalse = await rReadyFalse.json();
    check(
      rReadyFalse.status === 200 &&
        Array.isArray(dReadyFalse) &&
        dReadyFalse.every((r: any) => r.isReady === true),
      `Scout GET /api/ready?readyOnly=false still returns ONLY isReady===true`
    );

    const rNonReadyId = await getReady(
      makeReq(`http://localhost:3000/api/ready?playerId=${p2Id}`, { token: scoutJwt })
    );
    const dNonReadyId = await rNonReadyId.json();
    check(
      rNonReadyId.status === 200 && Array.isArray(dNonReadyId) && dNonReadyId.length === 0,
      `Scout GET /api/ready?playerId=<nonReadyId> returns [] (len=${Array.isArray(dNonReadyId) ? dNonReadyId.length : "err"})`
    );

    const rP = await getPlayers(makeReq("http://localhost:3000/api/players", { token: scoutJwt }));
    check(rP.status === 403, `Scout GET /api/players -> 403 (got ${rP.status})`);

    const rS = await getSessions(makeReq("http://localhost:3000/api/sessions", { token: scoutJwt }));
    check(rS.status === 403, `Scout GET /api/sessions -> 403 (got ${rS.status})`);

    const rM = await getMatches(makeReq("http://localhost:3000/api/matches", { token: scoutJwt }));
    check(rM.status === 403, `Scout GET /api/matches -> 403 (got ${rM.status})`);

    const dummyId = new ObjectId().toString();
    const sm1 = await postPlayers(
      makeReq("http://localhost:3000/api/players", {
        method: "POST",
        body: { name: "Hack", age: 18, sport: "Football" },
        token: scoutJwt,
      })
    );
    check(sm1.status === 403, `Scout POST /api/players -> 403 (got ${sm1.status})`);

    const sm2 = await postSessions(
      makeReq("http://localhost:3000/api/sessions", {
        method: "POST",
        body: { date: "2026-10-10", sport: "Football" },
        token: scoutJwt,
      })
    );
    check(sm2.status === 403, `Scout POST /api/sessions -> 403 (got ${sm2.status})`);

    const sm3 = await postMatches(
      makeReq("http://localhost:3000/api/matches", {
        method: "POST",
        body: { date: "2026-10-10", sport: "Football", scores: [{ playerId: p1Id, score: 1 }] },
        token: scoutJwt,
      })
    );
    check(sm3.status === 403, `Scout POST /api/matches -> 403 (got ${sm3.status})`);

    const sm4 = await deleteMatchById(
      makeReq(`http://localhost:3000/api/matches/${dummyId}`, {
        method: "DELETE",
        token: scoutJwt,
      }),
      { params: Promise.resolve({ id: dummyId }) }
    );
    check(sm4.status === 403, `Scout DELETE /api/matches/[id] -> 403 (got ${sm4.status})`);
  }

  // -------------------------------------------------------------
  // 4. Strict Check 2: No Absent-Player Match Override (API & UI)
  // -------------------------------------------------------------
  console.log("\n▶ [4] Strict Check 2: No Absent-Player Match Override...");
  {
    const testDate = "2026-10-15";
    const sRes = await postSessions(
      makeReq("http://localhost:3000/api/sessions", {
        method: "POST",
        body: { date: testDate, sport: "Football" },
        token: coachJwt,
      })
    );
    const sData = await sRes.json();
    const sId = sData._id.toString();

    await patchSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "PATCH",
        body: { playerId: p1Id, status: "present" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );

    // POST /api/matches with absent p2 + coachOverride:true & coachOverrides:[p2Id] -> 400
    const postOverrideRes = await postMatches(
      makeReq("http://localhost:3000/api/matches", {
        method: "POST",
        body: {
          date: testDate,
          sport: "Football",
          opponent: "Override Test FC",
          coachOverrides: [p2Id],
          scores: [
            { playerId: p1Id, score: 2 },
            { playerId: p2Id, score: 1, coachOverride: true },
          ],
        },
        token: coachJwt,
      })
    );
    check(
      postOverrideRes.status === 400,
      `POST /api/matches refuses absent player even with coachOverride -> 400 (got ${postOverrideRes.status})`
    );

    // Create valid match with p1, then PATCH adding absent p2 with override -> 400
    const validMatchRes = await postMatches(
      makeReq("http://localhost:3000/api/matches", {
        method: "POST",
        body: {
          date: testDate,
          sport: "Football",
          opponent: "Valid FC",
          scores: [{ playerId: p1Id, score: 2 }],
        },
        token: coachJwt,
      })
    );
    const validMatch = await validMatchRes.json();
    const mId = validMatch._id.toString();

    const patchOverrideRes = await patchMatchById(
      makeReq(`http://localhost:3000/api/matches/${mId}`, {
        method: "PATCH",
        body: {
          coachOverrides: [p2Id],
          scores: [
            { playerId: p1Id, score: 2 },
            { playerId: p2Id, score: 5, coachOverride: true },
          ],
        },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: mId }) }
    );
    check(
      patchOverrideRes.status === 400,
      `PATCH /api/matches/[id] refuses absent player even with coachOverride -> 400 (got ${patchOverrideRes.status})`
    );

    // Static UI check: coach-mobile-shell.tsx has no absent-player Override controls
    const shellPath = path.join(process.cwd(), "src/components/coach-mobile-shell.tsx");
    const shellContent = fs.readFileSync(shellPath, "utf-8");
    const hasOverrideControls =
      shellContent.includes("coachOverride") ||
      shellContent.includes("coachOverrides") ||
      shellContent.includes("matchOverrides") ||
      shellContent.includes("editMatchOverrides") ||
      /<span>\s*Override\s*<\/span>/.test(shellContent);
    check(!hasOverrideControls, "coach-mobile-shell.tsx has no absent-player Override controls");
  }

  // -------------------------------------------------------------
  // 5. Permanent Closed Session (API & UI)
  // -------------------------------------------------------------
  console.log("\n▶ [5] Permanent Closed Session Lock...");
  {
    const closeDate = "2026-10-16";
    const sRes = await postSessions(
      makeReq("http://localhost:3000/api/sessions", {
        method: "POST",
        body: { date: closeDate, sport: "Football" },
        token: coachJwt,
      })
    );
    const sData = await sRes.json();
    const sId = sData._id.toString();

    await patchSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "PATCH",
        body: { status: "closed" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );

    const reopenPatchRes = await patchSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "PATCH",
        body: { status: "open" },
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );
    check(
      reopenPatchRes.status === 400,
      `PATCH /api/sessions/[id] {status:"open"} on closed session -> 400 (got ${reopenPatchRes.status})`
    );

    const deleteClosedRes = await deleteSessionById(
      makeReq(`http://localhost:3000/api/sessions/${sId}`, {
        method: "DELETE",
        token: coachJwt,
      }),
      { params: Promise.resolve({ id: sId }) }
    );
    check(
      deleteClosedRes.status === 400,
      `DELETE /api/sessions/[id] on closed session -> 400 (got ${deleteClosedRes.status})`
    );

    const repostRes = await postSessions(
      makeReq("http://localhost:3000/api/sessions", {
        method: "POST",
        body: { date: closeDate, sport: "Football" },
        token: coachJwt,
      })
    );
    const repostData = await repostRes.json();
    check(
      repostData.status === "closed",
      `POST /api/sessions on closed (date, sport) keeps status:"closed" (got ${repostData.status})`
    );

    // Static UI check: coach-mobile-shell.tsx has no Unlock Session controls
    const shellPath = path.join(process.cwd(), "src/components/coach-mobile-shell.tsx");
    const shellContent = fs.readFileSync(shellPath, "utf-8");
    const hasUnlockControls =
      shellContent.includes("Unlock Session") ||
      shellContent.includes("Confirm Session Unlock") ||
      shellContent.includes("handleUnlockSession") ||
      shellContent.includes("unlockSessionConfirmOpen");
    check(!hasUnlockControls, "coach-mobile-shell.tsx has no Unlock Session controls");
  }

  // -------------------------------------------------------------
  // 6. No Silent Sample-Data Fallback
  // -------------------------------------------------------------
  console.log("\n▶ [6] No Silent Sample-Data Fallback in getDb()...");
  {
    const runSubprocessCheck = (extraEnv: Record<string, string | undefined>) => {
      const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production" };
      delete env.ALLOW_LOCAL_DB;
      delete env.FORCE_LOCAL_DB;
      delete env.MONGODB_URI;
      for (const [k, v] of Object.entries(extraEnv)) {
        if (v === undefined) delete env[k];
        else env[k] = v;
      }

      const script = `
        import { getDb } from "./src/lib/db";
        (async () => {
          try {
            await getDb();
            console.log("RETURNED_DB");
          } catch (err) {
            console.log("THREW:" + (err?.name || err?.constructor?.name || "Error"));
          }
        })();
      `;
      return execFileSync("npx", ["tsx", "-e", script], {
        env,
        cwd: process.cwd(),
        encoding: "utf-8",
        timeout: 25000,
      }).trim();
    };

    const outMissing = runSubprocessCheck({ MONGODB_URI: undefined });
    check(
      outMissing.includes("THREW:DatabaseUnavailableError"),
      `getDb() with ALLOW_LOCAL_DB unset & missing MONGODB_URI throws DatabaseUnavailableError (got: ${outMissing})`
    );

    const outUnreachable = runSubprocessCheck({
      MONGODB_URI: "mongodb://127.0.0.1:1/academy-desk?serverSelectionTimeoutMS=500&connectTimeoutMS=500",
    });
    check(
      outUnreachable.includes("THREW:DatabaseUnavailableError"),
      `getDb() with unreachable MONGODB_URI throws DatabaseUnavailableError (got: ${outUnreachable})`
    );
  }

  console.log("\n=================================================");
  if (failures.length > 0) {
    console.error(`❌ TDD PHASE 1 FIXES FAILED (${failures.length} failures):`);
    failures.forEach((f, i) => console.error(`  ${i + 1}. ${f}`));
    console.log("=================================================");
    process.exit(1);
  }
  console.log("✅ ALL TDD PHASE 1 FIXES PASSED!");
  console.log("=================================================");
  process.exit(0);
}

runTests().catch((err) => {
  console.error("❌ Unhandled test error:", err);
  process.exit(1);
});
