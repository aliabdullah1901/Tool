import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type {
  CampaignPreset,
  ClipJob,
  StorageSummary,
  SystemStatus,
} from '../shared/types';

interface SidebarRailProps {
  campaigns: CampaignPreset[];
  selectedCampaignId: string;
  onSelectCampaign: (id: string) => void;
  jobs: ClipJob[];
  selectedJobId: string | null;
  onSelectJob: (id: string) => void;
  onDeleteJob: (id: string) => void;
  storage: StorageSummary | null;
  onCleanStorage: (mode: 'cache_only' | 'all_old') => Promise<void>;
  systemStatus: SystemStatus | null;
  onManageCampaigns: () => void;
}

function formatStorageBytes(bytes: number): string {
  if (!bytes || bytes < 1024 * 1024) {
    return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  }
  if (bytes >= 1024 ** 3) {
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export const SidebarRail: React.FC<SidebarRailProps> = ({
  campaigns,
  selectedCampaignId,
  onSelectCampaign,
  jobs,
  selectedJobId,
  onSelectJob,
  onDeleteJob,
  storage,
  onCleanStorage,
  systemStatus,
  onManageCampaigns,
}) => {
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const statusText = (job: ClipJob) => {
    if (job.status === 'running') return '• Running';
    if (job.status === 'completed') return `${job.clips.length} clips`;
    if (job.status === 'sample') return 'Sample';
    if (job.status === 'cancelled') return 'Stopped';
    return 'Failed';
  };

  const handleClean = async (mode: 'cache_only' | 'all_old') => {
    if (mode === 'all_old' && !confirmClearAll) {
      setConfirmClearAll(true);
      return;
    }
    setConfirmClearAll(false);
    setCleaning(true);
    try {
      await onCleanStorage(mode);
    } finally {
      setCleaning(false);
    }
  };

  return (
    <aside className="w-full lg:w-[252px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#1E221E] bg-[#0B0D0B] flex flex-col">
      <div className="p-3.5 border-b border-[#1E221E]">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-400 font-semibold">
            Campaign Presets
          </span>
          <button
            type="button"
            onClick={onManageCampaigns}
            className="text-[11px] font-medium text-[#B8FF00] hover:underline underline-offset-4 whitespace-nowrap shrink-0"
          >
            Edit
          </button>
        </div>

        <div className="space-y-1.5">
          {campaigns.map((c) => {
            const active = c.id === selectedCampaignId;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelectCampaign(c.id)}
                className={`w-full text-left px-3 py-2.5 rounded-md border transition-colors ${
                  active
                    ? 'bg-[#141A10] border-[#B8FF00]/65 text-zinc-100'
                    : 'bg-[#101210] border-[#1E221E] text-zinc-300 hover:border-[#2E342E]'
                }`}
              >
                <div className="text-xs font-semibold truncate">{c.name}</div>
                <div className="flex flex-wrap items-center gap-1 mt-1.5 text-[10px] font-mono-tabular text-zinc-400">
                  <span className="px-1.5 py-0.5 rounded bg-[#181B18] border border-[#252A25] text-zinc-300">
                    Score {c.minScore}+
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#181B18] border border-[#252A25]">
                    {c.zoomPunch.replace('_', ' ')}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#181B18] border border-[#252A25]">
                    {c.hookSfx.replace('_', ' ')}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-3.5 flex-1 min-h-[160px] overflow-y-auto">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-zinc-400 font-semibold">
            Recent Drops
          </span>
          {jobs.length > 0 && (
            <span className="text-[10px] font-mono-tabular text-zinc-500">{jobs.length}</span>
          )}
        </div>

        {jobs.length === 0 ? (
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            No clipping runs yet. Drop a VOD or paste a Twitch/YouTube URL to start.
          </p>
        ) : (
          <div className="space-y-1.5">
            {jobs.map((job) => {
              const selected = job.id === selectedJobId;
              return (
                <div
                  key={job.id}
                  className={`group flex items-center gap-1 rounded-md border transition-colors ${
                    selected
                      ? 'bg-[#151815] border-[#2F352F]'
                      : 'bg-[#101210] border-transparent hover:border-[#222622]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectJob(job.id)}
                    className="flex-1 min-w-0 text-left px-2.5 py-2 text-zinc-100"
                  >
                    <div className="text-xs font-medium truncate">{job.sourceLabel}</div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400 mt-0.5 font-mono-tabular">
                      <span className="truncate">{job.campaignName}</span>
                      <span
                        className={`shrink-0 ml-2 ${
                          job.status === 'completed'
                            ? 'text-[#3CE87A]'
                            : job.status === 'failed'
                              ? 'text-[#FF3355]'
                              : job.status === 'running'
                                ? 'text-[#B8FF00]'
                                : 'text-zinc-400'
                        }`}
                      >
                        {statusText(job)}
                      </span>
                    </div>
                  </button>

                  {job.status !== 'running' && (
                    <button
                      type="button"
                      aria-label={`Delete run ${job.sourceLabel}`}
                      onClick={() => onDeleteJob(job.id)}
                      className="mr-1 p-1.5 rounded text-zinc-500 hover:text-[#FF3355] hover:bg-[#FF3355]/10 transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Storage & Local Runtime Footer */}
      <div className="p-3.5 border-t border-[#1E221E] bg-[#090A09] space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-400">Storage</span>
          <span className="font-mono-tabular font-semibold text-zinc-200">
            {storage ? formatStorageBytes(storage.totalBytes) : '—'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={cleaning}
            onClick={() => void handleClean('cache_only')}
            title="Delete raw VOD uploads & work caches while keeping rendered MP4 clips"
            className="px-2 py-1.5 text-[11px] font-medium rounded border border-[#222622] bg-[#111311] text-zinc-300 hover:border-[#B8FF00]/60 hover:text-white disabled:opacity-50 transition-colors"
          >
            Clean caches
          </button>
          <button
            type="button"
            disabled={cleaning}
            onClick={() => void handleClean('all_old')}
            title="Delete all finished runs, uploaded VODs, and previews"
            className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors disabled:opacity-50 ${
              confirmClearAll
                ? 'border-[#FF3355] bg-[#FF3355]/20 text-rose-200'
                : 'border-[#222622] bg-[#111311] text-zinc-300 hover:border-[#FF3355]/60 hover:text-rose-300'
            }`}
          >
            {confirmClearAll ? 'Confirm clear' : 'Clear old runs'}
          </button>
        </div>

        {confirmClearAll && (
          <button
            type="button"
            onClick={() => setConfirmClearAll(false)}
            className="w-full text-[10px] text-zinc-500 hover:text-zinc-300 text-center"
          >
            Cancel clear
          </button>
        )}

        {systemStatus && (
          <div className="pt-1 border-t border-[#171A17] flex items-center justify-between text-[10px] font-mono-tabular text-zinc-500">
            <span>
              {systemStatus.nvencOk ? 'GPU NVENC' : 'CPU x264'} ·{' '}
              {systemStatus.ffmpegOk ? 'FFmpeg OK' : 'No FFmpeg'}
            </span>
            <span className={systemStatus.llmConfigured ? 'text-[#3CE87A]' : 'text-amber-400'}>
              {systemStatus.llmConfigured ? 'LLM OK' : 'LLM Key'}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
};
