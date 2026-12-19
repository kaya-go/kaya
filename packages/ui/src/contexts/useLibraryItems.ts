/**
 * What the library holds: opening its storage, and the items and counts the
 * panel shows, read again by `refresh` after every change.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryItemMeta, LibraryStats } from '@kaya/game-library';
import {
  computeLibraryStats,
  getLibraryStorage,
  initializeLibraryStorage,
  LibraryVersionError,
} from '@kaya/game-library';
import type { LibraryOpenIssue } from './library-types';

export function useLibraryItems() {
  const [isInitialized, setIsInitialized] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [items, setItems] = useState<LibraryItemMeta[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [openIssue, setOpenIssue] = useState<LibraryOpenIssue | null>(null);

  const reportFailure = useCallback((err: unknown, fallback: string) => {
    if (err instanceof LibraryVersionError) setOpenIssue('newerVersion');
    else setError(err instanceof Error ? err.message : fallback);
  }, []);

  // Initialize storage. Legacy KA in `contents` migrates on save.
  useEffect(() => {
    const init = async () => {
      try {
        await initializeLibraryStorage({ onBlocked: () => setOpenIssue('blocked') });
        setIsInitialized(true);
        setOpenIssue(null);
        setError(null);
      } catch (err) {
        setOpenIssue(null);
        reportFailure(err, 'Failed to initialize library');
      } finally {
        setIsLoading(false);
      }
    };
    void init();
  }, [reportFailure]);

  const latestRefresh = useRef(0);

  // Storage waits for its own initialization, so a refresh may start before the
  // library has opened. It used to return early then, from callbacks created
  // before `isInitialized` was set: a ZIP imported at startup was stored but
  // never listed. Only the latest refresh applies what it read, so an earlier
  // one that resolves later (the startup read, in the middle of that import)
  // cannot put an older library back.
  const refresh = useCallback(async () => {
    const id = ++latestRefresh.current;
    setIsLoading(true);
    try {
      const allItems = await getLibraryStorage().getAllItems();
      if (id !== latestRefresh.current) return;
      setItems(allItems);
      // Counted from the same read, so the footer always matches the tree.
      setStats(computeLibraryStats(allItems));
      setError(null);
    } catch (err) {
      if (id !== latestRefresh.current) return;
      reportFailure(err, 'Failed to load library');
    } finally {
      if (id === latestRefresh.current) setIsLoading(false);
    }
  }, [reportFailure]);

  useEffect(() => {
    if (isInitialized) {
      refresh();
    }
  }, [isInitialized, refresh]);

  // Apply an edit before storage returns. Bump the refresh token first, so a
  // read that started earlier cannot write the old list back over this one.
  const patchItems = useCallback((patch: (items: LibraryItemMeta[]) => LibraryItemMeta[]) => {
    latestRefresh.current += 1;
    setItems(prev => patch(prev));
  }, []);

  return {
    isInitialized,
    isLoading,
    items,
    stats,
    error,
    openIssue,
    setError,
    refresh,
    patchItems,
  };
}
