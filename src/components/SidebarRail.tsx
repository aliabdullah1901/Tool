import React, { useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  FolderKanban,
  History,
  Trash2,
  HardDrive,
} from 'lucide-react';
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
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

  const renderCheck = (label: string, ok: boolean, detail?: string) => (
    <div className="flex items-center justify-between py-1 text-xs">
      <span className="text-zinc-400 truncate pr-2">{label}</span>
      <span
        className={`flex items-center gap-1 font-mono-tabular whitespace-nowrap shrink-0 ${
          ok ? 'text-emerald-400' : 'text-amber-400'
        }`}
      >
        {ok ? (
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        ) : (
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
        )}
        <span>{detail || (ok ? 'Ready' : 'Missing')}</span>
      </span>
    </div>
  );

  const statusText = (job: ClipJob) => {
    if (job.status === 'running') return 'Running';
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
    <aside className="w-full lg:w-[272px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#232738] bg-[#0C0E15] flex flex-col">
      <div className="p-4 border-b border-[#232738]">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <FolderKanban className="w-4 h-4 text-[#818CF8]" aria-hidden="true" />
            <span>Campaign Presets</span>
          </div>
          <button
            type="button"
            onClick={onManageCampaigns}
            className="text-xs text-zinc-400 hover:text-zinc-100 underline-offset-4 hover:underline whitespace-nowrap shrink-0"
          >
            Edit
          </button>
        </div>

        <div className="space-y-1">
          {campaigns.map((c) => {
            const active = c.id === selectedCampaignId;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelectCampaign(c.id)}
                className={`w-full text-left px-3 py-2 rounded-md border transition-colors ${
                  active
                    ? 'bg-[#171A26] border-[#6366F1]/70 text-zinc-100'
                    : 'bg-transparent border-transparent text-zinc-300 hover:bg-[#131620] hover:border-[#232738]'
                }`}
              >
                <div className="text-xs font-medium truncate">{c.name}</div>
                <div className="text-[11px] text-zinc-400 truncate mt-0.5 font-mono-tabular">
                  Score {c.minScore}+ · {c.zoomPunch} · {c.hookSfx.replace('_', ' ')}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-4 border-b border-[#232738] flex-1 min-h-[160px] overflow-y-auto">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <History className="w-4 h-4 text-zinc-400" aria-hidden="true" />
            <span>Recent Drops</span>
          </div>
          {jobs.length > 0 && (
            <span className="text-[10px] font-mono-tabular text-zinc-500">{jobs.length}</span>
          )}
        </div>

        {jobs.length === 0 ? (
          <p className="text-xs text-zinc-500 leading-relaxed">
            No clipping runs yet. Drop a VOD or paste a Twitch/YouTube URL to start.
          </p>
        ) : (
          <div className="space-y-1">
            {jobs.map((job) => {
              const selected = job.id === selectedJobId;
              return (
                <div
                  key={job.id}
                  className={`group flex items-center gap-1 rounded-md border transition-colors ${
                    selected
                      ? 'bg-[#171A26] border-[#383E59]'
                      : 'bg-transparent border-transparent hover:bg-[#131620] hover:border-[#232738]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectJob(job.id)}
                    className="flex-1 min-w-0 text-left px-3 py-2 text-zinc-100"
                  >
                    <div className="text-xs font-medium truncate">{job.sourceLabel}</div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 mt-0.5 font-mono-tabular">
                      <span className="truncate">{job.campaignName}</span>
                      <span
                        className={`shrink-0 ml-2 ${
                          job.status === 'completed'
                            ? 'text-emerald-400'
                            : job.status === 'failed'
                              ? 'text-rose-400'
                              : job.status === 'running'
                                ? 'text-amber-400'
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
                      className="mr-1.5 p-1.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0"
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

      {/* Storage & Cleanup */}
      <div className="p-4 border-b border-[#232738] bg-[#0A0C12] space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <HardDrive className="w-3.5 h-3.5 text-[#818CF8]" aria-hidden="true" />
            <span>Workspace Storage</span>
          </div>
          <span className="text-[11px] font-mono-tabular text-zinc-300">
            {storage ? formatStorageBytes(storage.totalBytes) : '—'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={cleaning}
            onClick={() => void handleClean('cache_only')}
            title="Delete raw VOD uploads & work caches while keeping rendered MP4 clips"
            className="px-2 py-1.5 text-[11px] font-medium rounded border border-[#262B3D] bg-[#11131B] text-zinc-300 hover:border-[#6366F1] hover:text-white disabled:opacity-50 transition-colors"
          >
            Clean Caches
          </button>
          <button
            type="button"
            disabled={cleaning}
            onClick={() => void handleClean('all_old')}
            title="Delete all finished runs, uploaded VODs, and previews"
            className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors disabled:opacity-50 ${
              confirmClearAll
                ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                : 'border-[#262B3D] bg-[#11131B] text-zinc-300 hover:border-rose-500/60 hover:text-rose-300'
            }`}
          >
            {confirmClearAll ? 'Confirm Clear' : 'Clear Old Runs'}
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
      </div>

      {/* Local Runner Status */}
      <div className="p-4 bg-[#090A0F]">
        <div className="text-xs font-semibold text-zinc-200 mb-2">Local Runner Status</div>
        {!systemStatus ? (
          <div className="text-xs text-zinc-500">Probing local environment...</div>
        ) : (
          <div className="divide-y divide-[#1A1E2B]">
            {renderCheck('Python', systemStatus.pythonOk)}
            {renderCheck('FFmpeg', systemStatus.ffmpegOk)}
            {renderCheck('yt-dlp', systemStatus.ytdlpOk)}
            {renderCheck(
              'GPU NVENC',
              systemStatus.nvencOk,
              systemStatus.nvencOk
                ? systemStatus.gpuName
                  ? 'NVENC'
                  : 'Ready'
                : 'CPU fallback'
            )}
            <div className="flex items-center justify-between py-1 text-xs">
              <span className="text-zinc-400">Env Keys (.env)</span>
              <span
                className={`flex items-center gap-1 font-mono-tabular ${
                  systemStatus.llmConfigured ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {systemStatus.llmConfigured ? (
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{systemStatus.llmConfigured ? 'LLM Ready' : 'Missing'}</span>
              </span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
