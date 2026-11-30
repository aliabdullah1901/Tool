import React, { useMemo, useState } from 'react';
import { Search, Film } from 'lucide-react';
import type { ClipCandidate } from '../shared/types';

interface ClipQueueTableProps {
  clips: ClipCandidate[];
  selectedClipIndex: number | null;
  onSelectClip: (index: number) => void;
  isLoading?: boolean;
}

export const ClipQueueTable: React.FC<ClipQueueTableProps> = ({
  clips,
  selectedClipIndex,
  onSelectClip,
  isLoading = false,
}) => {
  const [query, setQuery] = useState('');
  const [minScoreFilter, setMinScoreFilter] = useState<number>(0);
  const [approvedOnly, setApprovedOnly] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clips.filter((c) => {
      if (approvedOnly && c.review_status !== 'approved') {
        return false;
      }
      if (minScoreFilter > 0 && c.final < minScoreFilter && c.llm_score < minScoreFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.hook_text.toLowerCase().includes(q)
      );
    });
  }, [clips, query, minScoreFilter, approvedOnly]);

  const scoreBadgeClass = (score: number) => {
    if (score >= 9.0) {
      return 'bg-[#3CE87A]/15 border-[#3CE87A]/40 text-[#3CE87A]';
    }
    if (score >= 8.0) {
      return 'bg-[#FF3355]/15 border-[#FF3355]/45 text-[#FF5C77]';
    }
    return 'bg-[#1A1D1A] border-[#2A2F2A] text-zinc-400';
  };

  return (
    <section
      aria-label="Selected Clips Queue"
      className="bg-[#101210] border border-[#202420] rounded-lg p-4 flex flex-col min-h-[380px] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2 className="text-[11px] font-mono-tabular uppercase tracking-wider text-zinc-300 font-semibold">
          Clip Candidates ({filtered.length})
        </h2>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex items-center">
            <Search
              className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Filter clips"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter clips..."
              className="pl-8 pr-2.5 py-1.5 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-[#B8FF00] w-36 sm:w-44"
            />
          </div>

          <div className="flex items-center p-0.5 rounded bg-[#0A0B0A] border border-[#242824]">
            {[
              { label: 'All', val: 0, approved: false },
              { label: '8+', val: 8, approved: false },
              { label: '9+', val: 9, approved: false },
              { label: 'Approved', val: 0, approved: true },
            ].map((tab) => {
              const active = approvedOnly
                ? tab.approved
                : !tab.approved && minScoreFilter === tab.val;
              return (
                <button
                  key={tab.label}
                  type="button"
                  onClick={() => {
                    setMinScoreFilter(tab.val);
                    setApprovedOnly(tab.approved);
                  }}
                  className={`px-2 py-0.5 text-[11px] font-mono-tabular font-medium rounded transition-colors ${
                    active
                      ? 'bg-[#1D211D] text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {filtered.length === 0 && !isLoading ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <p className="text-sm font-medium text-zinc-300">No clips in this view yet</p>
          <p className="text-xs text-zinc-500 mt-1 max-w-sm">
            Drop a video file, launch a Twitch/YouTube run, or load the sample Variety Gaming batch above to test hook editing.
          </p>
        </div>
      ) : (
        <div className="space-y-2 flex-1">
          {filtered.map((clip) => {
            const selected = clip.index === selectedClipIndex;
            const dur = Math.max(1, Math.round(clip.end - clip.start));
            return (
              <button
                key={clip.index}
                type="button"
                onClick={() => onSelectClip(clip.index)}
                className={`w-full text-left px-3.5 py-3 rounded-md border flex items-center justify-between gap-3 transition-colors ${
                  selected
                    ? 'bg-[#151B11] border-[#B8FF00]/60'
                    : 'bg-[#0C0E0C] border-[#1D211D] hover:border-[#2E342E]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-7 h-7 rounded flex items-center justify-center border shrink-0 ${
                      selected
                        ? 'bg-[#B8FF00]/15 border-[#B8FF00]/50 text-[#B8FF00]'
                        : 'bg-[#151815] border-[#242824] text-zinc-500'
                    }`}
                  >
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-zinc-100 truncate">
                        {clip.title}
                      </span>
                      {clip.banger && (
                        <span className="px-1.5 py-0.5 rounded bg-[#B8FF00]/15 border border-[#B8FF00]/40 text-[#B8FF00] text-[9px] font-mono-tabular font-bold uppercase shrink-0">
                          BANGER
                        </span>
                      )}
                      {clip.sensitive && (
                        <span
                          title={clip.sensitive_reason || 'Sensitive content flag'}
                          className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[9px] font-mono-tabular font-semibold uppercase shrink-0"
                        >
                          Review
                        </span>
                      )}
                      {clip.review_status === 'approved' && (
                        <span className="px-1.5 py-0.5 rounded bg-[#3CE87A]/15 border border-[#3CE87A]/40 text-[#3CE87A] text-[9px] font-mono-tabular font-semibold uppercase shrink-0">
                          Approved
                        </span>
                      )}
                      {clip.review_status === 'rejected' && (
                        <span className="px-1.5 py-0.5 rounded bg-[#181B18] border border-[#2C302C] text-zinc-500 text-[9px] font-mono-tabular uppercase shrink-0">
                          Rejected
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-zinc-500 mt-0.5 truncate">
                      {clip.range} · {dur}s{clip.category ? ` · ${clip.category}` : ''}
                    </div>
                  </div>
                </div>

                <span
                  className={`px-2 py-0.5 rounded border text-xs font-mono-tabular font-semibold shrink-0 ${scoreBadgeClass(
                    clip.final
                  )}`}
                >
                  {clip.final.toFixed(1)}
                </span>
              </button>
            );
          })}

          {isLoading && (
            <div className="px-3.5 py-3 rounded-md border border-[#1B1F1B] bg-[#0B0D0B] flex items-center justify-between gap-3 opacity-80">
              <div className="flex items-center gap-3">
                <div className="w-7 h-7 rounded bg-[#161916]" />
                <div className="space-y-1.5">
                  <div className="h-2.5 w-32 rounded bg-[#1C201C]" />
                  <div className="h-2 w-20 rounded bg-[#151815]" />
                </div>
              </div>
              <span className="text-[11px] font-mono-tabular text-zinc-500">
                Finding viral moments...
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
