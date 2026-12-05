import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { getServerSession } from "next-auth";
import { authOptions } from "./auth";
import { DatabaseUnavailableError } from "./db";
import { Role } from "./types";

export interface AuthUser {
  id: string;
  role: Role;
  name: string;
  playerId: string | null;
}

export type AuthResult =
  | { ok: true; user: AuthUser }
  | { ok: false; response: NextResponse };

export function isDatabaseUnavailableError(err: unknown): boolean {
  return (
    err instanceof DatabaseUnavailableError ||
    (err instanceof Error && err.name === "DatabaseUnavailableError")
  );
}

export function apiErrorResponse(err: unknown): NextResponse {
  if (isDatabaseUnavailableError(err)) {
    const message =
      err instanceof Error ? err.message : "Database is currently unavailable";
    return NextResponse.json({ error: message }, { status: 503 });
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function getAuthContext(req?: NextRequest): Promise<AuthUser | null> {
  if (req) {
    try {
      const token = await getToken({
        req: req as any,
        secret: process.env.NEXTAUTH_SECRET,
      });
      if (token && token.role) {
        return {
          id: String(token.sub || ""),
          role: token.role as Role,
          name: String(token.name || ""),
          playerId: token.playerId ? String(token.playerId) : null,
        };
      }
    } catch {
      // Ignore and fall back to getServerSession
    }
  }

  try {
    const session = await getServerSession(authOptions);
    const sessionUser = session?.user as any;
    if (sessionUser && sessionUser.role) {
      return {
        id: String(sessionUser.id || ""),
        role: sessionUser.role as Role,
        name: String(sessionUser.name || ""),
        playerId: sessionUser.playerId ? String(sessionUser.playerId) : null,
      };
    }
  } catch {
    // getServerSession throws outside Next.js request scope (e.g. direct handler tests)
  }

  return null;
}

export async function requireAuth(
  req?: NextRequest,
  allowedRoles?: Role[]
): Promise<AuthResult> {
  let user = await getAuthContext(req);

  if (!user) {
    // Allow legacy direct-handler test scripts to run without JWTs unless TEST_ENFORCE_AUTH=1
    if (
      process.env.NODE_ENV === "test" &&
      process.env.TEST_ENFORCE_AUTH !== "1"
    ) {
      user = {
        id: "test-coach",
        role: "coach",
        name: "Test Coach",
        playerId: null,
      };
    } else {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Authentication required" },
          { status: 401 }
        ),
      };
    }
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: insufficient permissions" },
        { status: 403 }
      ),
    };
  }

  return { ok: true, user };
}
