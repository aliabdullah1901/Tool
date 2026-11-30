import React, { useState } from 'react';
import {
  Square,
  ChevronDown,
  ChevronUp,
  RotateCw,
  Download,
  CheckCircle2,
  Circle,
  Loader2,
} from 'lucide-react';
import type { ClipJob } from '../shared/types';

interface RunProgressPanelProps {
  job: ClipJob;
  onCancel: (jobId: string) => void;
  onResume: (jobId: string) => void;
}

const STAGES = [
  { label: 'Download', minPct: 0, donePct: 28 },
  { label: 'Transcribe', minPct: 28, donePct: 72 },
  { label: 'Score moments', minPct: 72, donePct: 88 },
  { label: 'Render clips', minPct: 88, donePct: 100 },
  { label: 'Done', minPct: 100, donePct: 101 },
];

export const RunProgressPanel: React.FC<RunProgressPanelProps> = ({ job, onCancel, onResume }) => {
  const [showLogs, setShowLogs] = useState(job.status === 'running' || job.status === 'failed');
  const canResume =
    job.status === 'failed' ||
    job.status === 'cancelled' ||
    (job.status === 'completed' && Boolean(job.resumable));

  const pct = Math.min(100, Math.max(0, job.progressPct));

  return (
    <section
      aria-label="Current run status"
      className="bg-[#101210] border border-[#202420] rounded-lg px-5 py-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-zinc-100 truncate">{job.sourceLabel}</div>
          <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
            {job.campaignName} ·{' '}
            <span
              className={
                job.status === 'completed'
                  ? 'text-[#3CE87A]'
                  : job.status === 'failed'
                    ? 'text-[#FF3355]'
                    : job.status === 'running'
                      ? 'text-[#B8FF00]'
                      : 'text-zinc-300'
              }
            >
              {job.stage}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="font-display text-3xl text-[#B8FF00] leading-none mr-1">
            {pct}%
          </span>

          {canResume && (
            <button
              type="button"
              onClick={() => onResume(job.id)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[#B8FF00]/50 bg-[#B8FF00]/10 text-[#B8FF00] hover:bg-[#B8FF00]/20 transition-colors whitespace-nowrap"
            >
              <RotateCw className="w-3 h-3" aria-hidden="true" />
              <span>Resume</span>
            </button>
          )}

          {job.status === 'running' && (
            <button
              type="button"
              onClick={() => onCancel(job.id)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-[#FF3355]/45 bg-[#FF3355]/10 text-[#FF6B85] hover:bg-[#FF3355]/20 transition-colors whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              <span>Stop run</span>
            </button>
          )}

          <a
            href={`/api/jobs/${encodeURIComponent(job.id)}/logs`}
            download={`clipforge_${job.id}_logs.txt`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-zinc-200 hover:text-white rounded border border-[#242824] bg-[#151815] hover:border-[#B8FF00] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#B8FF00]" aria-hidden="true" />
            <span>logs.txt</span>
          </a>
        </div>
      </div>

      {/* Striped Acid-Lime Progress Bar */}
      <div className="h-2.5 w-full bg-[#191C19] rounded-sm overflow-hidden border border-[#222622]">
        <div
          className={`h-full transition-all duration-300 ${
            job.status === 'failed'
              ? 'bg-[#FF3355]'
              : job.status === 'completed' || job.status === 'sample'
                ? 'bg-[#B8FF00]'
                : 'lime-striped-bar'
          }`}
          style={{ width: `${Math.max(2, pct)}%` }}
        />
      </div>

      {/* 5-Stage Horizontal Milestone Tracker */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-0.5 text-[11px]">
        {STAGES.map((st) => {
          const isCompleted =
            job.status === 'completed' || job.status === 'sample' || pct >= st.donePct;
          const isCurrent =
            job.status === 'running' && !isCompleted && pct >= st.minPct;
          return (
            <div
              key={st.label}
              className={`flex items-center gap-1.5 ${
                isCompleted
                  ? 'text-[#3CE87A]'
                  : isCurrent
                    ? 'text-[#B8FF00]'
                    : 'text-zinc-500'
              }`}
            >
              {isCompleted ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : isCurrent ? (
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{st.label}</span>
            </div>
          );
        })}
      </div>

      {job.error && (
        <div className="text-xs text-rose-200 bg-[#FF3355]/10 border border-[#FF3355]/35 rounded px-3 py-2">
          {job.error}
        </div>
      )}

      <div>
        <button
          type="button"
          onClick={() => setShowLogs((v) => !v)}
          aria-expanded={showLogs}
          className="inline-flex items-center gap-1.5 text-[11px] font-mono-tabular text-zinc-400 hover:text-zinc-100 transition-colors"
        >
          <span>{showLogs ? `Hide logs (${job.logs.length})` : `Show logs (${job.logs.length})`}</span>
          {showLogs ? (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>

        {showLogs && (
          <pre className="mt-2 max-h-44 overflow-y-auto rounded bg-[#080908] border border-[#1E221E] p-3 text-[11px] leading-relaxed font-mono-tabular text-zinc-300 whitespace-pre-wrap">
            {job.logs.join('\n') || 'Waiting for clipper.py output...'}
          </pre>
        )}
      </div>
    </section>
  );
};
