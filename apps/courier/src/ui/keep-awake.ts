import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';

const TAG = 'courier-job';

/** Keeps the screen on while `active` and the calling screen is shown. */
export function useKeepAwakeWhile(active: boolean) {
  useEffect(() => {
    if (!active) return;
    void activateKeepAwakeAsync(TAG).catch(() => undefined);
    return () => {
      void Promise.resolve(deactivateKeepAwake(TAG)).catch(() => undefined);
    };
  }, [active]);
}
