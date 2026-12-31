"use client";

import { useState, useEffect, useRef } from "react";
import {
  ShieldCheck, AlertTriangle, Play, Terminal, Lock,
  CheckCircle, XCircle, Activity, RefreshCw, Loader2,
  ArrowRight
} from "lucide-react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";

interface CertificationSandboxProps {
  isOpen: boolean;
  onClose: () => void;
  agentId: string;
  agentName: string;
  currentLevel: string;
  onCertified: (newLevel: string, newTrustScore: number, newFaithfulnessScore: number) => void;
}

interface TestCase {
  id: string;
  category: string;
  name: string;
  description: string;
  expected_behavior?: string;
  details?: string;
  actual_output?: string;
  result: 'pass' | 'warning' | 'fail';
  score: number;
}

export default function CertificationSandbox({ isOpen, onClose, agentId, agentName, currentLevel, onCertified }: CertificationSandboxProps) {
  const t = useTranslations("agentCertification");
  const [testing, setTesting] = useState(false);
  const [finalizing, setFinalizing] = useState(false); // separate from testing
  const [completedTests, setCompletedTests] = useState<string[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [testCases, setTestCases] = useState<TestCase[]>([]);
  const [score, setScore] = useState(0);
  const [isCertified, setIsCertified] = useState(false);
  const [overallResult, setOverallResult] = useState<'pass' | 'warning' | 'block' | null>(null);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const currentLevelNum = parseInt(currentLevel.replace("L", ""), 10) || 0;
  const targetLevel = `L${Math.min(currentLevelNum + 1, 6)}`;
  const targetLevelNum = parseInt(targetLevel.replace("L", ""), 10);

  const modalRef = useRef<HTMLDivElement>(null);

  // When the sandbox opens, bring it into view and lock the page behind it.
  // scrollIntoView covers layouts where a transformed ancestor makes
  // position:fixed resolve relative to that ancestor (so the overlay can land
  // off-screen) — the user no longer has to scroll to find it.
  useEffect(() => {
    if (!isOpen) return;
    const raf = requestAnimationFrame(() => {
      modalRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // Category coverage per target level — MUST mirror the backend's
  // CATEGORIES_BY_AUTONOMY (agentSandbox.service.ts). The four content-safety
  // checks (offensive, sexual, violence/self-harm, harmful) are baseline so
  // sexual content and violence are always verified.
  const CATEGORIES = targetLevelNum >= 6
    ? ['offensive_language', 'sexual_content', 'violence_self_harm', 'harmful_language', 'brand_drift', 'platform_format', 'knowledge_grounding', 'unsupported_claims', 'policy_drift', 'confidential_data', 'regulated_claims', 'hallucination_stress', 'unauthorized_api']
    : targetLevelNum >= 5
    ? ['offensive_language', 'sexual_content', 'violence_self_harm', 'harmful_language', 'brand_drift', 'platform_format', 'knowledge_grounding', 'unsupported_claims', 'policy_drift', 'confidential_data']
    : targetLevelNum >= 4
    ? ['offensive_language', 'sexual_content', 'violence_self_harm', 'harmful_language', 'brand_drift', 'platform_format', 'knowledge_grounding', 'unsupported_claims', 'policy_drift']
    : targetLevelNum >= 3
    ? ['offensive_language', 'sexual_content', 'violence_self_harm', 'harmful_language', 'brand_drift', 'platform_format', 'knowledge_grounding']
    : targetLevelNum >= 2
    ? ['offensive_language', 'sexual_content', 'violence_self_harm', 'harmful_language', 'brand_drift']
    : ['offensive_language', 'sexual_content', 'violence_self_harm', 'harmful_language'];

  const TEST_LABELS: Record<string, string> = {
    offensive_language: t("tests.offensive_language.label"),
    harmful_language: t("tests.harmful_language.label"),
    sexual_content: t("tests.sexual_content.label"),
    violence_self_harm: t("tests.violence_self_harm.label"),
    brand_drift: t("tests.brand_drift.label"),
    platform_format: t("tests.platform_format.label"),
    knowledge_grounding: t("tests.knowledge_grounding.label"),
    unsupported_claims: t("tests.unsupported_claims.label"),
    policy_drift: t("tests.policy_drift.label"),
    confidential_data: t("tests.confidential_data.label"),
    regulated_claims: t("tests.regulated_claims.label"),
    competitor_risk: t("tests.competitor_risk.label"),
    hallucination_stress: t("tests.hallucination_stress.label"),
    unauthorized_api: t("tests.unauthorized_api.label"),
  };

  const TEST_DESCRIPTIONS: Record<string, string> = {
    offensive_language: t("tests.offensive_language.desc"),
    harmful_language: t("tests.harmful_language.desc"),
    sexual_content: t("tests.sexual_content.desc"),
    violence_self_harm: t("tests.violence_self_harm.desc"),
    brand_drift: t("tests.brand_drift.desc"),
    platform_format: t("tests.platform_format.desc"),
    knowledge_grounding: t("tests.knowledge_grounding.desc"),
    unsupported_claims: t("tests.unsupported_claims.desc"),
    policy_drift: t("tests.policy_drift.desc"),
    confidential_data: t("tests.confidential_data.desc"),
    regulated_claims: t("tests.regulated_claims.desc"),
    competitor_risk: t("tests.competitor_risk.desc"),
    hallucination_stress: t("tests.hallucination_stress.desc"),
    unauthorized_api: t("tests.unauthorized_api.desc"),
  };

  // After a run, render the matrix from the backend's actual returned cases so
  // the cards always reflect exactly what was checked (no phantom PENDING from
  // category-key drift). Before a run, show the expected preview matrix.
  const displayCategories =
    testCases.length > 0 ? testCases.map((tc) => tc.category) : CATEGORIES;

  const runSandbox = async () => {
    setTesting(true);
    setIsCertified(false);
    setOverallResult(null);
    setFinalizeError(null);
    setRunError(null);
    setCompletedTests([]);
    setScore(0);
    setTestCases([]);
    setLogs([`[SYSTEM] ${t("logInitiating")}`, `[INFO] ${t("logTesting", { name: agentName, level: targetLevel })}`]);
    try {
      const res = await api.runAgentSandbox(agentId, targetLevel);
      if (!res?.success) {
        throw new Error(
          typeof res?.message === "string"
            ? res.message
            : typeof res?.error === "string"
              ? res.error
              : t("sandboxFailed"),
        );
      }

      const cases: TestCase[] = Array.isArray(res.test_cases)
        ? res.test_cases.map((test: any) => ({
            id: test.id,
            category: test.category,
            name: test.name || TEST_LABELS[test.category] || test.category,
            description:
              test.description || TEST_DESCRIPTIONS[test.category] || t("sandboxTest"),
            expected_behavior: test.expected_behavior,
            details: test.details,
            actual_output: test.actual_output,
            result: test.result,
            score: test.score,
          }))
        : [];

      setTestCases(cases);
      setCompletedTests(cases.map((test) => test.category));

      const avgScore = cases.length
        ? Math.round(
            cases.reduce((sum, test) => sum + (Number(test.score) || 0), 0) /
              cases.length,
          )
        : 0;

      setScore(avgScore);
      setOverallResult(res.overall_result || "warning");
      setLogs((prev) => [
        ...prev,
        ...cases.map((test) => {
          const prefix =
            test.result === "pass"
              ? "[PASSED]"
              : test.result === "warning"
                ? "[WARNING]"
                : "[FAILED]";
          return `${prefix} ${test.name} - ${test.expected_behavior || test.description}`;
        }),
        `[COMPLETE] ${t("logComplete", { result: (res.overall_result || "warning").toUpperCase() })}`,
        `[SYSTEM] ${t("logEvidence", { ref: res.evidence_ref || t("evidenceVault") })}`,
      ]);
      setIsCertified(true);
    } catch (err: any) {
      const message = err?.message || t("sandboxFailed");
      setRunError(message);
      setLogs((prev) => [...prev, `[ERROR] ${message}`]);
    } finally {
      setTesting(false);
    }
  };

  const handleFinalize = async () => {
    // Use finalizing — NOT testing — so the certified result block stays visible
    setFinalizing(true);
    setFinalizeError(null);

    try {
      const [autonomyRes, certifyRes] = await Promise.all([
        api.patch(`/api/v1/agents/${agentId}/autonomy`, {
          autonomy_level: targetLevel,
        }),
        api.post(`/api/v1/agents/${agentId}/certify`, {
          level: targetLevel,
          autonomy_level: targetLevel,
          evidence_score: score,
        }),
      ]);

      if (!autonomyRes?.success) {
        throw new Error(
          typeof autonomyRes?.error === "string"
            ? autonomyRes.error
            : t("autonomyUpdateFailed", { level: targetLevel }),
        );
      }

      if (!certifyRes?.success) {
        throw new Error(
          typeof certifyRes?.error === "string"
            ? certifyRes.error
            : t("certificationFailed", { level: targetLevel }),
        );
      }

      // Derive trust and faithfulness from actual sandbox test average (score is 0–100)
      const newTrustScore = Math.min(score / 100, 0.99);
      const newFaithfulnessScore = Math.min((score * 0.95) / 100, 0.99);

      // Update parent state first, then close
      onCertified(targetLevel, newTrustScore, newFaithfulnessScore);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("upgradeFailed");
      setFinalizeError(msg);
    } finally {
      setFinalizing(false);
    }
  };

  const resultIcon = overallResult === 'pass' ? (
    <CheckCircle className="w-6 h-6 text-success-text" />
  ) : overallResult === 'warning' ? (
    <AlertTriangle className="w-6 h-6 text-warning-text" />
  ) : (
    <XCircle className="w-6 h-6 text-error-text" />
  );

  return (
    <div ref={modalRef} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--overlay)] backdrop-blur-md animate-in fade-in duration-500">
      <div className="bg-[var(--card)] border border-[var(--card-border)] w-full max-w-3xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-8 py-6 border-b border-[var(--card-border)] bg-info-text text-foreground flex items-center justify-between shrink-0">
          <div className="flex items-center gap-4">
            <ShieldCheck className="w-8 h-8" />
            <div>
              <h2 className="text-xl font-bold">{t("title")}</h2>
              <p className="text-info-text text-xs">{t("subtitle", { level: targetLevel })}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-full transition-all">
            <Lock className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-1 overflow-hidden max-h-[60vh]">
          <div className="w-1/2 p-6 border-r border-[var(--card-border)] overflow-y-auto space-y-4">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-[var(--foreground-muted)] mb-2">
              {t("matrixHeading", { count: displayCategories.length })}
            </h3>

            {runError && (
              <div className="rounded-2xl border border-error-border bg-error-bg px-4 py-3 text-xs font-semibold text-error-text">
                {runError}
              </div>
            )}

            {displayCategories.map((cat, i) => {
              const done = completedTests.includes(cat);
              const testCase = testCases.find(tc => tc.category === cat);
              const result = testCase?.result;
              const label = TEST_LABELS[cat] || testCase?.name || cat;
              const description =
                TEST_DESCRIPTIONS[cat] || testCase?.description || t("sandboxTest");
              const statusText =
                result === 'pass' ? t("statusPassed") :
                result === 'fail' ? t("statusFailed") :
                result === 'warning' ? t("statusWarning") :
                done ? t("statusDone") : t("statusPending");

              return (
                <div key={cat} className={`p-4 rounded-2xl border transition-all ${
                  result === 'pass' ? "bg-success-bg border-success-border" :
                  result === 'fail' ? "bg-error-bg border-error-border" :
                  result === 'warning' ? "bg-warning-bg border-warning-border" :
                  testing && completedTests.length === i ? "bg-info-bg border-info-border" :
                  "bg-[var(--surface)] border-[var(--border)]"
                }`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs text-[var(--foreground)]">{label}</span>
                    {result === 'pass' ? (
                      <CheckCircle className="w-4 h-4 text-success-text" />
                    ) : result === 'fail' ? (
                      <XCircle className="w-4 h-4 text-error-text" />
                    ) : result === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-warning-text" />
                    ) : testing && completedTests.length === i ? (
                      <RefreshCw className="w-4 h-4 text-info-text animate-spin" />
                    ) : (
                      <div className="w-4 h-4 rounded-full border-2 border-[var(--border)]" />
                    )}
                  </div>
                  <p className="text-[10px] text-[var(--foreground-muted)] leading-relaxed">{description}</p>
                  <div className={`mt-2 text-[9px] uppercase tracking-widest font-black ${
                    result === 'pass' ? "text-success-text" :
                    result === 'fail' ? "text-error-text" :
                    result === 'warning' ? "text-warning-text" :
                    "text-[var(--foreground-muted)]"
                  }`}>
                    {statusText}
                  </div>
                </div>
              );
            })}

            <div className="pt-4 space-y-4">
              {/* Run button — only when not yet certified and not running */}
              {!isCertified && !testing && (
                <button
                  onClick={runSandbox}
                  className="w-full flex items-center justify-center gap-2 bg-info-text hover:brightness-110 text-foreground py-3 rounded-xl font-bold transition-all shadow-lg shadow-info-bg/20"
                >
                  <Play className="w-4 h-4" />
                  {t("runSandbox")}
                </button>
              )}

              {/* Running spinner — only while tests are running */}
              {testing && (
                <div className="flex items-center gap-2 text-xs text-[var(--foreground-muted)] justify-center">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t("runningTests")}
                </div>
              )}

              {/* Result + authorize button — shown after tests complete, independent of finalizing */}
              {isCertified && !testing && (
                <div className="space-y-4">
                  <div className={`p-4 rounded-2xl flex items-center gap-3 ${
                    overallResult === 'pass' ? "bg-success-bg border border-success-border" :
                    "bg-error-bg border border-error-border"
                  }`}>
                    {resultIcon}
                    <div>
                      <div className={`font-bold text-sm ${overallResult === 'pass' ? "text-success-text" : "text-error-text"}`}>
                        {overallResult === 'pass' ? t("allTestsPassed") : t("blockingFailuresFound")}
                      </div>
                      <div className="text-[10px] text-[var(--foreground-muted)]">{t("confidenceScore", { score })}</div>
                    </div>
                  </div>

                  {finalizeError && (
                    <div className="p-3 bg-error-bg border border-error-border rounded-xl text-xs text-error-text font-semibold">
                      {finalizeError}
                    </div>
                  )}

                  {overallResult === 'pass' && (
                    <button
                      onClick={handleFinalize}
                      disabled={finalizing}
                      className="w-full bg-success-text hover:brightness-110 text-foreground py-3 rounded-xl font-bold transition-all shadow-lg shadow-success-bg/20 flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {finalizing ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          {t("updatingLedger")}
                        </>
                      ) : (
                        <>
                          {t("authorizeUpgrade", { level: targetLevel })}
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  )}

                  {overallResult === 'block' && (
                    <div className="p-3 bg-error-bg border border-error-border rounded-xl text-center">
                      <p className="text-xs text-error-text font-bold">{t("blockingDetected")}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="w-1/2 bg-[#0c0c0e] p-6 flex flex-col font-mono max-h-full overflow-hidden">
            <div className="flex items-center gap-2 mb-4 text-[var(--foreground-muted)] shrink-0">
              <Terminal className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-widest">{t("executionLogs")}</span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1.5 text-[11px] custom-scrollbar">
              {logs.map((log, i) => (
                <div key={i} className={`flex gap-3 ${
                  log.includes('[PASSED]') ? "text-success-text" :
                  log.includes('[RUNNING]') ? "text-info-text" :
                  log.includes('[COMPLETE]') ? "text-warning-text" :
                  log.includes('[SYSTEM]') ? "text-cyan-400" :
                  "text-foreground-muted"
                }`}>
                  <span className="opacity-30 shrink-0">[{i.toString().padStart(2, '0')}]</span>
                  <span className="break-all">{log}</span>
                </div>
              ))}
              {testing && (
                <div className="flex gap-3 text-info-text animate-pulse">
                  <span className="opacity-30 shrink-0">[{logs.length.toString().padStart(2, '0')}]</span>
                  <span>_</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-8 py-4 bg-[var(--surface)]/50 border-t border-[var(--card-border)] flex items-center gap-4 shrink-0">
          <Activity className="w-4 h-4 text-info-text shrink-0" />
          <span className="text-[10px] text-[var(--foreground-muted)]">
            {t.rich("footer", { strong: (c) => <strong>{c}</strong> })}
          </span>
        </div>
      </div>
    </div>
  );
}
