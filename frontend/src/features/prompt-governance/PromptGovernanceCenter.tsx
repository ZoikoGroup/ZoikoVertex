"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  FileCode2, GitCompare, ReceiptText, ShieldCheck, History,
  Lock, Loader2, CheckCircle2, XCircle, KeyRound, Copy, Check, ArrowLeft,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useRoleContext } from "@/lib/context/RoleContext";
import { promptGovApi, PromptRow, PromptVersion, PreflightResult } from "./api";

type View = "code" | "diff" | "receipt" | "commission" | "audit";

const VIEWS: { id: View; label: string; icon: React.ReactNode }[] = [
  { id: "code", label: "Prompt-as-Code", icon: <FileCode2 className="h-4 w-4" /> },
  { id: "diff", label: "Diff Viewer", icon: <GitCompare className="h-4 w-4" /> },
  { id: "receipt", label: "Governance Receipt", icon: <ReceiptText className="h-4 w-4" /> },
  { id: "commission", label: "Commissioning", icon: <ShieldCheck className="h-4 w-4" /> },
  { id: "audit", label: "Audit Reconstruction", icon: <History className="h-4 w-4" /> },
];

const card = "rounded-2xl border border-[var(--border)] bg-[var(--card)]";
const muted = "text-[var(--foreground-muted)]";

