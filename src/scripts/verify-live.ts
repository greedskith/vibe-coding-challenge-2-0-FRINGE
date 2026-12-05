/**
 * Academy Desk — Production Live Smoke Test Suite
 *
 * Usage:
 *   BASE_URL=https://<your-deployment>.vercel.app npm run verify:live
 *   or:
 *   npx tsx src/scripts/verify-live.ts https://<your-deployment>.vercel.app
 */

function mergeCookies(jar: Map<string, string>, res: Response) {
  const getSetCookie = (res.headers as any).getSetCookie;
  const rawList: string[] =
    typeof getSetCookie === "function"
      ? getSetCookie.call(res.headers)
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie") as string]
        : [];

  for (const raw of rawList) {
    const firstPart = raw.split(";")[0];
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (val) jar.set(name, val);
    }
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function signInCredentials(
  baseUrl: string,
  username: string,
  password: string
): Promise<Map<string, string>> {
  const jar = new Map<string, string>();

  const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`, {
    redirect: "manual",
  });
  mergeCookies(jar, csrfRes);
  if (!csrfRes.ok) {
    throw new Error(`Failed to fetch CSRF token for ${username}: HTTP ${csrfRes.status}`);
  }
  const { csrfToken } = await csrfRes.json();
  if (!csrfToken) {
    throw new Error(`Missing csrfToken in /api/auth/csrf response`);
  }

  const body = new URLSearchParams({
    csrfToken,
    username,
    password,
    callbackUrl: baseUrl,
    json: "true",
  });

  const loginRes = await fetch(`${baseUrl}/api/auth/callback/credentials`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookieHeader(jar),
    },
    body: body.toString(),
    redirect: "manual",
  });
  mergeCookies(jar, loginRes);

  const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { Cookie: cookieHeader(jar) },
  });
  const session = await sessionRes.json().catch(() => null);
  if (!session?.user) {
    throw new Error(`Credentials login failed for ${username}`);
  }
  return jar;
}

async function authFetch(
  url: string,
  jar: Map<string, string>,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  const ck = cookieHeader(jar);
  if (ck) headers.set("Cookie", ck);
  return fetch(url, { ...init, headers });
}

async function runLiveVerification() {
  const baseUrlArg = process.argv[2] || process.env.BASE_URL || "http://localhost:3000";
  const baseUrl = baseUrlArg.replace(/\/+$/, "");

  console.log("=================================================");
  console.log("   RUNNING ACADEMY DESK LIVE PRODUCTION TEST     ");
  console.log(`   Target: ${baseUrl}`);
  console.log("=================================================\n");

  // Step 0: Unauthenticated 401 checks
  console.log("▶ [STEP 0] Verifying 401 on unauthenticated API calls...");
  for (const ep of ["/api/players", "/api/sessions", "/api/matches", "/api/ready", "/api/squads"]) {
    const r = await fetch(`${baseUrl}${ep}`);
    if (r.status !== 401) {
      throw new Error(`Expected 401 unauthenticated for ${ep}, got ${r.status}`);
    }
  }
  console.log("  ✓ All protected endpoints return HTTP 401 when unauthenticated.");

  // Authenticate coach, scout, rohit
  console.log("\n▶ [AUTH] Signing in coach, scout, and rohit via NextAuth credentials...");
  const coachJar = await signInCredentials(
    baseUrl,
    "coach",
    process.env.COACH_PASSWORD || "coach123"
  );
  const scoutJar = await signInCredentials(
    baseUrl,
    "scout",
    process.env.SCOUT_PASSWORD || "scout123"
  );
  const rohitJar = await signInCredentials(
    baseUrl,
    "rohit",
    process.env.ROHIT_PASSWORD || "rohit123"
  );
  console.log("  ✓ Authenticated coach, scout, and rohit.");

  // Wrong-role 403 checks
  console.log("\n▶ [RBAC] Verifying 403 wrong-role enforcement...");
  const scoutPlayersRes = await authFetch(`${baseUrl}/api/players`, scoutJar);
  if (scoutPlayersRes.status !== 403) {
    throw new Error(`Expected 403 for scout GET /api/players, got ${scoutPlayersRes.status}`);
  }
  const rohitSessionsRes = await authFetch(`${baseUrl}/api/sessions`, rohitJar);
  if (rohitSessionsRes.status !== 403) {
    throw new Error(`Expected 403 for player GET /api/sessions, got ${rohitSessionsRes.status}`);
  }
  const scoutPostSquadRes = await authFetch(`${baseUrl}/api/squads`, scoutJar, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2099-12-01", sport: "Football" }),
  });
  if (scoutPostSquadRes.status !== 403) {
    throw new Error(`Expected 403 for scout POST /api/squads, got ${scoutPostSquadRes.status}`);
  }
  console.log("  ✓ Wrong-role requests strictly refused with HTTP 403.");

  // Step 1: Health / Players check (as coach)
  console.log("\n▶ [STEP 1] Fetching registered athletes from live API (coach)...");
  const playersRes = await authFetch(`${baseUrl}/api/players`, coachJar);
  if (!playersRes.ok) {
    throw new Error(`Failed to fetch players: HTTP ${playersRes.status} ${playersRes.statusText}`);
  }
  const players = await playersRes.json();
  if (!Array.isArray(players) || players.length === 0) {
    throw new Error(`Expected registered players, got: ${JSON.stringify(players)}`);
  }
  console.log(`  ✓ Loaded ${players.length} athlete(s) from database.`);

  const footballPlayers = players.filter((p: any) => (p.sport || "").toLowerCase() === "football");
  const p1 = footballPlayers[0] || players[0];
  const p2 = footballPlayers[1] || players[1] || p1;
  const p3 = footballPlayers[2] || players[2] || p1;
  const p1Id = p1._id?.toString() || p1.id;
  const p2Id = p2._id?.toString() || p2.id;
  const p3Id = p3._id?.toString() || p3.id;

  // Step 2: Phase 1 CHECK 1 — Session Lifecycle & Permanent Lock
  console.log("\n▶ [STEP 2 / CHECK 1] Testing Session Lifecycle & Permanent Lock...");
  const uniqueSuffix = Date.now().toString().slice(-4);
  const testDate = `2099-11-${String((Number(uniqueSuffix) % 28) + 1).padStart(2, "0")}`;
  const sessionRes = await authFetch(`${baseUrl}/api/sessions`, coachJar, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: testDate, sport: "Football" }),
  });
  if (!sessionRes.ok) {
    throw new Error(`Failed to open session: HTTP ${sessionRes.status}`);
  }
  const session = await sessionRes.json();
  const sessionId = session._id?.toString() || session.id;

  await authFetch(`${baseUrl}/api/sessions/${sessionId}`, coachJar, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playerId: p1Id, status: "present" }),
  });
  await authFetch(`${baseUrl}/api/sessions/${sessionId}`, coachJar, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playerId: p2Id, status: "present" }),
  });
  await authFetch(`${baseUrl}/api/sessions/${sessionId}`, coachJar, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playerId: p3Id, status: "absent" }),
  });

  const lockRes = await authFetch(`${baseUrl}/api/sessions/${sessionId}`, coachJar, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "closed" }),
  });
  const lockedSession = await lockRes.json();
  if (lockedSession.status !== "closed") {
    throw new Error(`Expected locked status 'closed', got: ${lockedSession.status}`);
  }

  const reopenRes = await authFetch(`${baseUrl}/api/sessions/${sessionId}`, coachJar, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });
  if (reopenRes.status !== 400) {
    throw new Error(`Expected HTTP 400 reopening closed session, got ${reopenRes.status}`);
  }
  console.log("  ✓ CHECK 1 PASSED: Session closed & permanently locked (reopen -> 400).");

  // Step 3: Phase 1 CHECK 2 — Absent Player Match Refusal
  console.log("\n▶ [STEP 3 / CHECK 2] Testing Absent Player Refusal...");
  const absentMatchRes = await authFetch(`${baseUrl}/api/matches`, coachJar, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      date: testDate,
      sport: "Football",
      opponent: "Ranchi FC",
      scores: [{ playerId: p3Id, score: 1 }],
    }),
  });
  if (absentMatchRes.status !== 400) {
    throw new Error(`Expected HTTP 400 for absent player, got ${absentMatchRes.status}`);
  }
  console.log("  ✓ CHECK 2 PASSED: Absent player refused with HTTP 400.");

  // Step 4: Phase 1 CHECK 3 & 4 — Readiness & Role Isolation
  console.log("\n▶ [STEP 4 / CHECK 3 & 4] Testing Readiness & Role Isolation...");
  const scoutReadyRes = await authFetch(`${baseUrl}/api/ready?filter=readyOnly`, scoutJar);
  if (!scoutReadyRes.ok) {
    throw new Error(`Scout /api/ready failed: HTTP ${scoutReadyRes.status}`);
  }
  const scoutList = await scoutReadyRes.json();
  if (!Array.isArray(scoutList) || !scoutList.every((r: any) => r.isReady === true)) {
    throw new Error("Scout filter returned non-ready athlete!");
  }

  const rohitReadyRes = await authFetch(`${baseUrl}/api/ready`, rohitJar);
  if (!rohitReadyRes.ok) {
    throw new Error(`Rohit /api/ready failed: HTTP ${rohitReadyRes.status}`);
  }
  const rohitList = await rohitReadyRes.json();
  if (!Array.isArray(rohitList) || rohitList.length !== 1) {
    throw new Error(`Expected 1 self-isolated row for rohit, got ${JSON.stringify(rohitList)}`);
  }
  console.log("  ✓ CHECK 3 & 4 PASSED: Scout readyOnly and Player self-isolation verified.");

  // Step 5: Phase 2 — Trial Squad Live Checks
  console.log("\n▶ [STEP 5 / PHASE 2] Testing Trial Squad APIs & Role Projections...");
  const squadDate = `2099-12-${String((Number(uniqueSuffix) % 28) + 1).padStart(2, "0")}`;
  const createSquadRes = await authFetch(`${baseUrl}/api/squads`, coachJar, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: squadDate, sport: "Football" }),
  });
  if (!createSquadRes.ok) {
    const err = await createSquadRes.text();
    throw new Error(`Coach POST /api/squads failed: HTTP ${createSquadRes.status} ${err}`);
  }
  const createdSquad = await createSquadRes.json();
  const squadId = createdSquad._id?.toString();
  console.log(
    `  ✓ Created Football Trial Squad ${squadId} (${createdSquad.players?.length ?? 0}/5, isShort=${createdSquad.isShort})`
  );

  const candRes = await authFetch(
    `${baseUrl}/api/squads/candidates?sport=Football&date=${squadDate}&squadId=${squadId}`,
    coachJar
  );
  if (!candRes.ok) {
    throw new Error(`GET /api/squads/candidates failed: HTTP ${candRes.status}`);
  }
  console.log("  ✓ Candidates endpoint returned 200 OK.");

  const lockSquadRes = await authFetch(`${baseUrl}/api/squads/${squadId}`, coachJar, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "locked" }),
  });
  if (!lockSquadRes.ok) {
    throw new Error(`Lock squad failed: HTTP ${lockSquadRes.status}`);
  }
  const lockedSquad = await lockSquadRes.json();
  if (lockedSquad.status !== "locked") {
    throw new Error(`Expected squad status 'locked', got ${lockedSquad.status}`);
  }
  console.log("  ✓ Squad locked permanently.");

  const scoutSquadsRes = await authFetch(`${baseUrl}/api/squads?readyOnly=true`, scoutJar);
  if (!scoutSquadsRes.ok) {
    throw new Error(`Scout GET /api/squads failed: HTTP ${scoutSquadsRes.status}`);
  }
  console.log("  ✓ Scout GET /api/squads?readyOnly=true returned 200 OK.");

  const rohitSquadsRes = await authFetch(`${baseUrl}/api/squads`, rohitJar);
  if (!rohitSquadsRes.ok) {
    throw new Error(`Rohit GET /api/squads failed: HTTP ${rohitSquadsRes.status}`);
  }
  const rohitSquads = await rohitSquadsRes.json();
  if (
    !Array.isArray(rohitSquads) ||
    rohitSquads.some((s: any) => Array.isArray(s.players))
  ) {
    throw new Error("Player GET /api/squads leaked players array!");
  }
  console.log("  ✓ Player GET /api/squads strictly self-isolated (zero other players' data).");

  console.log("\n=================================================");
  console.log("   ALL LIVE CHECKS VERIFIED SUCCESSFULLY!        ");
  console.log("=================================================");
}

runLiveVerification().catch((err) => {
  console.error("\n❌ LIVE VERIFICATION FAILED:", err.message);
  process.exit(1);
});
