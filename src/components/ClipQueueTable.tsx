import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clips.filter((c) => {
      if (minScoreFilter > 0 && c.llm_score < minScoreFilter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.hook_text.toLowerCase().includes(q)
      );
    });
  }, [clips, query, minScoreFilter]);

  return (
    <section
      aria-label="Selected Clips Queue"
      className="bg-[#11131B] border border-[#232738] rounded-lg flex flex-col min-h-[420px]"
    >
      <div className="px-4 py-3 border-b border-[#232738] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-zinc-100">
            Clip Candidates ({filtered.length})
          </h2>
          <p className="text-[11px] text-zinc-400">
            Select any clip to inspect captions, adjust 0–3s hook punch, or re-render
          </p>
        </div>

        <div className="flex items-center gap-2">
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
              className="pl-8 pr-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-[#6366F1] w-44"
            />
          </div>

          <div className="flex items-center p-0.5 rounded bg-[#0B0D14] border border-[#262B3D]">
            {[
              { label: 'All', val: 0 },
              { label: '8+', val: 8 },
              { label: '9+', val: 9 },
            ].map((tab) => (
              <button
                key={tab.label}
                type="button"
                onClick={() => setMinScoreFilter(tab.val)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  minScoreFilter === tab.val
                    ? 'bg-[#1D2030] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="p-4 space-y-2.5">
          {[1, 2, 3].map((row) => (
            <div key={row} className="h-11 rounded bg-[#0B0D14] border border-[#1E2232]" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <p className="text-sm font-medium text-zinc-300">No clips in this view yet</p>
          <p className="text-xs text-zinc-500 mt-1 max-w-sm">
            Drop a video file, launch a Twitch/YouTube run, or load the sample Variety Gaming batch above to test hook editing.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#232738] text-[11px] text-zinc-400">
                <th className="py-2.5 pl-4 pr-2 font-medium">#</th>
                <th className="py-2.5 px-2 font-medium">Clip &amp; Hook</th>
                <th className="py-2.5 px-2 font-medium">Range</th>
                <th className="py-2.5 px-2 font-medium text-right">Dur</th>
                <th className="py-2.5 pl-2 pr-4 font-medium text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A1E2B]">
              {filtered.map((clip) => {
                const selected = clip.index === selectedClipIndex;
                const dur = Math.max(1, Math.round(clip.end - clip.start));
                return (
                  <tr
                    key={clip.index}
                    onClick={() => onSelectClip(clip.index)}
                    className={`cursor-pointer transition-colors ${
                      selected ? 'bg-[#171A26]' : 'hover:bg-[#141722]'
                    }`}
                  >
                    <td className="py-2.5 pl-4 pr-2 text-xs font-mono-tabular text-zinc-400 align-top">
                      {String(clip.index).padStart(2, '0')}
                    </td>
                    <td className="py-2.5 px-2 align-top">
                      <button
                        type="button"
                        onClick={() => onSelectClip(clip.index)}
                        className="text-left block w-full focus-visible:outline-2 focus-visible:outline-[#6366F1]"
                      >
                        <div className="text-xs font-semibold text-zinc-100 leading-snug">
                          {clip.title}
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5 truncate max-w-[340px]">
                          {clip.hook_text || clip.hook_line} · {clip.category || 'highlight'}
                        </div>
                      </button>
                    </td>
                    <td className="py-2.5 px-2 text-[11px] font-mono-tabular text-zinc-400 whitespace-nowrap align-top">
                      {clip.range}
                    </td>
                    <td className="py-2.5 px-2 text-xs font-mono-tabular text-zinc-300 text-right whitespace-nowrap align-top">
                      {dur}s
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-xs font-mono-tabular text-right whitespace-nowrap align-top">
                      <span className="font-semibold text-[#818CF8]">
                        {clip.final.toFixed(1)}
                      </span>
                      <span className="text-zinc-500"> · L{clip.llm_score}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
