/**
 * Markdown findings report generator.
 *
 * Formatted like /design-review's output — numbered findings, severity,
 * screenshot references — but for playtest UX notes instead of visual QA.
 * Multiple divergent scripts run in one invocation (happy-path,
 * break-the-door, mash-buttons, ...) produce ONE combined report, not one
 * per script (spec Acceptance Criterion 3).
 */

export type ExitCause = 'clean' | 'crash' | 'hang';
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface Finding {
  severity: FindingSeverity;
  summary: string;
  screenshot?: string;
}

export interface CheckpointCapture {
  label: string;
  screenshot: string;
  timestampMs: number;
}

export interface ScriptRunResult {
  scriptName: string;
  cause: ExitCause;
  timeoutMs: number;
  checkpoints: CheckpointCapture[];
  findings: Finding[];
}

export interface PlaytestReportInput {
  projectName: string;
  timestamp: string; // ISO 8601
  runs: ScriptRunResult[];
}

const SEVERITY_ORDER: Record<FindingSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
};

/**
 * A crash or hang is always reported as a finding, never surfaced as a
 * skill error that halts the run (spec Acceptance Criterion 4). If the
 * caller didn't already record one, synthesize it here from the exit cause
 * and the last checkpoint reached.
 */
function withSyntheticExitFinding(run: ScriptRunResult): Finding[] {
  if (run.cause === 'clean') return run.findings;

  const alreadyRecorded = run.findings.some(f => /crash|hang|hung|timed out/i.test(f.summary));
  if (alreadyRecorded) return run.findings;

  const lastCheckpoint = run.checkpoints[run.checkpoints.length - 1];
  const location = lastCheckpoint
    ? `at checkpoint "${lastCheckpoint.label}"`
    : 'before reaching any checkpoint';
  const verb = run.cause === 'crash' ? 'crashed' : `hung (exceeded the ${run.timeoutMs}ms timeout)`;

  return [
    {
      severity: 'critical',
      summary: `Game ${verb} ${location}.`,
      screenshot: lastCheckpoint?.screenshot,
    },
    ...run.findings,
  ];
}

function formatResultBadge(cause: ExitCause): string {
  if (cause === 'clean') return 'CLEAN';
  if (cause === 'crash') return 'CRASH';
  return 'HANG';
}

export function generatePlaytestReport(input: PlaytestReportInput): string {
  const lines: string[] = [];
  const scriptNames = input.runs.map(r => r.scriptName).join(', ');

  lines.push(`# Playtest Report — ${input.projectName}`);
  lines.push('');
  lines.push(`**Run at:** ${input.timestamp}`);
  lines.push(`**Scripts:** ${scriptNames || '(none)'}`);
  lines.push('');

  lines.push('## Summary');
  lines.push('');
  lines.push('| Script | Result | Checkpoints | Findings |');
  lines.push('|---|---|---:|---:|');
  for (const run of input.runs) {
    const findings = withSyntheticExitFinding(run);
    lines.push(`| ${run.scriptName} | ${formatResultBadge(run.cause)} | ${run.checkpoints.length} | ${findings.length} |`);
  }
  lines.push('');

  let findingNumber = 1;
  for (const run of input.runs) {
    const findings = [...withSyntheticExitFinding(run)].sort(
      (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    );

    lines.push(`## ${run.scriptName} (${formatResultBadge(run.cause)})`);
    lines.push('');

    if (run.checkpoints.length > 0) {
      lines.push('**Checkpoints:**');
      for (const cp of run.checkpoints) {
        lines.push(`- ${cp.label} — \`${cp.screenshot}\` (${cp.timestampMs}ms)`);
      }
      lines.push('');
    }

    if (findings.length === 0) {
      lines.push('No findings — this playthrough felt fine.');
      lines.push('');
      continue;
    }

    for (const finding of findings) {
      lines.push(`${findingNumber}. **[${SEVERITY_LABEL[finding.severity]}]** ${finding.summary}`);
      if (finding.screenshot) lines.push(`   Screenshot: \`${finding.screenshot}\``);
      findingNumber += 1;
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Combined-report filenames follow the spec's Files Reference row:
 * `<timestamp>-<script-name>.md` for a single script, and a `-playtest`
 * suffix for multi-script runs so one invocation produces one file
 * (Acceptance Criterion 3) instead of N untied reports.
 */
export function reportFileName(timestamp: string, scriptNames: string[]): string {
  const safeTimestamp = timestamp.replace(/[:.]/g, '-');
  if (scriptNames.length === 1) return `${safeTimestamp}-${scriptNames[0]}.md`;
  return `${safeTimestamp}-playtest.md`;
}

// CLI: merges a run-playtest.ts summary with agent-authored findings into
// the final markdown report.
//
//   bun run godot-playtest/src/report.ts <run-summary.json> <findings.json> <project-name> <output.md>
//
// run-summary.json: { timestamp, runs: [{ scriptName, cause, timeoutMs, checkpoints }] }
// findings.json:    { "<scriptName>": [{ severity, summary, screenshot? }, ...] }
if (import.meta.main) {
  const fs = await import('fs');
  const [runSummaryPath, findingsPath, projectName, outputPath] = process.argv.slice(2);
  if (!runSummaryPath || !findingsPath || !projectName || !outputPath) {
    console.error('Usage: report.ts <run-summary.json> <findings.json> <project-name> <output.md>');
    process.exit(1);
  }

  const runSummary = JSON.parse(fs.readFileSync(runSummaryPath, 'utf-8'));
  const findingsByScript: Record<string, Finding[]> = JSON.parse(fs.readFileSync(findingsPath, 'utf-8'));

  const runs: ScriptRunResult[] = runSummary.runs.map((r: any) => ({
    scriptName: r.scriptName,
    cause: r.cause,
    timeoutMs: r.timeoutMs,
    checkpoints: r.checkpoints,
    findings: findingsByScript[r.scriptName] ?? [],
  }));

  const markdown = generatePlaytestReport({ projectName, timestamp: runSummary.timestamp, runs });
  fs.writeFileSync(outputPath, markdown);
  console.log(`Wrote playtest report -> ${outputPath}`);
}
