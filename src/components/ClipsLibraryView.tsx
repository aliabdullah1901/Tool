import React, { useMemo, useState } from 'react';
import { Download, FileText, Search, Trash2 } from 'lucide-react';
import type { ClipCandidate, ClipJob } from '../shared/types';
import { formatSeconds } from '../utils/clipForge';

interface ClipsLibraryViewProps {
  jobs: ClipJob[];
  onOpenInStudio: (jobId: string, clipIndex: number) => void;
  onCleanOldRuns: () => Promise<void>;
}

export const ClipsLibraryView: React.FC<ClipsLibraryViewProps> = ({
  jobs,
  onOpenInStudio,
  onCleanOldRuns,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved'>('all');
  const [confirmClean, setConfirmClean] = useState(false);

  const items = useMemo(() => {
    const out: Array<{ job: ClipJob; clip: ClipCandidate }> = [];
    for (const job of jobs) {
      for (const clip of job.clips) {
        if (statusFilter === 'approved' && clip.review_status !== 'approved') {
          continue;
        }
        out.push({ job, clip });
      }
    }
    const q = search.trim().toLowerCase();
    if (!q) return out;
    return out.filter(
      ({ job, clip }) =>
        clip.title.toLowerCase().includes(q) ||
        clip.hook_text.toLowerCase().includes(q) ||
        job.campaignName.toLowerCase().includes(q)
    );
  }, [jobs, search, statusFilter]);

  const scoreChipClass = (score: number) => {
    if (score >= 9.0) return 'bg-[#3CE87A]/20 border-[#3CE87A]/40 text-[#3CE87A]';
    if (score >= 8.0) return 'bg-[#FF3355]/25 border-[#FF3355]/50 text-[#FF5C77]';
    return 'bg-[#181B18] border-[#282C28] text-zinc-300';
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-zinc-100 uppercase tracking-wide leading-none">
            Clip Library
          </h1>
          <p className="text-xs text-zinc-400 mt-1.5">
            Every rendered clip across your campaigns ({items.length})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 rounded-md bg-[#101210] border border-[#222622]">
            {(['all', 'approved'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-2.5 py-1 text-xs font-mono-tabular rounded transition-colors ${
                  statusFilter === tab
                    ? 'bg-[#1D211D] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab === 'all' ? 'All' : 'Approved'}
              </button>
            ))}
          </div>

          <div className="relative flex items-center">
            <Search
              className="w-3.5 h-3.5 text-zinc-500 absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search library clips"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search titles, hooks..."
              className="pl-9 pr-3 py-2 text-xs rounded-md bg-[#101210] border border-[#222622] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#B8FF00] w-56 sm:w-64"
            />
          </div>
          {jobs.length > 0 && (
            confirmClean ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClean(false);
                    void onCleanOldRuns();
                  }}
                  className="px-2.5 py-2 text-xs font-medium rounded-md border border-[#FF3355] bg-[#FF3355]/20 text-rose-200 hover:bg-[#FF3355]/30 transition-colors whitespace-nowrap"
                >
                  Confirm clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClean(false)}
                  className="px-2 py-2 text-xs text-zinc-400 hover:text-zinc-200"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Clean All Old Videos"
                title="Clean All Old Videos"
                onClick={() => setConfirmClean(true)}
                className="p-2 rounded-md border border-[#222622] bg-[#101210] text-zinc-400 hover:border-[#FF3355]/60 hover:text-[#FF5C77] transition-colors"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </button>
            )
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="bg-[#101210] border border-[#202420] rounded-lg p-12 text-center">
          <p className="text-sm font-medium text-zinc-300">
            {statusFilter === 'approved' ? 'No approved clips yet' : 'No clips generated yet'}
          </p>
          <p className="text-xs text-zinc-500 mt-1">
            {statusFilter === 'approved'
              ? 'Approve clips inside Hook Studio to filter your ready-to-post shortlist here.'
              : 'Run a stream in Studio or load the sample batch to browse your 9:16 clip cards here.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {items.map(({ job, clip }) => {
            const dur = Math.max(1, Math.round(clip.end - clip.start));
            const mediaUrl = clip.file
              ? `/api/jobs/${encodeURIComponent(job.id)}/media/${encodeURIComponent(clip.file)}`
              : null;
            const captionTxtUrl = `/api/jobs/${encodeURIComponent(job.id)}/clips/${clip.index}/caption.txt`;
            return (
              <div
                key={`${job.id}_${clip.index}`}
                className="group rounded-lg border border-[#222622] bg-[#101210] overflow-hidden hover:border-[#B8FF00]/65 transition-colors flex flex-col"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenInStudio(job.id, clip.index)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenInStudio(job.id, clip.index);
                    }
                  }}
                  className="relative aspect-[9/16] bg-gradient-to-br from-[#2B181A] via-[#262514] to-[#172114] overflow-hidden cursor-pointer"
                >
                  {mediaUrl && (
                    <video
                      src={mediaUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  )}

                  <div className="absolute top-2 left-2 flex items-center gap-1">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[11px] font-mono-tabular font-semibold ${scoreChipClass(
                        clip.final
                      )}`}
                    >
                      {clip.final.toFixed(1)}
                    </span>
                    {clip.banger && (
                      <span className="px-1.5 py-0.5 rounded border border-[#B8FF00]/50 bg-black/75 text-[#B8FF00] text-[9px] font-mono-tabular font-bold uppercase">
                        BANGER
                      </span>
                    )}
                  </div>

                  {clip.review_status === 'approved' && (
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded border border-[#3CE87A]/50 bg-black/80 text-[#3CE87A] text-[9px] font-mono-tabular font-semibold uppercase">
                      Approved
                    </span>
                  )}

                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono-tabular text-zinc-100">
                    {formatSeconds(dur)}
                  </span>
                </div>

                <div className="p-2.5 flex items-center justify-between gap-1.5 bg-[#0D0F0D] border-t border-[#1D211D]">
                  <button
                    type="button"
                    onClick={() => onOpenInStudio(job.id, clip.index)}
                    className="min-w-0 text-left flex-1"
                  >
                    <div className="text-xs font-semibold text-zinc-100 truncate">
                      {clip.title}
                    </div>
                    <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                      {job.campaignName}
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <a
                      href={captionTxtUrl}
                      download={`clip_${String(clip.index).padStart(2, '0')}_seo.txt`}
                      aria-label={`Download SEO captions for ${clip.title}`}
                      title="Download YouTube & IG SEO .txt"
                      className="p-1.5 rounded border border-[#242824] bg-[#141714] text-zinc-300 hover:border-[#B8FF00] hover:text-[#B8FF00]"
                    >
                      <FileText className="w-3 h-3" aria-hidden="true" />
                    </a>
                    {mediaUrl && (
                      <a
                        href={`${mediaUrl}?download=1`}
                        download={clip.file || undefined}
                        aria-label={`Download ${clip.title}`}
                        className="p-1.5 rounded border border-[#242824] bg-[#141714] text-zinc-300 hover:border-[#B8FF00] hover:text-[#B8FF00]"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
