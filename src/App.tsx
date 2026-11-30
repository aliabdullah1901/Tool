import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CampaignPreset,
  ClipCandidate,
  ClipJob,
  JobOptions,
  ReviewStatus,
  StorageSummary,
  SystemStatus,
} from './shared/types';
import {
  DEFAULT_CAM_CROP,
  DEFAULT_CAMPAIGNS,
  DEFAULT_GAME_CROP,
} from './utils/clipForge';
import { TopNav, type ActiveTab } from './components/TopNav';
import { SidebarRail } from './components/SidebarRail';
import { DropIntakePanel } from './components/DropIntakePanel';
import { RunProgressPanel } from './components/RunProgressPanel';
import { ClipQueueTable } from './components/ClipQueueTable';
import { HookStudioPanel } from './components/HookStudioPanel';
import { CampaignsView } from './components/CampaignsView';
import { ClipsLibraryView } from './components/ClipsLibraryView';
import { SystemDoctorModal } from './components/SystemDoctorModal';
import { PromptEditorView } from './components/PromptEditorView';

function buildDefaultOptions(campaign: CampaignPreset): JobOptions {
  return {
    top: 8,
    minScore: campaign.minScore,
    minDur: campaign.minDur || 15,
    maxDur: campaign.maxDur || 65,
    language: 'en',
    whisperBackend: 'auto',
    whisperModel: 'small',
    device: 'auto',
    encoder: 'auto',
    fps: 30,
    layout: campaign.layout,
    camCrop: DEFAULT_CAM_CROP,
    gameCrop: DEFAULT_GAME_CROP,
    splitRatio: 0.38,
    autoCam: true,
    hookStyle: campaign.hookStyle,
    hookDuration: 2.8,
    zoomPunch: campaign.zoomPunch,
    zoomIntensity: 1.14,
    hookSfx: campaign.hookSfx,
    captionTemplate: campaign.captionTemplate || 'hormozi_pop',
    captionPosition: campaign.captionPosition || 'bottom',
    captionAccent: campaign.captionAccent || '#FFE600',
    wordsPerLine: 3,
    audioNormalize: true,
    creatorTag: '',
    watermarkStyle: 'off',
    watermarkText: '',
    watermarkOpacity: 0.25,
    watermarkSize: 'medium',
    musicMood: 'none',
    musicDb: -22,
    launchMode: false,
    noChat: false,
    fullDownload: false,
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio');
  const [campaigns, setCampaigns] = useState<CampaignPreset[]>(DEFAULT_CAMPAIGNS);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(DEFAULT_CAMPAIGNS[0].id);
  const [options, setOptions] = useState<JobOptions>(() => buildDefaultOptions(DEFAULT_CAMPAIGNS[0]));

  const [jobs, setJobs] = useState<ClipJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedClipIndex, setSelectedClipIndex] = useState<number | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [storage, setStorage] = useState<StorageSummary | null>(null);

  const [sourceInput, setSourceInput] = useState('');
  const [uploadedSource, setUploadedSource] = useState<{
    path: string;
    filename: string;
    sizeBytes: number;
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isLaunching, setIsLaunching] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [isRerendering, setIsRerendering] = useState(false);
  const [rerenderNotice, setRerenderNotice] = useState<string | null>(null);
  const [showDoctorModal, setShowDoctorModal] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshStorage = async () => {
    try {
      const res = await fetch('/api/storage');
      if (res.ok) {
        setStorage((await res.json()) as StorageSummary);
      }
    } catch {
      // ignore
    }
  };

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) || campaigns[0] || DEFAULT_CAMPAIGNS[0],
    [campaigns, selectedCampaignId]
  );

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) || null,
    [jobs, selectedJobId]
  );

  const selectedClip = useMemo(() => {
    if (!selectedJob) return null;
    if (selectedClipIndex !== null) {
      const exact = selectedJob.clips.find((c) => c.index === selectedClipIndex);
      if (exact) return exact;
    }
    return selectedJob.clips[0] || null;
  }, [selectedJob, selectedClipIndex]);

  useEffect(() => {
    void (async () => {
      try {
        const [sysRes, campRes, jobsRes, storageRes] = await Promise.all([
          fetch('/api/system/check'),
          fetch('/api/campaigns'),
          fetch('/api/jobs'),
          fetch('/api/storage'),
        ]);
        if (sysRes.ok) setSystemStatus((await sysRes.json()) as SystemStatus);
        if (storageRes.ok) setStorage((await storageRes.json()) as StorageSummary);
        if (campRes.ok) {
          const list = (await campRes.json()) as CampaignPreset[];
          if (list.length > 0) {
            setCampaigns(list);
            setSelectedCampaignId(list[0].id);
            setOptions(buildDefaultOptions(list[0]));
          }
        }
        if (jobsRes.ok) {
          const jlist = (await jobsRes.json()) as ClipJob[];
          setJobs(jlist);
          if (jlist.length > 0) {
            setSelectedJobId(jlist[0].id);
            if (jlist[0].clips.length > 0) {
              setSelectedClipIndex(jlist[0].clips[0].index);
            }
          }
        }
      } catch {
        // Initial load handled gracefully
      }
    })();
  }, []);

  const runningJobIdsKey = useMemo(
    () =>
      jobs
        .filter((j) => j.status === 'running')
        .map((j) => j.id)
        .sort()
        .join(','),
    [jobs]
  );

  const selectedJobIdRef = useRef<string | null>(selectedJobId);
  selectedJobIdRef.current = selectedJobId;

  // Subscribe to SSE for every active running job so switching drops never freezes background runs
  useEffect(() => {
    const ids = runningJobIdsKey ? runningJobIdsKey.split(',').filter(Boolean) : [];
    if (ids.length === 0) return;

    const sources = new Map<string, EventSource>();
    for (const jobId of ids) {
      const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
      sources.set(jobId, es);
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as {
            type: string;
            job?: ClipJob;
            lines?: string[];
            stage?: string;
            progressPct?: number;
          };
          if (msg.type === 'init' && msg.job) {
            setJobs((prev) => prev.map((j) => (j.id === msg.job!.id ? msg.job! : j)));
          } else if (msg.type === 'log') {
            setJobs((prev) =>
              prev.map((j) =>
                j.id === jobId
                  ? {
                      ...j,
                      stage: msg.stage || j.stage,
                      progressPct: msg.progressPct ?? j.progressPct,
                      logs: [...j.logs, ...(msg.lines || [])].slice(-300),
                    }
                  : j
              )
            );
          } else if (msg.type === 'done' && msg.job) {
            const doneJob = msg.job;
            setJobs((prev) => prev.map((j) => (j.id === doneJob.id ? doneJob : j)));
            if (selectedJobIdRef.current === doneJob.id && doneJob.clips.length > 0) {
              setSelectedClipIndex(doneJob.clips[0].index);
            }
            void refreshStorage();
            es.close();
          }
        } catch {
          // ignore malformed SSE chunk
        }
      };
      es.onerror = () => {
        es.close();
      };
    }

    return () => {
      for (const es of sources.values()) {
        es.close();
      }
    };
  }, [runningJobIdsKey]);

  const handleSelectCampaign = (id: string) => {
    setSelectedCampaignId(id);
    const found = campaigns.find((c) => c.id === id);
    if (found) {
      setOptions((prev) => ({
        ...prev,
        minScore: found.minScore,
        minDur: found.minDur || prev.minDur,
        maxDur: found.maxDur || prev.maxDur,
        layout: found.layout,
        hookStyle: found.hookStyle,
        zoomPunch: found.zoomPunch,
        hookSfx: found.hookSfx,
        captionTemplate: found.captionTemplate || prev.captionTemplate,
        captionPosition: found.captionPosition || prev.captionPosition,
        captionAccent: found.captionAccent || prev.captionAccent,
      }));
    }
  };

  const handleFileSelected = (file: File) => {
    setValidationError(null);
    setUploadProgress(0);
    const formData = new FormData();
    formData.append('file', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      setUploadProgress(null);
      if (xhr.status >= 200 && xhr.status < 300) {
        const res = JSON.parse(xhr.responseText) as {
          path: string;
          filename: string;
          sizeBytes: number;
        };
        setUploadedSource(res);
        setSourceInput(res.filename);
        void refreshStorage();
      } else {
        setValidationError('Failed to upload video file.');
      }
    };
    xhr.onerror = () => {
      setUploadProgress(null);
      setValidationError('Upload connection failed.');
    };
    xhr.send(formData);
  };

  const handleLaunch = async () => {
    const ref = uploadedSource ? uploadedSource.path : sourceInput.trim();
    if (!ref) {
      setValidationError('Drop a local video file or paste a Twitch / YouTube URL first.');
      return;
    }
    setValidationError(null);
    setIsLaunching(true);
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: uploadedSource ? 'upload' : undefined,
          sourceLabel: uploadedSource ? uploadedSource.filename : ref,
          sourceRef: ref,
          campaignId: selectedCampaign.id,
          options,
        }),
      });
      const data = (await res.json()) as ClipJob & { error?: string };
      if (!res.ok) {
        setValidationError(data.error || 'Could not start clipper run.');
        return;
      }
      setJobs((prev) => [data, ...prev.filter((j) => j.id !== data.id)]);
      setSelectedJobId(data.id);
      setSelectedClipIndex(data.clips[0]?.index ?? null);
    } catch {
      setValidationError('Server error starting clipper.py.');
    } finally {
      setIsLaunching(false);
    }
  };

  const handleLoadSample = async () => {
    setValidationError(null);
    try {
      const res = await fetch('/api/jobs/sample', { method: 'POST' });
      if (!res.ok) return;
      const sample = (await res.json()) as ClipJob;
      setJobs((prev) => {
        const without = prev.filter((j) => j.id !== sample.id);
        return [sample, ...without];
      });
      setSelectedJobId(sample.id);
      setSelectedClipIndex(sample.clips[0]?.index ?? 1);
      void refreshStorage();
    } catch {
      // ignore
    }
  };

  const handleDeleteJob = async (id: string) => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        const data = (await res.json()) as { jobs: ClipJob[] };
        setJobs(data.jobs);
        if (selectedJobId === id) {
          const nextJob = data.jobs[0] || null;
          setSelectedJobId(nextJob?.id ?? null);
          setSelectedClipIndex(nextJob?.clips[0]?.index ?? null);
          setRerenderNotice(null);
        }
        void refreshStorage();
      }
    } catch {
      // ignore
    }
  };

  const handleCleanStorage = async (mode: 'cache_only' | 'all_old') => {
    try {
      const res = await fetch('/api/storage/clean', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      if (res.ok) {
        const data = (await res.json()) as { jobs: ClipJob[]; storage: StorageSummary };
        setJobs(data.jobs);
        setStorage(data.storage);
        if (mode === 'all_old') {
          const nextJob = data.jobs[0] || null;
          setSelectedJobId(nextJob?.id ?? null);
          setSelectedClipIndex(nextJob?.clips[0]?.index ?? null);
          setUploadedSource(null);
          setSourceInput('');
          setRerenderNotice(null);
        }
      }
    } catch {
      // ignore
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
      });
      if (res.ok) {
        const updated = (await res.json()) as ClipJob;
        setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      }
    } catch {
      // ignore
    }
  };

  const handleResumeJob = async (jobId: string) => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/resume`, {
        method: 'POST',
      });
      if (res.ok) {
        const updated = (await res.json()) as ClipJob;
        setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      }
    } catch {
      // ignore
    }
  };

  const handleRerenderClip = async (clipIndex: number, updates: Partial<ClipCandidate>) => {
    if (!selectedJob) return;
    setIsRerendering(true);
    setRerenderNotice(null);
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(selectedJob.id)}/clips/${clipIndex}/rerender`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates),
        }
      );
      const data = (await res.json()) as {
        job?: ClipJob;
        note?: string;
        error?: string;
      };
      if (!res.ok) {
        setRerenderNotice(data.error || 'Re-render failed.');
        return;
      }
      if (data.job) {
        setJobs((prev) => prev.map((j) => (j.id === data.job!.id ? data.job! : j)));
      }
      setRerenderNotice(data.note || `Clip #${clipIndex} re-rendered cleanly (prior MP4 backed up).`);
      void refreshStorage();
    } catch {
      setRerenderNotice('Failed to contact server for re-render.');
    } finally {
      setIsRerendering(false);
    }
  };

  const handleRestoreBackup = async (clipIndex: number) => {
    if (!selectedJob) return;
    setIsRerendering(true);
    setRerenderNotice(null);
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(selectedJob.id)}/clips/${clipIndex}/restore`,
        { method: 'POST' }
      );
      const data = (await res.json()) as {
        job?: ClipJob;
        note?: string;
        error?: string;
      };
      if (!res.ok) {
        setRerenderNotice(data.error || 'Backup restore failed.');
        return;
      }
      if (data.job) {
        setJobs((prev) => prev.map((j) => (j.id === data.job!.id ? data.job! : j)));
      }
      setRerenderNotice(data.note || `Restored backup for Clip #${clipIndex}.`);
    } catch {
      setRerenderNotice('Failed to contact server for backup restore.');
    } finally {
      setIsRerendering(false);
    }
  };

  const handleReviewClip = async (clipIndex: number, status: ReviewStatus) => {
    if (!selectedJob) return;
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(selectedJob.id)}/clips/${clipIndex}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { job?: ClipJob };
        if (data.job) {
          setJobs((prev) => prev.map((j) => (j.id === data.job!.id ? data.job! : j)));
        }
      }
    } catch {
      // ignore
    }
  };

  const handleSaveCampaign = async (preset: Partial<CampaignPreset>) => {
    const res = await fetch('/api/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(preset),
    });
    if (res.ok) {
      const saved = (await res.json()) as CampaignPreset;
      setCampaigns((prev) => {
        const exists = prev.some((c) => c.id === saved.id);
        return exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [saved, ...prev];
      });
      handleSelectCampaign(saved.id);
    }
  };

  const handleDeleteCampaign = async (id: string) => {
    const res = await fetch(`/api/campaigns/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setCampaigns((prev) => {
        const next = prev.filter((c) => c.id !== id);
        if (selectedCampaignId === id && next[0]) {
          setSelectedCampaignId(next[0].id);
        }
        return next;
      });
    }
  };

  const handleNewDrop = () => {
    setActiveTab('studio');
    setUploadedSource(null);
    setSourceInput('');
    setValidationError(null);
    fileInputRef.current?.click();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#080908] text-zinc-100">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewDrop={handleNewDrop}
        systemStatus={systemStatus}
        onOpenDoctor={() => setShowDoctorModal(true)}
      />

      {activeTab === 'studio' && (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          <SidebarRail
            campaigns={campaigns}
            selectedCampaignId={selectedCampaign.id}
            onSelectCampaign={handleSelectCampaign}
            jobs={jobs}
            selectedJobId={selectedJobId}
            onSelectJob={(id) => {
              setSelectedJobId(id);
              const found = jobs.find((j) => j.id === id);
              setSelectedClipIndex(found?.clips[0]?.index ?? null);
              setRerenderNotice(null);
            }}
            onDeleteJob={(id) => void handleDeleteJob(id)}
            storage={storage}
            onCleanStorage={handleCleanStorage}
            systemStatus={systemStatus}
            onManageCampaigns={() => setActiveTab('campaigns')}
          />

          <main className="flex-1 p-5 space-y-5 overflow-y-auto">
            <DropIntakePanel
              campaign={selectedCampaign}
              options={options}
              onChangeOptions={setOptions}
              sourceInput={sourceInput}
              onChangeSourceInput={setSourceInput}
              uploadedSource={uploadedSource}
              onClearUploadedSource={() => {
                setUploadedSource(null);
                setSourceInput('');
              }}
              onFileSelected={handleFileSelected}
              uploadProgress={uploadProgress}
              onLaunch={() => void handleLaunch()}
              onLoadSample={() => void handleLoadSample()}
              isLaunching={isLaunching}
              validationError={validationError}
              fileInputRef={fileInputRef}
            />

            {selectedJob && (
              <RunProgressPanel
                job={selectedJob}
                onCancel={(id) => void handleCancelJob(id)}
                onResume={(id) => void handleResumeJob(id)}
              />
            )}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              <div className="xl:col-span-7">
                <ClipQueueTable
                  clips={selectedJob?.clips || []}
                  selectedClipIndex={selectedClip?.index ?? null}
                  onSelectClip={(idx) => {
                    setSelectedClipIndex(idx);
                    setRerenderNotice(null);
                  }}
                  isLoading={selectedJob?.status === 'running' && (selectedJob.clips?.length || 0) === 0}
                />
              </div>

              <div className="xl:col-span-5">
                <HookStudioPanel
                  jobId={selectedJob?.id || null}
                  sourcePath={selectedJob?.sourceType !== 'url' ? selectedJob?.sourceRef : null}
                  clip={selectedClip}
                  onRerender={handleRerenderClip}
                  onRestoreBackup={handleRestoreBackup}
                  onReview={handleReviewClip}
                  isRerendering={isRerendering}
                  rerenderNotice={rerenderNotice}
                />
              </div>
            </div>
          </main>
        </div>
      )}

      {activeTab === 'campaigns' && (
        <main className="flex-1 overflow-y-auto">
          <CampaignsView
            campaigns={campaigns}
            selectedId={selectedCampaign.id}
            onSelect={(id) => {
              handleSelectCampaign(id);
              setActiveTab('studio');
            }}
            onSaveCampaign={handleSaveCampaign}
            onDeleteCampaign={handleDeleteCampaign}
          />
        </main>
      )}

      {activeTab === 'clips' && (
        <main className="flex-1 overflow-y-auto">
          <ClipsLibraryView
            jobs={jobs}
            onOpenInStudio={(jobId, clipIndex) => {
              setSelectedJobId(jobId);
              setSelectedClipIndex(clipIndex);
              setActiveTab('studio');
            }}
            onCleanOldRuns={() => handleCleanStorage('all_old')}
          />
        </main>
      )}
      {activeTab === 'director' && <PromptEditorView />}
      <SystemDoctorModal
        open={showDoctorModal}
        onClose={() => setShowDoctorModal(false)}
      />
    </div>
  );
}
