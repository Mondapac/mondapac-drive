import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { secureStorage } from '../session/secure-storage';
import { ThemeChoiceContext } from '../ui/theme';
import { DEFAULT_PREFS, parsePrefs, type Prefs } from './prefs';

const KEY = 'courier.prefs.v1';

/** Where the preferences live: the keystore by default, tests pass one in memory. */
export interface PrefsStorage {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
}

const deviceStorage: PrefsStorage = {
  load: () => secureStorage.get(KEY),
  save: (value) => secureStorage.set(KEY, value),
};

export function memoryPrefsStorage(initial: Partial<Prefs> = {}): PrefsStorage {
  let value: string | null = JSON.stringify({ ...DEFAULT_PREFS, ...initial });
  return {
    load: () => Promise.resolve(value),
    save: (next) => {
      value = next;
      return Promise.resolve();
    },
  };
}

interface PrefsState {
  readonly prefs: Prefs;
  readonly update: (change: Partial<Prefs>) => void;
}

const PrefsContext = createContext<PrefsState | null>(null);

/**
 * Holds the courier's preferences for every screen. A second provider inside the first (the app
 * root wraps one around the theme, and AppProviders brings one for tests) adds nothing.
 */
export function PrefsProvider({
  storage,
  children,
}: {
  readonly storage?: PrefsStorage;
  readonly children: ReactNode;
}) {
  const outer = useContext(PrefsContext);
  if (outer) return <>{children}</>;
  return <OwnPrefs storage={storage ?? deviceStorage}>{children}</OwnPrefs>;
}

function OwnPrefs({
  storage,
  children,
}: {
  readonly storage: PrefsStorage;
  readonly children: ReactNode;
}) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  useEffect(() => {
    let active = true;
    void storage
      .load()
      .catch(() => null)
      .then((raw) => {
        if (active) setPrefs(parsePrefs(raw));
      });
    return () => {
      active = false;
    };
  }, [storage]);
  const update = useCallback(
    (change: Partial<Prefs>) =>
      setPrefs((current) => {
        const next = { ...current, ...change };
        void storage.save(JSON.stringify(next)).catch(() => undefined);
        return next;
      }),
    [storage],
  );
  const state = useMemo(() => ({ prefs, update }), [prefs, update]);
  return (
    <PrefsContext.Provider value={state}>
      <ThemeChoiceContext.Provider value={prefs.theme}>{children}</ThemeChoiceContext.Provider>
    </PrefsContext.Provider>
  );
}

/** The preferences, or the defaults outside a provider (a component tested on its own). */
export function usePrefs(): PrefsState {
  return useContext(PrefsContext) ?? { prefs: DEFAULT_PREFS, update: () => undefined };
}
