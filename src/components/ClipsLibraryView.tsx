import React, { useMemo, useState } from 'react';
import { Download, ExternalLink, Trash2 } from 'lucide-react';
import type { ClipCandidate, ClipJob } from '../shared/types';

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

  const items = useMemo(() => {
    const out: Array<{ job: ClipJob; clip: ClipCandidate }> = [];
    for (const job of jobs) {
      for (const clip of job.clips) {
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
  }, [jobs, search]);

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-zinc-100">
            Rendered Clips Library ({items.length})
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            All selected clips across your recent campaign drops
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {jobs.length > 0 && (
            <button
              type="button"
              onClick={() => void onCleanOldRuns()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#2C3147] bg-[#11131B] text-zinc-300 hover:border-rose-500/60 hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clean All Old Videos</span>
            </button>
          )}
          <input
            type="search"
            aria-label="Search library clips"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search titles, hooks, campaigns..."
            className="px-3 py-2 text-xs rounded-md bg-[#11131B] border border-[#232738] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#6366F1] w-64"
          />
        </div>
      </div>

      {items.length === 0 ? (
        <div className="bg-[#11131B] border border-[#232738] rounded-lg p-10 text-center">
          <p className="text-sm font-medium text-zinc-300">No clips generated yet</p>
          <p className="text-xs text-zinc-500 mt-1">
            Run a stream in Studio or load the sample Variety Gaming batch to browse clips here.
          </p>
        </div>
      ) : (
        <div className="bg-[#11131B] border border-[#232738] rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#232738] text-[11px] text-zinc-400">
                <th className="py-3 pl-4 pr-3 font-medium">Title &amp; Hook</th>
                <th className="py-3 px-3 font-medium">Campaign</th>
                <th className="py-3 px-3 font-medium">Scroll-Stopper</th>
                <th className="py-3 px-3 font-medium text-right">Score</th>
                <th className="py-3 pl-3 pr-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A1E2B]">
              {items.map(({ job, clip }) => {
                const dlUrl = clip.file
                  ? `/api/jobs/${encodeURIComponent(job.id)}/media/${encodeURIComponent(clip.file)}?download=1`
                  : null;
                return (
                  <tr key={`${job.id}_${clip.index}`} className="hover:bg-[#141722]">
                    <td className="py-3 pl-4 pr-3">
                      <div className="text-xs font-semibold text-zinc-100">{clip.title}</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {clip.hook_text || clip.hook_line} · {clip.range}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-zinc-300 whitespace-nowrap">
                      {job.campaignName}
                    </td>
                    <td className="py-3 px-3 text-[11px] font-mono-tabular text-zinc-400 whitespace-nowrap">
                      {clip.hook_style} · {clip.zoom_punch} · {clip.hook_sfx}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono-tabular text-right whitespace-nowrap text-[#818CF8] font-semibold">
                      {clip.final.toFixed(1)}
                    </td>
                    <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenInStudio(job.id, clip.index)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[#2C3147] text-zinc-200 hover:bg-[#171A26]"
                        >
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        {dlUrl && (
                          <a
                            href={dlUrl}
                            download={clip.file || undefined}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-zinc-100 text-zinc-950 font-semibold hover:bg-white"
                          >
                            <Download className="w-3 h-3" aria-hidden="true" />
                            <span>MP4</span>
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
