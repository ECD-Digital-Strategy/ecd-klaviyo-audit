import { supabase } from './supabase';
import type { Audit } from './types';

export type KlaviyoRunRow = {
  id: string;
  correlation_id: string;
  stage: string | null;
  status: string;
  elapsed_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
};

export type AuditPipelinePhase =
  | 'starting'
  | 'klaviyo_config'
  | 'klaviyo_reporting'
  | 'profile_scan'
  | 'ai_analysis'
  | 'complete'
  | 'stalled';

export type AuditPipelineStatus = {
  isGenerating: boolean;
  isStalled: boolean;
  /** True when the profile scan job exists but is not complete yet. */
  needsProfileResume: boolean;
  /** True when Klaviyo data is ready but AI has not finished writing sections. */
  needsAiResume: boolean;
  /** Show the in-progress / resume UI instead of an empty report shell. */
  showPipelineUi: boolean;
  aiServerActive: boolean;
  aiJobFailed: boolean;
  aiJobError: string | null;
  phase: AuditPipelinePhase;
  progress: number;
  label: string;
  stageRuns: KlaviyoRunRow[];
  profileScanTotal: number | null;
  profileStalled: boolean;
  aiStalled: boolean;
};

const GENERATING_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const PROFILE_NUDGE_STALE_MS = 90_000;
/** Only show the manual "paused" UI after this long without profile progress. */
const PROFILE_PAUSED_STALE_MS = 5 * 60 * 1000;

export function auditHasAnalysisContent(
  executiveSummary: string | null | undefined,
  sections: Array<{
    section_key?: string;
    summary_text?: string | null;
    human_edited_findings?: string | null;
    key_findings?: { items?: string[] } | null;
  }>,
): boolean {
  if (executiveSummary?.trim()) return true;
  return sections.some(section => {
    if (section.section_key === 'revenue_summary') return false;
    const kfItems = section.key_findings?.items ?? [];
    if (kfItems.some(item => String(item).trim())) return true;
    return Boolean(section.summary_text?.trim() || section.human_edited_findings?.trim());
  });
}

/** Fast sync check for list views — no extra queries. */
export function isLikelyAuditGenerating(audit: Pick<Audit, 'audit_method' | 'executive_summary' | 'created_at'>): boolean {
  if (audit.audit_method !== 'api') return false;
  if (audit.executive_summary?.trim()) return false;
  const age = Date.now() - new Date(audit.created_at).getTime();
  return age >= 0 && age < GENERATING_MAX_AGE_MS;
}