function Spinner({ label }: { label?: string }) {
  const t = useTranslations("govPrompt");
  return <div className={`flex items-center gap-2 p-6 text-sm ${muted}`}><Loader2 className="h-4 w-4 animate-spin" /> {label || t("loading")}</div>;
}
function ErrorNote({ msg }: { msg: string }) {
  return <div className="rounded-xl border border-error-border bg-error-bg p-3 text-sm text-error-text">{msg}</div>;
}
function Empty({ msg }: { msg: string }) {
  return <div className={`p-6 text-sm ${muted}`}>{msg}</div>;
}
function PassFail({ ok }: { ok: boolean }) {
  return ok
    ? <CheckCircle2 className="h-4 w-4 text-success-text shrink-0" />
    : <XCircle className="h-4 w-4 text-error-text shrink-0" />;
}
function Field({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-[var(--surface)] p-3">
      <p className={`text-[10px] uppercase tracking-wide ${muted}`}>{k}</p>
      <p className="mt-0.5 break-all text-xs font-medium text-[var(--foreground)]">{v ?? "—"}</p>
    </div>
  );
}
function CopyButton({ text }: { text?: string | null }) {
  const t = useTranslations("govPrompt");
  const [copied, setCopied] = useState(false);
  if (!text) return null;
  return (
    <button
      type="button"
      onClick={() => { navigator.clipboard?.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1200); }}
      className={`inline-flex items-center rounded p-0.5 ${muted} hover:text-[var(--foreground)]`}
      title={t("copy")}
    >
      {copied ? <Check className="h-3 w-3 text-success-text" /> : <Copy className="h-3 w-3" />}
    </button>
  );
}
function ReadyBadge({ ready }: { ready: boolean }) {
  const t = useTranslations("govPrompt");
  return (
    <span className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${ready ? "border-success-border bg-success-bg text-success-text" : "border-error-border bg-error-bg text-error-text"}`}>
      {ready ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />} {ready ? t("ready") : t("blocked")}
    </span>
  );
}
function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-8 animate-pulse rounded-lg bg-[var(--surface)]" />
      ))}
    </div>
  );
}
function PermissionDenied() {
  const t = useTranslations("govPrompt");
  return (
    <div className="rounded-xl border border-warning-border bg-warning-bg p-4 text-sm text-warning-text">
      {t("permissionDenied")}
    </div>
  );
}
function isPermissionError(msg: string): boolean {
  const s = msg.toLowerCase();
  return s.includes("403") || s.includes("forbidden") || s.includes("permission") || s.includes("not allowed") || s.includes("unauthor");
}

// ─── Prompt-as-Code ──────────────────────────────────────────────────────────
function PromptAsCode({ prompt, version }: { prompt: PromptRow | null; version: PromptVersion | null }) {
  const t = useTranslations("govPrompt");
  if (!prompt) return <Empty msg={t("code.selectPrompt")} />;
  const locked = Boolean(version?.immutable) || ["locked", "retired", "archived", "superseded"].includes(String(prompt.status));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Field k={t("code.prompt")} v={prompt.name} />
        <Field k="use_case_key" v={prompt.use_case_key || "—"} />
        <Field k={t("code.lifecycleStatus")} v={prompt.status} />
        <Field k={t("code.riskTier")} v={prompt.risk_tier} />
        <Field k={t("code.currentVersion")} v={version?.version_number ?? "—"} />
        <Field k={t("code.bodyHash")} v={version?.body_hash ? <span className="inline-flex items-center gap-1">{`${version.body_hash.slice(0, 16)}…`}<CopyButton text={version.body_hash} /></span> : "—"} />
      </div>
      <div className="flex items-center gap-2">
        {locked
          ? <span className="inline-flex items-center gap-1.5 rounded-lg border border-warning-border bg-warning-bg px-2 py-1 text-xs text-warning-text"><Lock className="h-3.5 w-3.5" /> {t("code.readOnly")}</span>
          : <span className={`text-xs ${muted}`}>{t("code.editableNote")}</span>}
      </div>
      <div>
        <p className={`mb-1 text-xs ${muted}`}>{t("code.promptBody")}</p>
        <pre className="max-h-80 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-xs text-[var(--foreground)] whitespace-pre-wrap">{version?.body || t("code.noBody")}</pre>
      </div>
      <div>
        <p className={`mb-1 text-xs ${muted}`}>{t("code.governedVariables")}</p>
        <pre className="max-h-48 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-xs text-[var(--foreground)]">{JSON.stringify(version?.variables_json ?? {}, null, 2)}</pre>
      </div>
    </div>
  );
}

// ─── Diff Viewer ─────────────────────────────────────────────────────────────
function lineDiff(a: string, b: string) {
  const aL = a.split("\n"); const bL = b.split("\n");
  const bSet = new Set(bL); const aSet = new Set(aL);
  const rows: { type: "same" | "add" | "del"; text: string }[] = [];
  aL.forEach((l) => { if (!bSet.has(l)) rows.push({ type: "del", text: l }); });
  bL.forEach((l) => { if (!aSet.has(l)) rows.push({ type: "add", text: l }); });
  if (rows.length === 0) rows.push({ type: "same", text: "(identical body)" });
  return rows;
}
function shortHash(v: unknown): string { const s = v == null ? "" : String(v); return s ? `${s.slice(0, 16)}…` : ""; }
function SealedCompareTable({ a, b }: { a: Record<string, any> | null; b: Record<string, any> | null }) {
  const t = useTranslations("govPrompt");
  if (!a && !b) return <p className={`text-[11px] ${muted}`}>{t("sealed.unavailable")}</p>;
  const rows: { label: string; key: string; hash?: boolean }[] = [
    { label: t("sealed.versionStatus"), key: "version_status" },
    { label: t("sealed.bodyHash"), key: "body_hash", hash: true },
    { label: t("sealed.governanceReceiptHash"), key: "governance_receipt_hash", hash: true },
    { label: t("sealed.constraintShadowHash"), key: "constraint_shadow_hash", hash: true },
    { label: t("sealed.evaluationHash"), key: "evaluation_hash", hash: true },
    { label: t("sealed.evaluationScore"), key: "evaluation_score" },
    { label: t("sealed.pdiScore"), key: "pdi_score" },
    { label: t("sealed.deploymentStatus"), key: "deployment_status" },
    { label: t("sealed.deploymentEnvironment"), key: "deployment_environment" },
    { label: t("sealed.commissionedAt"), key: "commissioned_at" },
    { label: t("sealed.lockedAt"), key: "locked_at" },
  ];
  const cell = (obj: Record<string, any> | null, key: string, hash?: boolean) => {
    const raw = obj ? obj[key] : undefined;
    if (raw == null || raw === "") return <span className="inline-flex items-center gap-1 rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-muted)]"><XCircle className="h-3 w-3" /> {t("sealed.missing")}</span>;
    if (hash) return <span className="inline-flex items-center gap-1 font-mono text-[11px]">{shortHash(raw)}<CopyButton text={String(raw)} /></span>;
    return <span className="text-[11px]">{String(raw)}</span>;
  };
  return (
    <div className={`${card} overflow-hidden`}>
      <p className="border-b border-[var(--border)] px-3 py-2 text-xs font-semibold">{t("sealed.title")}</p>
      <div className="divide-y divide-[var(--border)]">
        {rows.map((r) => {
          const av = a?.[r.key]; const bv = b?.[r.key];
          const changed = JSON.stringify(av ?? null) !== JSON.stringify(bv ?? null);
          return (
            <div key={r.key} className="grid grid-cols-[1.4fr_1fr_1fr_auto] items-center gap-2 px-3 py-1.5 text-xs">
              <span className={muted}>{r.label}</span>
              <span className="break-all text-[var(--foreground)]">{cell(a, r.key, r.hash)}</span>
              <span className="break-all text-[var(--foreground)]">{cell(b, r.key, r.hash)}</span>
              <span className={`text-[10px] font-semibold ${changed ? "text-warning-text" : muted}`}>{changed ? t("sealed.changed") : t("sealed.same")}</span>
            </div>
          );
        })}
        <div className="grid grid-cols-[1.4fr_1fr_1fr_auto] items-center gap-2 px-3 py-1.5 text-xs">
          <span className={muted}>{t("sealed.evidenceLinksAuditEvents")}</span>
          <span className="text-[11px] text-[var(--foreground)]">{a?.evidence_links?.length ?? 0} / {a?.audit_events?.count ?? 0}</span>
          <span className="text-[11px] text-[var(--foreground)]">{b?.evidence_links?.length ?? 0} / {b?.audit_events?.count ?? 0}</span>
          <span className={`text-[10px] ${muted}`}>—</span>
        </div>
      </div>
    </div>
  );
}
function DiffViewer({ promptId, versions }: { promptId: string; versions: PromptVersion[] }) {
  const t = useTranslations("govPrompt");
  const [aId, setAId] = useState<string>("");
  const [bId, setBId] = useState<string>("");
  const [a, setA] = useState<PromptVersion | null>(null);
  const [b, setB] = useState<PromptVersion | null>(null);
  const [sa, setSa] = useState<Record<string, any> | null>(null);
  const [sb, setSb] = useState<Record<string, any> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (versions.length >= 2 && !aId && !bId) { setBId(versions[0].id); setAId(versions[1].id); }
  }, [versions, aId, bId]);
  useEffect(() => {
    if (!aId || !bId) return;
    setBusy(true); setErr(null);
    Promise.all([
      promptGovApi.getVersion(promptId, aId),
      promptGovApi.getVersion(promptId, bId),
      promptGovApi.sealedHistory(aId).catch(() => null),
      promptGovApi.sealedHistory(bId).catch(() => null),
    ])
      .then(([va, vb, ha, hb]) => { setA(va); setB(vb); setSa(ha); setSb(hb); })
      .catch((e) => setErr(e instanceof Error ? e.message : t("diff.loadFailed")))
      .finally(() => setBusy(false));
  }, [promptId, aId, bId]);

  if (versions.length < 2) return <Empty msg={t("diff.needTwoVersions")} />;
  const sel = "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={muted}>{t("diff.base")}</span>
        <select className={sel} value={aId} onChange={(e) => setAId(e.target.value)}>
          {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_number} · {v.id.slice(0, 8)}</option>)}
        </select>
        <span className={muted}>{t("diff.compare")}</span>
        <select className={sel} value={bId} onChange={(e) => setBId(e.target.value)}>
          {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_number} · {v.id.slice(0, 8)}</option>)}
        </select>
      </div>
      {err && <ErrorNote msg={err} />}
      {busy ? <Spinner /> : a && b && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field k={t("diff.aBodyHash")} v={a.body_hash ? `${a.body_hash.slice(0, 16)}…` : "—"} />
            <Field k={t("diff.bBodyHash")} v={b.body_hash ? `${b.body_hash.slice(0, 16)}…` : "—"} />
          </div>
          <div>
            <p className={`mb-1 text-xs ${muted}`}>{t("diff.bodyDiff")}</p>
            <pre className="max-h-72 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-xs">
              {lineDiff(a.body || "", b.body || "").map((r, i) => (
                <div key={i} className={r.type === "add" ? "text-success-text" : r.type === "del" ? "text-error-text" : muted}>
                  {r.type === "add" ? "+ " : r.type === "del" ? "- " : "  "}{r.type === "same" ? t("diff.identicalBody") : r.text}
                </div>
              ))}
            </pre>
          </div>
          <div>
            <p className={`mb-1 text-xs ${muted}`}>{t("diff.variableDiff")}</p>
            <div className="grid grid-cols-2 gap-3">
              <pre className="max-h-40 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-[11px]">{JSON.stringify(a.variables_json ?? {}, null, 2)}</pre>
              <pre className="max-h-40 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-[11px]">{JSON.stringify(b.variables_json ?? {}, null, 2)}</pre>
            </div>
          </div>
          <SealedCompareTable a={sa} b={sb} />
        </>
      )}
    </div>
  );
}

// ─── Governance Receipt Viewer ───────────────────────────────────────────────
function ReceiptViewer({ prompt, versionId, role }: { prompt: PromptRow; versionId: string | null; role: string | null }) {
  const t = useTranslations("govPrompt");
  const [snap, setSnap] = useState<Record<string, any> | null>(null);
  const [evidence, setEvidence] = useState<any[]>([]);
  const [threeKey, setThreeKey] = useState<Record<string, any> | null>(null);
  const [sod, setSod] = useState<Record<string, any> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setBusy(true); setErr(null);
    const tasks: Promise<any>[] = [
      promptGovApi.governanceSnapshot(prompt.id).catch(() => null),
      promptGovApi.evidence(prompt.id).catch(() => []),
    ];
    if (versionId) {
      tasks.push(promptGovApi.threeKeyStatus(versionId).catch(() => null));
      tasks.push(promptGovApi.sodCheck(versionId, role || "GOVERNANCE_ADMIN").catch(() => null));
    }
    Promise.all(tasks)
      .then((res) => { setSnap(res[0]); setEvidence(Array.isArray(res[1]) ? res[1] : []); setThreeKey(res[2] ?? null); setSod(res[3] ?? null); })
      .catch((e) => setErr(e instanceof Error ? e.message : t("receipt.loadFailed")))
      .finally(() => setBusy(false));
  }, [prompt.id, versionId, role]);

  if (busy) return <Spinner label={t("receipt.loading")} />;
  if (err) return <ErrorNote msg={err} />;

  const receiptLink = evidence.find((e) => String(e.event_type || "").includes("governance_receipt"));
  const exportLink = evidence.find((e) => String(e.event_type || "").includes("evidence.export") || String(e.event_type || "").includes("exported"));
  const runtime = snap?.runtime || {};
  const gov = snap?.governance || snap?.governanceResults || {};

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Field k={t("receipt.promptId")} v={prompt.id.slice(0, 12) + "…"} />
        <Field k={t("receipt.versionId")} v={versionId ? versionId.slice(0, 12) + "…" : "—"} />
        <Field k={t("receipt.receiptHash")} v={receiptLink?.evidence_hash ? <span className="inline-flex items-center gap-1">{`${String(receiptLink.evidence_hash).slice(0, 16)}…`}<CopyButton text={String(receiptLink.evidence_hash)} /></span> : t("receipt.notGenerated")} />
        <Field k={t("receipt.constraintShadowHash")} v={(() => { const h = receiptLink?.metadata?.constraint_shadow_hash || snap?.constraint_shadow_hash; return h ? <span className="inline-flex items-center gap-1">{`${String(h).slice(0, 16)}…`}<CopyButton text={String(h)} /></span> : "—"; })()} />
        <Field k={t("receipt.pdiEvaluation")} v={snap?.pdi_score ?? gov?.pdiScore ?? snap?.defensibility ?? "—"} />
        <Field k={t("receipt.evidenceLink")} v={receiptLink ? t("receipt.captured") : "—"} />
      </div>

      <div className={`${card} p-3`}>
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold"><KeyRound className="h-3.5 w-3.5" /> {t("receipt.threeKeySod")}</p>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="flex items-center gap-2"><PassFail ok={Boolean(threeKey?.completed)} /> {t("receipt.threeKey")} {threeKey ? `(${threeKey.approvedCount ?? 0}/${threeKey.keysRequired ?? 3})` : t("receipt.na")}</div>
          <div className="flex items-center gap-2"><PassFail ok={sod ? Boolean(sod.allowed) : true} /> {t("receipt.sod")} {sod ? (sod.allowed ? t("receipt.passed") : t("receipt.violation")) : t("receipt.na")}</div>
        </div>
        {Array.isArray(threeKey?.keys) && (
          <div className="mt-2 space-y-1">
            {threeKey!.keys.map((k: any, i: number) => (
              <div key={i} className={`flex items-center gap-2 text-[11px] ${muted}`}>
                <PassFail ok={String(k.status).toLowerCase() === "approved"} /> {k.role}{k.userId ? ` · ${String(k.userId).slice(0, 8)}` : ""}{k.timestamp ? ` · ${new Date(k.timestamp).toLocaleString()}` : ""}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={`${card} p-3`}>
        <p className="mb-2 text-xs font-semibold">{t("receipt.evidenceChain", { count: String(evidence.length) })}</p>
        {evidence.length === 0 ? <Empty msg={t("receipt.noEvidence")} /> : (
          <div className="max-h-56 space-y-1 overflow-auto">
            {evidence.slice(0, 50).map((e, i) => (
              <div key={i} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface)] px-2 py-1 text-[11px]">
                <span className="truncate text-[var(--foreground)]">{e.event_type}</span>
                <span className={muted}>{e.created_at ? new Date(e.created_at).toLocaleString() : ""}</span>
              </div>
            ))}
          </div>
        )}
        <p className={`mt-2 text-[11px] ${muted}`}>{t("receipt.exportState", { state: exportLink ? t("receipt.exported") : t("receipt.notExported"), count: String(runtime.runtime_trace_count ?? "—") })}</p>
      </div>
    </div>
  );
}

// ─── Commissioning ───────────────────────────────────────────────────────────
function CommissioningPanel({ promptId }: { promptId: string }) {
  const t = useTranslations("govPrompt");
  const [pf, setPf] = useState<PreflightResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const runPreflight = useCallback(async () => {
    setBusy(true); setErr(null); setNotice(null);
    try { setPf(await promptGovApi.commissionPreflight(promptId)); }
    catch (e) { setErr(e instanceof Error ? e.message : t("commission.preflightFailed")); }
    finally { setBusy(false); }
  }, [promptId]);

  useEffect(() => { setPf(null); runPreflight(); }, [promptId, runPreflight]);

  const commission = async () => {
    setCommitting(true); setErr(null); setNotice(null);
    try {
      const r = await promptGovApi.commission(promptId, "Commissioned via Governance Center");
      setNotice(t("commission.notice", { status: r?.status || "ok", receipt: r?.receiptId ? t("commission.receiptSuffix", { id: String(r.receiptId) }) : "" }));
      await runPreflight();
    } catch (e) { setErr(e instanceof Error ? e.message : t("commission.blocked")); }
    finally { setCommitting(false); }
  };

  return (
    <div className="space-y-4">
      {err && <ErrorNote msg={err} />}
      {notice && <div className="rounded-xl border border-success-border bg-success-bg p-3 text-sm text-success-text">{notice}</div>}
      {busy ? <Skeleton rows={9} /> : pf ? (
        <>
          <div className={`flex items-center gap-2 ${card} p-3`}>
            <ReadyBadge ready={pf.canCommission} />
            <span className="text-sm font-semibold">{pf.canCommission ? t("commission.allPassed") : t("commission.failing")}</span>
          </div>
          <div className="space-y-1">
            {pf.checks.map((c, i) => (
              <div key={i} className="flex items-start gap-2 rounded-xl bg-[var(--surface)] p-2 text-xs">
                <PassFail ok={c.passed} />
                <div><p className="font-medium text-[var(--foreground)]">{c.check}</p><p className={muted}>{c.details}</p></div>
              </div>
            ))}
          </div>
          <button
            onClick={commission}
            disabled={!pf.canCommission || committing}
            className="inline-flex items-center gap-2 rounded-xl bg-success-text px-4 py-2 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40"
          >
            {committing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} {t("commission.button")}
          </button>
          <p className={`text-[11px] ${muted}`}>{t("commission.gatedNote")}</p>
        </>
      ) : <Empty msg={t("commission.noPreflight")} />}
    </div>
  );
}

// ─── Audit Reconstruction ────────────────────────────────────────────────────
const LIFECYCLE_ORDER = ["created", "draft", "review", "approval", "approved", "deploy", "commission", "active", "rollback", "retire", "archive"];
function eventTone(t: string): string {
  const s = t.toLowerCase();
  if (s.includes("blocked") || s.includes("denied") || s.includes("violation") || s.includes("reject")) return "text-error-text";
  if (s.includes("receipt") || s.includes("commission")) return "text-success-text";
  if (s.includes("governed_execution")) return "text-info-text";
  if (s.includes("export")) return "text-warning-text";
  return "text-[var(--foreground)]";
}
function AuditReconstruction({ promptId }: { promptId: string }) {
  const t = useTranslations("govPrompt");
  const [events, setEvents] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setBusy(true); setErr(null);
    Promise.all([
      promptGovApi.auditTimeline(promptId).catch(() => promptGovApi.audit(promptId).catch(() => [])),
      promptGovApi.runtimeTraces(promptId).catch(() => []),
      promptGovApi.evidence(promptId).catch(() => []),
    ]).then(([audit, traces, evidence]) => {
      const norm = (arr: any[], src: string) => (Array.isArray(arr) ? arr : []).map((e) => ({
        ts: e.created_at || e.timestamp || e.opened_at || "",
        type: e.event_type || e.action || src,
        actor: e.actor_id || e.actor_name || e.requested_by || e.reviewer_role || "—",
        reason: e.reason || e.violation_reason || "",
        src,
      }));
      const all = [...norm(audit, "audit"), ...norm(traces, "runtime"), ...norm(evidence, "evidence")]
        .filter((e) => e.ts)
        .sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime());
      setEvents(all);
    }).catch((e) => setErr(e instanceof Error ? e.message : t("audit.loadFailed")))
      .finally(() => setBusy(false));
  }, [promptId]);

  if (busy) return <Spinner label={t("audit.loading")} />;
  if (err) return <ErrorNote msg={err} />;
  if (events.length === 0) return <Empty msg={t("audit.empty")} />;

  return (
    <div className="space-y-1">
      <p className={`mb-2 text-[11px] ${muted}`}>{t("audit.chronological")}</p>
      {events.map((e, i) => (
        <div key={i} className="flex items-start gap-3 rounded-xl bg-[var(--surface)] p-2 text-xs">
          <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${e.src === "runtime" ? "bg-info-text" : e.src === "evidence" ? "bg-warning-text" : "bg-[var(--border)]"}`} />
          <div className="min-w-0 flex-1">
            <p className={`font-medium ${eventTone(e.type)}`}>{e.type} <span className={`ml-1 text-[10px] uppercase ${muted}`}>{e.src}</span></p>
            <p className={`${muted} truncate`}>{e.actor}{e.reason ? ` · ${e.reason}` : ""}</p>
          </div>
          <span className={`shrink-0 text-[10px] ${muted}`}>{e.ts ? new Date(e.ts).toLocaleString() : ""}</span>
        </div>
      ))}
    </div>
  );
}

