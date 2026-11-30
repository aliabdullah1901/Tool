import React, { useState } from 'react';
import { MoreHorizontal, Trash2, X } from 'lucide-react';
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
  const [niche, setNiche] = useState<CampaignPreset['niche']>('facts_and_figures');
  const [guidance, setGuidance] = useState('');
  const [hypeTags, setHypeTags] = useState<string[]>(['rage', 'clip that', 'insane']);
  const [tagDraft, setTagDraft] = useState('');
  const [minScore, setMinScore] = useState(7);
  const [layout, setLayout] = useState<LayoutMode>('blur');
  const [hookStyle, setHookStyle] = useState<HookStyle>('kinetic_banner');
  const [zoomPunch, setZoomPunch] = useState<ZoomPunch>('snap');
  const [hookSfx, setHookSfx] = useState<HookSfx>('impact_boom');
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const commitDraftTag = () => {
    const clean = tagDraft.trim().replace(/^#/, '');
    if (clean && !hypeTags.includes(clean)) {
      setHypeTags((prev) => [...prev, clean]);
    }
    setTagDraft('');
  };

  const handleTagKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitDraftTag();
    } else if (e.key === 'Backspace' && !tagDraft && hypeTags.length > 0) {
      setHypeTags((prev) => prev.slice(0, -1));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormErr('Campaign preset name is required.');
      return;
    }
    setFormErr(null);
    setSaving(true);
    const pendingTag = tagDraft.trim().replace(/^#/, '');
    const allTags = pendingTag && !hypeTags.includes(pendingTag)
      ? [...hypeTags, pendingTag]
      : hypeTags;

    try {
      await onSaveCampaign({
        name: name.trim(),
        niche,
        guidance:
          guidance.trim() ||
          (niche === 'facts_and_figures'
            ? 'Open with a sharp question or surprising stat in the first 3s and land the exact factual answer at the end.'
            : 'Prioritize high-energy reactions and immediate 2.5s opening hooks.'),
        extraHype: allTags,
        minDur: niche === 'facts_and_figures' ? 18 : 15,
        maxDur: 65,
        minScore,
        layout,
        hookStyle,
        zoomPunch,
        hookSfx,
      });
      setName('');
      setGuidance('');
      setTagDraft('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-8 space-y-5">
        <div>
          <h1 className="font-display text-3xl text-zinc-100 uppercase tracking-wide leading-none">
            Campaign Presets
          </h1>
          <p className="text-xs text-zinc-400 mt-1.5">
            Tailor scoring prompts, hype keywords and default hooks per client.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {campaigns.map((c) => {
            const active = c.id === selectedId;
            return (
              <div
                key={c.id}
                className={`rounded-lg border p-4 flex flex-col justify-between gap-4 transition-colors ${
                  active
                    ? 'bg-[#121610] border-[#B8FF00]/70'
                    : 'bg-[#101210] border-[#202420] hover:border-[#2E342E]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-display text-lg uppercase tracking-wide text-zinc-100 leading-tight">
                      {c.name}
                    </h2>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {active && (
                        <span className="px-2 py-0.5 rounded bg-[#B8FF00]/15 border border-[#B8FF00]/40 text-[#B8FF00] text-[10px] font-semibold">
                          Active
                        </span>
                      )}
                      {!c.builtIn ? (
                        <button
                          type="button"
                          aria-label={`Delete ${c.name}`}
                          onClick={() => void onDeleteCampaign(c.id)}
                          className="p-1 rounded text-zinc-500 hover:text-[#FF3355] hover:bg-[#FF3355]/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      ) : (
                        <MoreHorizontal className="w-4 h-4 text-zinc-600" aria-hidden="true" />
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-zinc-400 leading-relaxed">{c.guidance}</p>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular text-zinc-300">
                    <span className="px-2 py-0.5 rounded bg-[#161916] border border-[#242824]">
                      Min score {c.minScore}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#161916] border border-[#242824]">
                      {c.minDur}–{c.maxDur}s
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#161916] border border-[#242824]">
                      {c.zoomPunch.replace('_', ' ')}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#161916] border border-[#242824]">
                      {c.hookSfx.replace('_', ' ')}
                    </span>
                  </div>

                  {c.extraHype.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {c.extraHype.slice(0, 7).map((kw) => (
                        <span
                          key={kw}
                          className="px-1.5 py-0.5 rounded bg-[#0A0B0A] border border-[#1E221E] text-[10px] font-mono-tabular text-zinc-400"
                        >
                          #{kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  className={`w-full py-2 text-xs font-semibold rounded-md transition-colors ${
                    active
                      ? 'bg-[#1A2018] border border-[#2A3228] text-zinc-200'
                      : 'bg-[#B8FF00] hover:bg-[#CCFF33] text-[#080908] font-bold'
                  }`}
                >
                  {active ? 'Selected' : 'Use preset'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Column Create Preset Panel matching PDF Page 2 */}
      <div className="lg:col-span-4">
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="bg-[#101210] border border-[#202420] rounded-lg p-5 space-y-4"
        >
          <h2 className="text-[11px] font-mono-tabular uppercase tracking-wider text-zinc-300 font-semibold">
            Create Preset
          </h2>

          <div>
            <label htmlFor="camp-name" className="block text-xs text-zinc-400 mb-1.5">
              Campaign name
            </label>
            <input
              id="camp-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Variety Chaos Shorts"
              className="w-full px-3 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
            />
          </div>

          <div>
            <label htmlFor="camp-niche" className="block text-xs text-zinc-400 mb-1.5">
              Base niche
            </label>
            <select
              id="camp-niche"
              value={niche}
              onChange={(e) => setNiche(e.target.value as CampaignPreset['niche'])}
              className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
            >
              <option value="facts_and_figures">Facts, Figures &amp; Q&amp;A Reveals</option>
              <option value="variety_gaming_rage">Variety Gaming &amp; Rage</option>
              <option value="competitive_fps">Competitive FPS</option>
              <option value="irl_commentary">IRL &amp; Commentary</option>
              <option value="custom">Custom</option>
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="camp-score" className="text-zinc-400">
                Min LLM score
              </label>
              <span className="font-mono-tabular font-semibold text-zinc-100">{minScore}</span>
            </div>
            <input
              id="camp-score"
              type="range"
              min={1}
              max={10}
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="w-full accent-[#B8FF00]"
            />
          </div>

          <div>
            <label htmlFor="camp-hype" className="block text-xs text-zinc-400 mb-1.5">
              Hype keywords
            </label>
            <div className="p-2 rounded bg-[#0A0B0A] border border-[#242824] flex flex-wrap items-center gap-1.5 focus-within:border-[#B8FF00]">
              {hypeTags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B8FF00]/15 border border-[#B8FF00]/35 text-[#B8FF00] text-[11px] font-mono-tabular"
                >
                  <span>{tag}</span>
                  <button
                    type="button"
                    aria-label={`Remove keyword ${tag}`}
                    onClick={() => setHypeTags((prev) => prev.filter((t) => t !== tag))}
                    className="hover:text-white"
                  >
                    <X className="w-2.5 h-2.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
              <input
                id="camp-hype"
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={handleTagKeyDown}
                onBlur={commitDraftTag}
                placeholder="type + Enter"
                className="flex-1 min-w-[84px] bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="camp-hook" className="block text-xs text-zinc-400 mb-1">
                Hook
              </label>
              <select
                id="camp-hook"
                value={hookStyle}
                onChange={(e) => setHookStyle(e.target.value as HookStyle)}
                className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
              >
                <option value="kinetic_banner">Kinetic Pop</option>
                <option value="clean_top">Clean Top</option>
                <option value="minimal">Minimal</option>
              </select>
            </div>
            <div>
              <label htmlFor="camp-zoom" className="block text-xs text-zinc-400 mb-1">
                Zoom
              </label>
              <select
                id="camp-zoom"
                value={zoomPunch}
                onChange={(e) => setZoomPunch(e.target.value as ZoomPunch)}
                className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
              >
                <option value="snap">Snap Punch</option>
                <option value="slow_push">Slow Push</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div>
              <label htmlFor="camp-sfx" className="block text-xs text-zinc-400 mb-1">
                SFX
              </label>
              <select
                id="camp-sfx"
                value={hookSfx}
                onChange={(e) => setHookSfx(e.target.value as HookSfx)}
                className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
              >
                <option value="impact_boom">Impact Boom</option>
                <option value="whoosh_riser">Whoosh Riser</option>
                <option value="glitch_pop">Glitch Pop</option>
                <option value="none">None</option>
              </select>
            </div>
            <div>
              <label htmlFor="camp-layout" className="block text-xs text-zinc-400 mb-1">
                9:16 Layout
              </label>
              <select
                id="camp-layout"
                value={layout}
                onChange={(e) => setLayout(e.target.value as LayoutMode)}
                className="w-full px-2.5 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100"
              >
                <option value="blur">Blurred Fullscreen</option>
                <option value="crop">Center Crop</option>
                <option value="split_cam">Split Cam + Game</option>
                <option value="headline">Headline Above 16:9</option>
                <option value="meme">Meme Box Above 16:9</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="camp-guidance" className="block text-xs text-zinc-400 mb-1">
              Brief guidance (optional)
            </label>
            <textarea
              id="camp-guidance"
              rows={2}
              value={guidance}
              onChange={(e) => setGuidance(e.target.value)}
              placeholder="e.g. Start with a question and pay off with the answer at the end..."
              className="w-full px-3 py-2 text-xs rounded bg-[#0A0B0A] border border-[#242824] text-zinc-100 focus:outline-none focus:border-[#B8FF00]"
            />
          </div>

          {formErr && <p className="text-xs text-[#FF5C77]">{formErr}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 text-xs font-bold rounded-md bg-[#B8FF00] hover:bg-[#CCFF33] disabled:opacity-50 text-[#080908] transition-colors"
          >
            {saving ? 'Saving...' : 'Save preset'}
          </button>
        </form>
      </div>
    </div>
  );
};
