// Pull-to-refresh state that only reflects the customer's own pull. Tying the
// spinner to React Query's isRefetching showed it on its own whenever data
// refreshed quietly in the background (live updates, the timed checks, coming
// back to the app), which looked like the screen reloading by itself.
import { useState } from 'react';

export function usePullRefresh(run: () => Promise<unknown> | unknown) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    void Promise.resolve()
      .then(run)
      .catch(() => {})
      .finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
}
