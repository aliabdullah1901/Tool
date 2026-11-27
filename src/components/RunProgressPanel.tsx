import React, { useState } from 'react';
import { Square, ChevronDown, ChevronUp, RotateCw, Download } from 'lucide-react';
import type { ClipJob } from '../shared/types';

interface RunProgressPanelProps {
  job: ClipJob;
  onCancel: (jobId: string) => void;
  onResume: (jobId: string) => void;
}

export const RunProgressPanel: React.FC<RunProgressPanelProps> = ({ job, onCancel, onResume }) => {
  const [showLogs, setShowLogs] = useState(job.status === 'running' || job.status === 'failed');
  const canResume =
    job.status === 'failed' ||
    job.status === 'cancelled' ||
    (job.status === 'completed' && Boolean(job.resumable));

  return (
    <section
      aria-label="Current run status"
      className="bg-[#11131B] border border-[#232738] rounded-lg px-5 py-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-semibold text-zinc-100 truncate">{job.sourceLabel}</span>
            <span className="text-zinc-600">·</span>
            <span className="text-zinc-400 truncate">{job.campaignName}</span>
            <span className="text-zinc-600">·</span>
            <span
              className={`font-medium ${
                job.status === 'completed'
                  ? 'text-emerald-400'
                  : job.status === 'failed'
                    ? 'text-rose-400'
                    : job.status === 'running'
                      ? 'text-amber-400'
                      : 'text-zinc-300'
              }`}
            >
              {job.stage}
            </span>
          </div>

          <div className="mt-2 h-1.5 w-full bg-[#0B0D14] rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                job.status === 'failed'
                  ? 'bg-rose-500'
                  : job.status === 'completed' || job.status === 'sample'
                    ? 'bg-emerald-500'
                    : 'bg-[#6366F1]'
              }`}
              style={{ width: `${Math.min(100, Math.max(2, job.progressPct))}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-mono-tabular text-zinc-300 mr-1">
            {job.progressPct}%
          </span>

          {canResume && (
            <button
              type="button"
              onClick={() => onResume(job.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#6366F1]/60 bg-[#6366F1]/15 text-[#A5B4FC] hover:bg-[#6366F1]/25 transition-colors whitespace-nowrap"
            >
              <RotateCw className="w-3 h-3" aria-hidden="true" />
              <span>Resume Cache</span>
            </button>
          )}

          {job.status === 'running' && (
            <button
              type="button"
              onClick={() => onCancel(job.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-rose-500/40 text-rose-300 hover:bg-rose-950/40 transition-colors whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              <span>Stop Run</span>
            </button>
          )}

          <a
            href={`/api/jobs/${encodeURIComponent(job.id)}/logs`}
            download={`clipforge_${job.id}_logs.txt`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-zinc-200 hover:text-white rounded-md border border-[#2C3147] bg-[#0B0D14] hover:border-[#6366F1] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#818CF8]" aria-hidden="true" />
            <span>logs.txt</span>
          </a>

          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            aria-expanded={showLogs}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white rounded-md border border-[#262B3D] bg-[#0B0D14] whitespace-nowrap"
          >
            <span>Logs ({job.logs.length})</span>
            {showLogs ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {job.error && (
        <div className="mt-2.5 text-xs text-rose-300 bg-rose-950/25 border border-rose-500/30 rounded px-3 py-2">
          {job.error}
        </div>
      )}

      {showLogs && (
        <pre className="mt-3 max-h-44 overflow-y-auto rounded bg-[#0B0D14] border border-[#232738] p-3 text-[11px] leading-relaxed font-mono-tabular text-zinc-300 whitespace-pre-wrap">
          {job.logs.join('\n') || 'Waiting for clipper.py output...'}
        </pre>
      )}
    </section>
  );
};