export async function fetchAuditPipelineStatus(auditId: string): Promise<AuditPipelineStatus> {
  const [{ data: audit, error: auditErr }, { data: sections, error: sectionsErr }, { data: runs, error: runsErr }, { data: configRunRow, error: configRunErr }, { data: reportingRunRow, error: reportingRunErr }, { data: profileJob, error: profileErr }, { data: aiJob, error: aiJobErr }] = await Promise.all([
    supabase.from('audits').select('executive_summary, audit_method, created_at').eq('id', auditId).single(),
    supabase.from('audit_sections').select('section_key, summary_text, human_edited_findings, key_findings').eq('audit_id', auditId),
    supabase
      .from('klaviyo_runs')
      .select('id, correlation_id, stage, status, elapsed_ms, error_code, error_message, created_at')
      .eq('audit_id', auditId)
      .order('created_at', { ascending: false })
      .limit(15),
    supabase
      .from('klaviyo_runs')
      .select('id, correlation_id, stage, status, elapsed_ms, error_code, error_message, created_at')
      .eq('audit_id', auditId)
      .eq('stage', 'config')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('klaviyo_runs')
      .select('id, correlation_id, stage, status, elapsed_ms, error_code, error_message, created_at')
      .eq('audit_id', auditId)
      .eq('stage', 'reporting')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('klaviyo_profile_scan_jobs')
      .select('status, total_profiles, subscribed, updated_at')
      .eq('audit_id', auditId)
      .maybeSingle(),
    supabase
      .from('audit_analysis_jobs')
      .select('status, step_index, error_message, updated_at, partial_state')
      .eq('audit_id', auditId)
      .maybeSingle(),
  ]);

  if (auditErr) throw auditErr;
  if (sectionsErr) throw sectionsErr;
  if (runsErr) throw runsErr;
  if (configRunErr) throw configRunErr;
  if (reportingRunErr) throw reportingRunErr;
  if (profileErr) throw profileErr;
  // aiJobErr is non-fatal before migration is applied everywhere
  if (aiJobErr && aiJobErr.code !== 'PGRST205') throw aiJobErr;

  const stageRuns = (runs ?? []) as KlaviyoRunRow[];
  const sectionRows = sections ?? [];
  const aiJobStatus = aiJob?.status ?? null;
  const aiRegenInProgress = Boolean(
    aiJob && (aiJobStatus === 'pending' || aiJobStatus === 'running'),
  );
  const hasAnalysisContent = auditHasAnalysisContent(audit.executive_summary, sectionRows);

  const aiPartial = (aiJob?.partial_state ?? {}) as Record<string, unknown>;
  const isHighlightRegenJob = Boolean(aiPartial.highlightRegen);

  if (hasAnalysisContent && audit.audit_method === 'api' && aiRegenInProgress && isHighlightRegenJob) {
    const stepIndex = Number(aiJob?.step_index) || 0;
    return {
      isGenerating: true,
      isStalled: false,
      needsProfileResume: false,
      needsAiResume: false,
      showPipelineUi: true,
      aiServerActive: true,
      aiJobFailed: false,
      aiJobError: null,
      phase: 'ai_analysis',
      progress: 62 + Math.min(33, stepIndex * 5),
      label: 'Regenerating report for highlighted add-ons…',
      stageRuns,
      profileScanTotal: profileJob?.total_profiles ?? null,
      profileStalled: false,
      aiStalled: false,
    };
  }

  if (hasAnalysisContent && audit.audit_method === 'api' && aiJobStatus === 'failed' && isHighlightRegenJob) {
    return {
      isGenerating: false,
      isStalled: false,
      needsProfileResume: false,
      needsAiResume: true,
      showPipelineUi: true,
      aiServerActive: false,
      aiJobFailed: true,
      aiJobError: aiJob?.error_message ?? 'Regeneration failed',
      phase: 'ai_analysis',
      progress: 60,
      label: 'Add-on regeneration failed. Retry',
      stageRuns,
      profileScanTotal: profileJob?.total_profiles ?? null,
      profileStalled: false,
      aiStalled: false,
    };
  }

  if (hasAnalysisContent || audit.audit_method !== 'api') {
    return {
      isGenerating: false,
      isStalled: false,
      needsProfileResume: false,
      needsAiResume: false,
      showPipelineUi: false,
      aiServerActive: false,
      aiJobFailed: false,
      aiJobError: null,
      phase: 'complete',
      progress: 100,
      label: 'Analysis complete',
      stageRuns,
      profileScanTotal: profileJob?.total_profiles ?? null,
      profileStalled: false,
      aiStalled: false,
    };
  }

  const aiJobUpdatedMs = aiJob?.updated_at ? new Date(aiJob.updated_at).getTime() : null;
  const aiJobStale = Boolean(
    aiJob
    && ['pending', 'running'].includes(aiJob.status)
    && aiJobUpdatedMs
    && Date.now() - aiJobUpdatedMs > PROFILE_PAUSED_STALE_MS,
  );
  const aiServerActive = (aiJobStatus === 'pending' || aiJobStatus === 'running') && !aiJobStale;
  const aiJobFailed = aiJobStatus === 'failed';
  const aiJobError = aiJobFailed ? (aiJob?.error_message ?? 'AI analysis failed') : null;

  const configRun = (configRunRow as KlaviyoRunRow | null)
    ?? stageRuns.find(run => run.stage === 'config' || !run.stage);
  const reportingRun = (reportingRunRow as KlaviyoRunRow | null)
    ?? stageRuns.find(run => run.stage === 'reporting');
  const reportingDone = reportingRun && ['success', 'partial', 'error', 'timeout'].includes(reportingRun.status);
  const profileActive = profileJob && ['pending', 'running'].includes(profileJob.status);
  const profileScanTotal = profileJob?.total_profiles != null ? Number(profileJob.total_profiles) : null;
  const profileUpdatedMs = profileJob?.updated_at ? new Date(profileJob.updated_at).getTime() : null;
  const profileChainStale = Boolean(
    profileActive
    && profileUpdatedMs
    && Date.now() - profileUpdatedMs > PROFILE_NUDGE_STALE_MS,
  );
  const profilePaused = Boolean(
    profileActive
    && profileUpdatedMs
    && Date.now() - profileUpdatedMs > PROFILE_PAUSED_STALE_MS,
  );
  const klaviyoComplete = Boolean(
    configRun?.status === 'success' && reportingDone && !profileActive,
  );
  const needsProfileResume = Boolean(profileActive);

  let phase: AuditPipelinePhase = 'starting';
  let progress = 10;
  let label = 'Starting analysis…';

  if (!configRun) {
    phase = 'starting';
    progress = 10;
    label = 'Starting Klaviyo snapshot…';
  } else if (configRun.status === 'error' || configRun.status === 'timeout') {
    phase = 'klaviyo_config';
    progress = 18;
    label = 'Klaviyo config fetch had issues. Retrying…';
  } else if (!reportingDone) {
    phase = 'klaviyo_reporting';
    progress = 30;
    label = 'Pulling Klaviyo reporting (flows & campaigns)…';
  } else if (profileActive) {
    phase = 'profile_scan';
    progress = 45;
    label = profileScanTotal && profileScanTotal > 0
      ? `Scanning Klaviyo profiles… ${profileScanTotal.toLocaleString()} scanned so far`
      : 'Scanning Klaviyo audience profiles…';
  } else {
    phase = 'ai_analysis';
    progress = 60;
    if (aiServerActive) {
      const stepIndex = Number(aiJob?.step_index) || 0;
      progress = 62 + Math.min(33, stepIndex * 4);
      label = 'Running AI analysis on server…';
    } else if (klaviyoComplete) {
      label = aiJobFailed
        ? 'AI analysis failed. Retrying…'
        : 'Klaviyo data ready. Starting AI analysis…';
    } else {
      label = 'Running AI analysis and saving sections…';
    }
  }

  const needsAiResume = klaviyoComplete && !aiServerActive && !aiJobFailed;
  const showPipelineUi = needsProfileResume || needsAiResume || aiJobFailed || aiServerActive;
  const aiStalled = Boolean(aiJobStale && klaviyoComplete && aiJobStatus !== 'complete');

  return {
    isGenerating: showPipelineUi && !profilePaused && !aiStalled,
    isStalled: profilePaused || aiStalled,
    needsProfileResume,
    needsAiResume: needsAiResume || aiJobFailed,
    showPipelineUi,
    aiServerActive,
    aiJobFailed,
    aiJobError,
    phase,
    progress,
    label: profileChainStale && phase === 'profile_scan'
      ? `${label} (resuming on server…)`
      : label,
    stageRuns,
    profileScanTotal,
    profileStalled: profilePaused,
    aiStalled,
  };
}