// ─── Center ──────────────────────────────────────────────────────────────────
export function PromptGovernanceCenter({
  embedded = false,
  initialPromptId,
  initialVersionId,
}: {
  embedded?: boolean;
  initialPromptId?: string;
  initialVersionId?: string;
} = {}) {
  const t = useTranslations("govPrompt");
  const { role } = useRoleContext();
  const [prompts, setPrompts] = useState<PromptRow[]>([]);
  const [promptId, setPromptId] = useState<string>("");
  const [prompt, setPrompt] = useState<PromptRow | null>(null);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [versionId, setVersionId] = useState<string>("");
  const [version, setVersion] = useState<PromptVersion | null>(null);
  const [view, setView] = useState<View>("code");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pendingVersionRef = useRef<string | null>(null);
  // Capture the initial target (prop or URL query) once so the list-load
  // effect below resolves to it without a re-fetch race.
  const initialTargetRef = useRef<{ promptId?: string; versionId?: string }>({
    promptId: initialPromptId,
    versionId: initialVersionId,
  });

  useEffect(() => {
    let qpPrompt: string | null = null;
    let qpVersion: string | null = null;
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      qpPrompt = sp.get("promptId");
      qpVersion = sp.get("versionId");
    }
    const targetPrompt = initialTargetRef.current.promptId || qpPrompt;
    pendingVersionRef.current = initialTargetRef.current.versionId ?? qpVersion;
    promptGovApi.listPrompts()
      .then((list) => {
        setPrompts(list);
        const initial = targetPrompt && list.some((p) => p.id === targetPrompt) ? targetPrompt : list[0]?.id || "";
        if (initial) setPromptId(initial);
      })
      .catch((e) => setError(e instanceof Error ? e.message : t("center.loadPromptsFailed")))
      .finally(() => setLoading(false));
  }, []);

  // When the embedding parent selects a different prompt (e.g. via the
  // registry drawer's "Open in Governance Center" action), retarget in-place.
  useEffect(() => {
    if (!initialPromptId) return;
    pendingVersionRef.current = initialVersionId ?? null;
    setPromptId(initialPromptId);
  }, [initialPromptId, initialVersionId]);

  useEffect(() => {
    if (!promptId) return;
    setError(null);
    Promise.all([promptGovApi.getPrompt(promptId), promptGovApi.listVersions(promptId)])
      .then(([p, vs]) => {
        setPrompt(p);
        const list = Array.isArray(vs) ? vs : [];
        setVersions(list);
        const want = pendingVersionRef.current;
        const cur = want && list.some((v) => v.id === want) ? want : (p as any).current_version_id || list[0]?.id || "";
        pendingVersionRef.current = null;
        setVersionId(cur);
      })
      .catch((e) => setError(e instanceof Error ? e.message : t("center.loadDetailFailed")));
  }, [promptId]);

  useEffect(() => {
    if (!promptId || !versionId) { setVersion(null); return; }
    promptGovApi.getVersion(promptId, versionId).then(setVersion).catch(() => setVersion(null));
  }, [promptId, versionId]);

  if (loading) return <Spinner label={t("center.loading")} />;

  const sel = "rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-xs";
  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[var(--foreground)]">{t("center.title")}</h1>
            <p className={`text-sm ${muted}`}>{t("center.subtitle")}</p>
          </div>
          <a href="/agents/prompts" className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs ${muted} hover:text-[var(--foreground)]`}>
            <ArrowLeft className="h-3.5 w-3.5" /> {t("center.promptRegistry")}
          </a>
        </div>
      )}

      {error && (isPermissionError(error) ? <PermissionDenied /> : <ErrorNote msg={error} />)}

      <div className="flex flex-wrap items-center gap-2">
        <select className={sel} value={promptId} onChange={(e) => setPromptId(e.target.value)}>
          {prompts.length === 0 && <option value="">{t("center.noPrompts")}</option>}
          {prompts.map((p) => <option key={p.id} value={p.id}>{p.name}{p.use_case_key ? ` · ${p.use_case_key}` : ""}</option>)}
        </select>
        {versions.length > 0 && (
          <select className={sel} value={versionId} onChange={(e) => setVersionId(e.target.value)}>
            {versions.map((v) => <option key={v.id} value={v.id}>v{v.version_number} · {v.id.slice(0, 8)}</option>)}
          </select>
        )}
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[var(--border)]">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            onClick={() => setView(v.id)}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${view === v.id ? "border-info-border text-[var(--foreground)]" : `border-transparent ${muted} hover:text-[var(--foreground)]`}`}
          >
            {v.icon} {t(`views.${v.id}`)}
          </button>
        ))}
      </div>

      <div className={`${card} p-4`}>
        {!prompt ? <Empty msg={t("center.selectToBegin")} /> : (
          <>
            {view === "code" && <PromptAsCode prompt={prompt} version={version} />}
            {view === "diff" && <DiffViewer promptId={prompt.id} versions={versions} />}
            {view === "receipt" && <ReceiptViewer prompt={prompt} versionId={versionId || null} role={role} />}
            {view === "commission" && <CommissioningPanel promptId={prompt.id} />}
            {view === "audit" && <AuditReconstruction promptId={prompt.id} />}
          </>
        )}
      </div>
    </div>
  );
}
