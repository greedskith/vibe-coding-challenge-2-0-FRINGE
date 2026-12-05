"use client";

import React, { useState, useEffect } from "react";
import { signOut } from "next-auth/react";
import { LogOut, Trophy, Check, ShieldAlert, AlertCircle, Lock, ShieldCheck } from "lucide-react";
import { CossBadge16 } from "@/components/p-badge-16";
import { AthleteAvatar } from "@/components/athlete-avatar";
import { P5ArtBackground } from "@/components/p5-art-background";
import { Walkthrough, WalkthroughTrigger, SCOUT_STEPS } from "@/components/walkthrough";
import { ReadyResult, TrialSquad } from "@/lib/types";

export default function ScoutPage() {
  const [candidates, setCandidates] = useState<ReadyResult[]>([]);
  const [squads, setSquads] = useState<TrialSquad[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [tourOpen, setTourOpen] = useState(false);

  useEffect(() => {
    try {
      const seen = localStorage.getItem("academy_walkthrough_scout");
      if (!seen) {
        const timer = setTimeout(() => setTourOpen(true), 750);
        return () => clearTimeout(timer);
      }
    } catch {
      // Storage unavailable
    }
  }, []);

  useEffect(() => {
    let ignore = false;

    const fetchScoutData = async () => {
      try {
        // CHECK 4: Filter strictly readyOnly
        const [readyRes, squadsRes] = await Promise.all([
          fetch("/api/ready?filter=readyOnly"),
          fetch("/api/squads?readyOnly=true"),
        ]);

        if (!readyRes.ok || !squadsRes.ok) {
          const failedRes = !readyRes.ok ? readyRes : squadsRes;
          let msg = `Failed to load scout data (HTTP ${failedRes.status})`;
          try {
            const errJson = await failedRes.json();
            if (errJson?.error) msg = errJson.error;
          } catch {}
          if (!ignore) setErrorBanner(msg);
        } else if (!ignore) {
          setErrorBanner(null);
        }

        const [readyData, squadsData] = await Promise.all([
          readyRes.ok ? readyRes.json().catch(() => null) : null,
          squadsRes.ok ? squadsRes.json().catch(() => null) : null,
        ]);

        if (!ignore && Array.isArray(readyData)) {
          setCandidates(readyData);
        }
        if (!ignore && Array.isArray(squadsData)) {
          setSquads(squadsData);
        }
      } catch (err: any) {
        console.error("Failed to fetch scout data:", err);
        if (!ignore) {
          setErrorBanner(err?.message || "Failed to load scout data");
        }
      }
    };

    fetchScoutData();

    return () => {
      ignore = true;
    };
  }, []);

  return (
    <div className="relative flex min-h-dvh w-full flex-col text-zinc-50 overflow-x-hidden">
      {/* Generative ambient p5 art background */}
      <P5ArtBackground mode="ambient" shapeCount={360} opacityMultiplier={0.7} />

      {/* Deep vignette scrim for contrast and legibility */}
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none select-none z-[1] bg-radial from-zinc-950/70 via-zinc-950/85 to-zinc-950/95"
      />

      {/* Top Header Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/92 px-4 sm:px-8 py-3.5 shadow-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-200">
              <Trophy className="size-4 text-zinc-300" />
            </div>
            <div>
              <span className="text-sm font-semibold tracking-tight text-zinc-100">
                Academy Desk
              </span>
              <span className="text-[11px] font-mono text-zinc-400 block">
                Scout Portal · One Academy Trials
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <WalkthroughTrigger onClick={() => setTourOpen(true)} />
            <span className="rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-0.5 text-xs font-mono text-zinc-300">
              Scout
            </span>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition-colors cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto max-w-6xl space-y-6">
          {errorBanner && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-md border-2 border-zinc-600 bg-zinc-950 px-4 py-3 text-xs font-mono text-zinc-100"
            >
              <AlertCircle className="size-4 shrink-0 text-zinc-300" />
              <span>{errorBanner}</span>
            </div>
          )}

          {/* Trial Squads Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base sm:text-lg font-black tracking-tight text-zinc-100 uppercase font-mono flex items-center gap-2">
                <ShieldCheck className="size-4 text-zinc-200" />
                <span>Trial Squads</span>
              </h2>
              <span className="rounded-sm border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-xs font-mono text-zinc-300">
                {squads.length} {squads.length === 1 ? "Squad" : "Squads"}
              </span>
            </div>

            {squads.length === 0 ? (
              <div className="rounded-md border-2 border-dashed border-zinc-800 bg-zinc-950/90 p-6 text-center text-xs font-mono text-zinc-400">
                No Trial Squads published yet
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {squads.map((sq) => (
                  <div
                    key={sq._id?.toString() || `${sq.sport}-${sq.date}`}
                    className="rounded-md border-2 border-zinc-700 bg-zinc-950 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2.5">
                      <div>
                        <h3 className="text-sm font-bold font-mono uppercase text-zinc-100">
                          {sq.sport} · {sq.date}
                        </h3>
                        <p className="text-[11px] font-mono text-zinc-400">
                          {sq.name || `${sq.sport} Trial Squad`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {sq.isShort && (
                          <span className="rounded-sm border border-zinc-500 bg-zinc-900 px-2 py-0.5 text-[10px] font-mono font-bold text-zinc-100 uppercase">
                            Short ({sq.players.length}/5)
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-mono uppercase text-zinc-200">
                          {sq.status === "locked" && <Lock className="size-2.5" />}
                          {sq.status === "locked" ? "Locked" : "Open"}
                        </span>
                      </div>
                    </div>

                    {sq.players.length === 0 ? (
                      <p className="text-xs font-mono text-zinc-500">
                        No Ready members in this squad
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {sq.players.map((sp, idx) => (
                          <div
                            key={sp.playerId?.toString() || idx}
                            className="flex items-center justify-between rounded-sm border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-mono"
                          >
                            <span className="text-zinc-100 font-semibold truncate">
                              #{idx + 1} {sp.name}
                            </span>
                            <span className="text-zinc-300 shrink-0 ml-2">
                              {sp.averageScore !== null && sp.averageScore !== undefined
                                ? `Avg Score: ${sp.averageScore}`
                                : "No score"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Header & Overview */}
          <div data-tour="scout-header" className="flex items-center justify-between">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-zinc-100 uppercase font-mono">
              Trial Roster
            </h1>

            <span className="rounded-sm border-2 border-zinc-700 bg-zinc-900 px-3 py-1 text-xs font-mono font-bold text-zinc-200">
              {candidates.length} Qualified
            </span>
          </div>

          {/* Candidates Grid */}
          {candidates.length === 0 ? (
            <div className="rounded-md border-2 border-dashed border-zinc-700 bg-zinc-950/90 p-12 text-center text-zinc-400 space-y-2">
              <ShieldAlert className="size-8 mx-auto text-zinc-400" />
              <p className="text-sm font-mono font-medium text-zinc-300">No candidates qualified for trials yet</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {candidates.map((item, idx) => {
                const pId = item.player._id?.toString() || "";
                const initials = item.player.name
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase();

                return (
                  <div
                    key={pId}
                    data-tour={idx === 0 ? "scout-candidate" : undefined}
                    className="rounded-md border-2 border-zinc-100 bg-zinc-950 p-4 sm:p-5 space-y-4 shadow-[4px_4px_0px_0px_#ffffff]"
                  >
                    {/* Header */}
                    <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2.5 sm:gap-4">
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                        <AthleteAvatar
                          name={item.player.name}
                          imageUrl={item.player.imageUrl}
                          className="size-9 sm:size-10 rounded-sm border-2 border-zinc-700 bg-zinc-800"
                          alt={`${item.player.name} (${initials})`}
                        />
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm sm:text-base font-bold text-zinc-100 truncate font-mono uppercase">
                            {item.player.name}
                          </h3>
                          <p className="text-xs text-zinc-400 font-mono mt-0.5 truncate">
                            {item.player.sport} · Age {item.player.age}
                          </p>
                        </div>
                      </div>

                      <CossBadge16 isReady={true} className="shrink-0 self-center sm:self-auto text-[11px] sm:text-xs" />
                    </div>

                    {/* 75% Tick Threshold Progress Bar */}
                    <div data-tour={idx === 0 ? "scout-metrics" : undefined} className="space-y-1.5 pt-1">
                      <div className="flex justify-between text-xs font-mono">
                        <span className="text-zinc-400">
                          Attendance: <strong className="text-zinc-100 font-bold">{item.attendancePct}%</strong>
                        </span>
                        <span className="text-zinc-200 font-bold">
                          75% Target
                        </span>
                      </div>

                      <div className="relative h-2.5 w-full rounded-none bg-zinc-900 border border-zinc-700 overflow-hidden">
                        <div
                          className="h-full bg-zinc-100 transition-all duration-300"
                          style={{
                            width: `${Math.min(100, item.attendancePct)}%`,
                          }}
                        />
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-zinc-950 z-10"
                          style={{ left: "75%" }}
                          title="75% Target"
                        />
                      </div>
                    </div>

                    {/* Criteria Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t-2 border-zinc-800 text-xs font-mono">
                      <span className="inline-flex items-center gap-1.5 text-zinc-200 font-semibold">
                        <Trophy className="size-3.5 text-zinc-300" />
                        {item.matchCount} {item.matchCount === 1 ? "Match" : "Matches"}
                      </span>

                      <span className="text-zinc-300">
                        {item.averageScore !== null && item.averageScore !== undefined
                          ? `Avg Score: ${item.averageScore}`
                          : "No score"}
                      </span>

                      <span className="text-zinc-100 font-bold flex items-center gap-1">
                        <Check className="size-3.5 text-zinc-100 stroke-[3]" />
                        Qualified
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Guided Walkthrough Modal */}
      <Walkthrough
        role="scout"
        steps={SCOUT_STEPS}
        isOpen={tourOpen}
        onClose={() => setTourOpen(false)}
      />
    </div>
  );
}
