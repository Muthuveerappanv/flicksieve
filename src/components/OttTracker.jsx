import React, { useMemo, useState } from 'react';
import { Calendar, Clock, Flame, Sparkles } from 'lucide-react';
import { showIdentityKey } from '../domain/sieve.js';
import TimelinePanel from './discover/TimelinePanel.jsx';
import AtHomePanel from './discover/AtHomePanel.jsx';
import WeeklyPanel from './discover/WeeklyPanel.jsx';
import SieveIndia from './SieveIndia.jsx';

const TABS = [
  { id: 'timeline', label: 'Timeline', icon: Calendar },
  { id: 'athome', label: 'At Home', icon: Flame },
  { id: 'weekly', label: 'Weekly', icon: Clock },
  { id: 'india', label: 'India', icon: Sparkles },
];

/**
 * Unified Discover surface: Timeline · At Home · Weekly · India.
 * Keeps all 4 panels mounted so switching sub-tabs never discards expensive
 * 15–30s scrape results.
 */
export default function OttTracker({
  shows = [],
  activeMediaType,
  mediaType = 'movie',
  onImportShows,
  onImportNewShows,
  watchlist = [],
  onToggleWatchlist,
  onJumpToAdd,
}) {
  const [activeSubTab, setActiveSubTab] = useState('timeline');
  const effectiveMediaType = activeMediaType || mediaType || 'movie';
  const handleImportShows = onImportShows || onImportNewShows;

  const existingKeys = useMemo(
    () => new Set((shows || []).map(showIdentityKey).filter(Boolean)),
    [shows]
  );

  const watchlistKeys = useMemo(
    () => new Set((watchlist || []).map(showIdentityKey).filter(Boolean)),
    [watchlist]
  );

  return (
    <div className="tracker-container">
      <div className="discover-tabs" role="tablist" aria-label="Discover sources">
        {TABS.map(({ id, label, icon: Icon }) => {
          const isActive = activeSubTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`discover-tabpanel-${id}`}
              id={`discover-tab-${id}`}
              className={`discover-tab ${isActive ? 'active' : ''}`}
              onClick={() => setActiveSubTab(id)}
            >
              <Icon size={15} />
              {label}
            </button>
          );
        })}
      </div>

      <div className="discover-panel">
        <div
          id="discover-tabpanel-timeline"
          role="tabpanel"
          aria-labelledby="discover-tab-timeline"
          hidden={activeSubTab !== 'timeline'}
          style={{ display: activeSubTab === 'timeline' ? 'block' : 'none' }}
        >
          <TimelinePanel
            shows={shows}
            mediaType={effectiveMediaType}
            watchlist={watchlist}
            watchlistKeys={watchlistKeys}
            onToggleWatchlist={onToggleWatchlist}
            onJumpToAdd={onJumpToAdd}
          />
        </div>

        <div
          id="discover-tabpanel-athome"
          role="tabpanel"
          aria-labelledby="discover-tab-athome"
          hidden={activeSubTab !== 'athome'}
          style={{ display: activeSubTab === 'athome' ? 'block' : 'none' }}
        >
          <AtHomePanel
            existingKeys={existingKeys}
            watchlistKeys={watchlistKeys}
            mediaType={effectiveMediaType}
            onImportNewShows={handleImportShows}
            onToggleWatchlist={onToggleWatchlist}
            watchlist={watchlist}
          />
        </div>

        <div
          id="discover-tabpanel-weekly"
          role="tabpanel"
          aria-labelledby="discover-tab-weekly"
          hidden={activeSubTab !== 'weekly'}
          style={{ display: activeSubTab === 'weekly' ? 'block' : 'none' }}
        >
          <WeeklyPanel
            existingKeys={existingKeys}
            watchlistKeys={watchlistKeys}
            mediaType={effectiveMediaType}
            onImportNewShows={handleImportShows}
            onToggleWatchlist={onToggleWatchlist}
            watchlist={watchlist}
          />
        </div>

        <div
          id="discover-tabpanel-india"
          role="tabpanel"
          aria-labelledby="discover-tab-india"
          hidden={activeSubTab !== 'india'}
          style={{ display: activeSubTab === 'india' ? 'block' : 'none' }}
        >
          <SieveIndia
            shows={shows}
            existingKeys={existingKeys}
            watchlistKeys={watchlistKeys}
            mediaType={effectiveMediaType}
            onImportNewShows={handleImportShows}
            onToggleWatchlist={onToggleWatchlist}
            watchlist={watchlist}
          />
        </div>
      </div>
    </div>
  );
}
