import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type {
  CampaignPreset,
  HookSfx,
  HookStyle,
  LayoutMode,
  ZoomPunch,
} from '../shared/types';

interface CampaignsViewProps {
  campaigns: CampaignPreset[];
  selectedId: string;
  onSelect: (id: string) => void;
  onSaveCampaign: (preset: Partial<CampaignPreset>) => Promise<void>;
  onDeleteCampaign: (id: string) => Promise<void>;
}

export const CampaignsView: React.FC<CampaignsViewProps> = ({
  campaigns,
  selectedId,
  onSelect,
  onSaveCampaign,
  onDeleteCampaign,
}) => {
  const [name, setName] = useState('');
  const [niche, setNiche] = useState<CampaignPreset['niche']>('variety_gaming_rage');
  const [guidance, setGuidance] = useState('');
  const [hypeWordsText, setHypeWordsText] = useState('rage, clip that, insane, uninstall');
  const [minScore, setMinScore] = useState(7);
  const [layout, setLayout] = useState<LayoutMode>('blur');
  const [hookStyle, setHookStyle] = useState<HookStyle>('kinetic_banner');
  const [zoomPunch, setZoomPunch] = useState<ZoomPunch>('snap');
  const [hookSfx, setHookSfx] = useState<HookSfx>('impact_boom');
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormErr('Campaign preset name is required.');
      return;
    }
    setFormErr(null);
    setSaving(true);
    try {
      await onSaveCampaign({
        name: name.trim(),
        niche,
        guidance:
          guidance.trim() || 'Prioritize high-energy reactions and immediate 2.5s opening hooks.',
        extraHype: hypeWordsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        minDur: 15,
        maxDur: 65,
        minScore,
        layout,
        hookStyle,
        zoomPunch,
        hookSfx,
      });
      setName('');
      setGuidance('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 space-y-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-zinc-100">
            Campaign &amp; Niche Presets
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Tailor clip scoring prompts, hype keywords, and default 0–3s hooks per client campaign
          </p>
        </div>

        <div className="divide-y divide-[#232738] bg-[#11131B] border border-[#232738] rounded-lg">
          {campaigns.map((c) => {
            const active = c.id === selectedId;
            return (
              <div key={c.id} className="p-4 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-sm font-semibold text-zinc-100">
                      {c.name}
                    </h2>
                    {active && (
                      <span className="text-[11px] font-medium text-[#818CF8]">Active</span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{c.guidance}</p>
                  <div className="mt-2 text-[11px] font-mono-tabular text-zinc-400">
                    Min Score {c.minScore} · {c.minDur}–{c.maxDur}s · {c.layout} · {c.hookStyle} · {c.zoomPunch} · {c.hookSfx}
                  </div>
                  {c.extraHype.length > 0 && (
                    <div className="mt-1 text-[11px] text-zinc-500">
                      Hype cues: {c.extraHype.join(', ')}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelect(c.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      active
                        ? 'border-[#6366F1] text-[#A5B4FC] bg-[#6366F1]/15'
                        : 'border-[#2C3147] text-zinc-300 hover:bg-[#171A26]'
                    }`}
                  >
                    {active ? 'Selected' : 'Use Preset'}
                  </button>
                  {!c.builtIn && (
                    <button
                      type="button"
                      aria-label={`Delete ${c.name}`}
                      onClick={() => void onDeleteCampaign(c.id)}
                      className="p-1.5 rounded border border-[#2C3147] text-zinc-400 hover:text-rose-400 hover:border-rose-500/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="lg:col-span-5">
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="bg-[#11131B] border border-[#232738] rounded-lg p-5 space-y-3.5"
        >
          <h2 className="font-display text-sm font-semibold text-zinc-100">
            Create Custom Campaign Preset
          </h2>

          <div>
            <label htmlFor="camp-name" className="block text-xs text-zinc-300 mb-1">
              Campaign Name
            </label>
            <input
              id="camp-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Variety Chaos Shorts Campaign"
              className="w-full px-3 py-2 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100 focus:outline-none focus:border-[#6366F1]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="camp-niche" className="block text-xs text-zinc-300 mb-1">
                Base Niche Engine
              </label>
              <select
                id="camp-niche"
                value={niche}
                onChange={(e) => setNiche(e.target.value as CampaignPreset['niche'])}
                className="w-full px-2.5 py-2 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
              >
                <option value="variety_gaming_rage">Variety Gaming &amp; Rage</option>
                <option value="competitive_fps">Competitive FPS</option>
                <option value="irl_commentary">IRL &amp; Commentary</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <div>
              <label htmlFor="camp-score" className="block text-xs text-zinc-300 mb-1">
                Min LLM Score
              </label>
              <input
                id="camp-score"
                type="number"
                min={1}
                max={10}
                value={minScore}
                onChange={(e) => setMinScore(Math.max(1, Math.min(10, Number(e.target.value) || 7)))}
                className="w-full px-2.5 py-2 text-xs font-mono-tabular rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label htmlFor="camp-guidance" className="block text-xs text-zinc-300 mb-1">
              Campaign Brief Guidance
            </label>
            <textarea
              id="camp-guidance"
              rows={3}
              value={guidance}
              onChange={(e) => setGuidance(e.target.value)}
              placeholder="Describe what moments win for this creator/campaign..."
              className="w-full px-3 py-2 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100 focus:outline-none focus:border-[#6366F1]"
            />
          </div>

          <div>
            <label htmlFor="camp-hype" className="block text-xs text-zinc-300 mb-1">
              Hype Keywords (comma separated)
            </label>
            <input
              id="camp-hype"
              type="text"
              value={hypeWordsText}
              onChange={(e) => setHypeWordsText(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="camp-hook" className="block text-xs text-zinc-300 mb-1">
                Hook Style
              </label>
              <select
                id="camp-hook"
                value={hookStyle}
                onChange={(e) => setHookStyle(e.target.value as HookStyle)}
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
              >
                <option value="kinetic_banner">Kinetic Pop</option>
                <option value="clean_top">Clean Top</option>
                <option value="minimal">Minimal</option>
              </select>
            </div>
            <div>
              <label htmlFor="camp-zoom" className="block text-xs text-zinc-300 mb-1">
                Zoom Punch
              </label>
              <select
                id="camp-zoom"
                value={zoomPunch}
                onChange={(e) => setZoomPunch(e.target.value as ZoomPunch)}
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
              >
                <option value="snap">Snap Punch</option>
                <option value="slow_push">Slow Push</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div>
              <label htmlFor="camp-sfx" className="block text-xs text-zinc-300 mb-1">
                Opening SFX
              </label>
              <select
                id="camp-sfx"
                value={hookSfx}
                onChange={(e) => setHookSfx(e.target.value as HookSfx)}
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
              >
                <option value="impact_boom">Impact Boom</option>
                <option value="whoosh_riser">Whoosh Riser</option>
                <option value="glitch_pop">Glitch Pop</option>
                <option value="none">None</option>
              </select>
            </div>
            <div>
              <label htmlFor="camp-layout" className="block text-xs text-zinc-300 mb-1">
                9:16 Layout
              </label>
              <select
                id="camp-layout"
                value={layout}
                onChange={(e) => setLayout(e.target.value as LayoutMode)}
                className="w-full px-2.5 py-1.5 text-xs rounded bg-[#0B0D14] border border-[#262B3D] text-zinc-200"
              >
                <option value="blur">Blurred Fullscreen</option>
                <option value="crop">Center Crop</option>
                <option value="split_cam">Split Cam + Game</option>
              </select>
            </div>
          </div>

          {formErr && <p className="text-xs text-rose-400">{formErr}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{saving ? 'Saving...' : 'Save Campaign Preset'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