/** Kick the server-side profile scan chain (returns once the worker is dispatched). */
export async function nudgeProfileScan(auditId: string): Promise<void> {
  await supabase.auth.refreshSession().catch(() => {});
  const invokePromise = supabase.functions.invoke('klaviyo_fetch_snapshot', {
    body: { stage: 'resume_profile_scan', audit_id: auditId },
  });
  const result = await Promise.race([
    invokePromise,
    new Promise<{ data: null; error: null }>(resolve => {
      window.setTimeout(() => resolve({ data: null, error: null }), 8_000);
    }),
  ]);

  if (result.error) {
    const status = (result.error as { context?: { status?: number } }).context?.status;
    // Edge worker still running past gateway timeout — scan continues server-side.
    if (Number(status) === 546 || Number(status) === 504) return;
    throw new Error(result.error.message || 'Failed to resume profile scan');
  }
}

/** Kick highlight-targeted AI regen after add-on highlight changes on an existing report. */
export async function regenerateAuditForHighlights(auditId: string): Promise<void> {
  await supabase.auth.refreshSession().catch(() => {});
  const invokePromise = supabase.functions.invoke('audit_finalize_analysis', {
    body: { audit_id: auditId, mode: 'highlight_regen' },
  });
  const result = await Promise.race([
    invokePromise,
    new Promise<{ data: null; error: null }>(resolve => {
      window.setTimeout(() => resolve({ data: null, error: null }), 8_000);
    }),
  ]);

  if (result.error) {
    const status = (result.error as { context?: { status?: number } }).context?.status;
    if (Number(status) === 546 || Number(status) === 504) return;
    throw new Error(result.error.message || 'Failed to start add-on regeneration');
  }
}

