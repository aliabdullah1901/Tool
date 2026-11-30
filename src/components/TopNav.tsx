import React from 'react';
import { Scissors } from 'lucide-react';
import type { SystemStatus } from '../shared/types';

export type ActiveTab = 'studio' | 'campaigns' | 'clips' | 'director';

interface TopNavProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onNewDrop: () => void;
  systemStatus?: SystemStatus | null;
  onOpenDoctor?: () => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  onNewDrop,
  systemStatus,
  onOpenDoctor,
}) => {
  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'studio', label: 'Studio' },
    { id: 'campaigns', label: 'Campaigns' },
    { id: 'clips', label: 'Clips' },
    { id: 'director', label: 'Prompt Editor' },
  ];

  const allReady = Boolean(
    systemStatus?.pythonOk && systemStatus?.ffmpegOk && systemStatus?.llmConfigured
  );

  return (
    <header className="h-14 border-b border-[#1E221E] bg-[#0A0B0A] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-6 shrink-0">
      <a
        href="#studio"
        onClick={(e) => {
          e.preventDefault();
          onSelectTab('studio');
        }}
        className="whitespace-nowrap shrink-0 flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B8FF00]"
      >
        <span className="w-6 h-6 rounded-[4px] bg-[#B8FF00] text-[#080908] flex items-center justify-center">
          <Scissors className="w-3.5 h-3.5 stroke-[2.4]" aria-hidden="true" />
        </span>
        <span className="font-display text-xl tracking-wide text-zinc-100 leading-none">
          CLIPFORGE
        </span>
      </a>

      <nav
        className="flex items-center p-0.5 rounded-md border border-[#222622] bg-[#111311]"
        aria-label="Primary navigation"
      >
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`px-3 sm:px-4 py-1 text-xs font-medium rounded-[4px] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B8FF00] ${
                isActive
                  ? 'bg-[#1D211D] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center gap-2.5 shrink-0">
        {systemStatus && (
          <button
            type="button"
            onClick={onOpenDoctor}
            aria-label={allReady ? 'System Doctor: All systems ready' : 'System Doctor: Setup check'}
            title={
              allReady
                ? 'Open System Doctor (Python, FFmpeg, LLM ready)'
                : 'Open System Doctor to check environment'
            }
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#222622] bg-[#111311] hover:border-[#B8FF00]/60 text-[11px] font-mono-tabular text-zinc-300 hover:text-zinc-100 whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B8FF00]"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                allReady ? 'bg-[#3CE87A]' : 'bg-amber-400'
              }`}
              aria-hidden="true"
            />
            <span>{allReady ? 'All systems ready' : 'Setup check'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onNewDrop}
          className="px-3 sm:px-3.5 py-1.5 text-xs font-semibold rounded-[5px] bg-[#B8FF00] hover:bg-[#CCFF33] text-[#080908] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B8FF00]"
        >
          + New Drop
        </button>
      </div>
    </header>
  );
};
