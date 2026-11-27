import React from 'react';

export type ActiveTab = 'studio' | 'campaigns' | 'clips';

interface TopNavProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onNewDrop: () => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  onNewDrop,
}) => {
  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'studio', label: 'Studio' },
    { id: 'campaigns', label: 'Campaigns' },
    { id: 'clips', label: 'Clips' },
  ];

  return (
    <header className="h-14 border-b border-[#232738] bg-[#0B0C12] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-8 shrink-0">
      <a
        href="#studio"
        onClick={(e) => {
          e.preventDefault();
          onSelectTab('studio');
        }}
        className="font-display text-base sm:text-lg font-semibold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
      >
        <span className="w-2 h-2 rounded-full bg-indigo-500" aria-hidden="true" />
        <span>ClipForge</span>
      </a>

      <nav className="flex items-center gap-4 sm:gap-7" aria-label="Primary navigation">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-1 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${
                isActive ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-[18px] sm:-bottom-[17px] h-[2px] bg-indigo-500"
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0">
        <button
          type="button"
          onClick={onNewDrop}
          className="px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold rounded-md bg-zinc-100 hover:bg-white text-zinc-950 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
        >
          New Drop
        </button>
      </div>
    </header>
  );
};