export async function startServerAuditAnalysis(auditId: string): Promise<void> {
  const invokePromise = supabase.functions.invoke('audit_finalize_analysis', {
    body: { audit_id: auditId },
  });
  const result = await Promise.race([
    invokePromise,
    new Promise<{ data: null; error: null }>(resolve => {
      window.setTimeout(() => resolve({ data: null, error: null }), 8_000);
    }),
  ]);

  if (result.error) {
    const status = (result.error as { context?: { status?: number } }).context?.status;
    if (Number(status) === 546 || Number(status) === 504) return;
    throw new Error(result.error.message || 'Failed to start server AI analysis');
  }
}

export async function waitForServerAuditAnalysis(
  auditId: string,
  options?: {
    onUpdate?: (label: string, progress: number) => void;
    maxWaitMs?: number;
  },
): Promise<void> {
  const started = Date.now();
  const maxWait = options?.maxWaitMs ?? GENERATING_MAX_AGE_MS;
  let nudgeSent = false;

  while (Date.now() - started < maxWait) {
    const status = await fetchAuditPipelineStatus(auditId);
    options?.onUpdate?.(status.label, status.progress);
    if (!status.isGenerating && status.phase === 'complete') return;
    if (status.aiJobFailed && nudgeSent) {
      throw new Error(status.aiJobError ?? 'AI analysis failed on server');
    }
    if ((status.needsAiResume || status.aiJobFailed) && !status.aiServerActive) {
      if (!nudgeSent || status.aiJobFailed) {
        nudgeSent = true;
        await startServerAuditAnalysis(auditId);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  throw new Error('Timed out waiting for AI analysis');
}

export const ACTIVE_AUDIT_GENERATION_KEY = 'ecd-active-audit-generation';

export function markAuditGenerationActive(auditId: string) {
  try {
    sessionStorage.setItem(ACTIVE_AUDIT_GENERATION_KEY, auditId);
  } catch {
    // ignore
  }
}

export function clearAuditGenerationActive(auditId?: string) {
  try {
    const current = sessionStorage.getItem(ACTIVE_AUDIT_GENERATION_KEY);
    if (!auditId || current === auditId) {
      sessionStorage.removeItem(ACTIVE_AUDIT_GENERATION_KEY);
    }
  } catch {
    // ignore
  }
}

export function isAuditGenerationActive(auditId: string): boolean {
  try {
    return sessionStorage.getItem(ACTIVE_AUDIT_GENERATION_KEY) === auditId;
  } catch {
    return false;
  }
}

/** List-view badge for an audit: 'generating' while a run is in progress,
 * 'unfinished' for an api audit that has no content and isn't running (e.g. a
 * draft left at the context stage), otherwise null.
 *
 * runningIds comes from fetchActiveAuditRuns (server truth, any tab). The
 * sessionStorage check stays as a second signal because it flips instantly when
 * a run starts, before the job row exists. */
export function auditListBadge(
  audit: Pick<Audit, 'audit_method' | 'executive_summary' | 'id'>,
  runningIds?: ReadonlySet<string>,
): 'generating' | 'unfinished' | null {
  if (audit.audit_method !== 'api') return null;
  if (audit.executive_summary?.trim()) return null;
  if (runningIds?.has(audit.id) || isAuditGenerationActive(audit.id)) return 'generating';
  return 'unfinished';
}

/**
 * Which of these audits are actually mid-run, according to the SERVER.
 *
 * isAuditGenerationActive only knows about runs started in this browser session,
 * so a run started in another tab, or simply looked at after a refresh, used to
 * show as a plain draft. Both pipelines now drive themselves server-side, so the
 * database is the only honest source.
 *
 * Two signals, because a web audit spends its first phase capturing screenshots
 * before any analysis job row exists:
 *  - an analysis job that is pending or running
 *  - a web page snapshot still pending
 *
 * One batched query each, so this stays cheap for a list view.
 */
export async function fetchActiveAuditRuns(auditIds: string[]): Promise<Set<string>> {
  const active = new Set<string>();
  if (auditIds.length === 0) return active;

  const [jobs, snaps] = await Promise.all([
    supabase
      .from('audit_analysis_jobs')
      .select('audit_id, status')
      .in('audit_id', auditIds)
      .in('status', ['pending', 'running']),
    supabase
      .from('web_page_snapshots')
      .select('audit_id')
      .in('audit_id', auditIds)
      .eq('status', 'pending'),
  ]);

  for (const row of jobs.data ?? []) {
    if (row.audit_id) active.add(String(row.audit_id));
  }
  for (const row of snaps.data ?? []) {
    if (row.audit_id) active.add(String(row.audit_id));
  }
  return active;
}
