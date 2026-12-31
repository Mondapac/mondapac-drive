import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { ApiError, type CourierApi } from './api/client';
import type { CourierSession, CourierSettings, SignInInput } from './api/schemas';
import type { Clock } from './platform/clock/clock';
import {
  clearSession as clearStoredSession,
  loadSession as loadStoredSession,
  saveSession as saveStoredSession,
} from './session/session-store';
import {
  locationAccess,
  startTracking,
  stopTracking,
  type LocationAccess,
} from './location/tracking';
import { setOnlineFlag } from './session/session-store';
import {
  createOutbox,
  type Outbox,
  type OutboxSnapshot,
  type OutboxStorage,
} from './outbox/outbox';
import { deviceOutboxStorage, purgeOutboxPhotos } from './outbox/outbox-store';
import { PrefsProvider, type PrefsStorage } from './prefs/PrefsProvider';

/** Background location while online; tests pass a fake. */
export interface Tracking {
  access(): Promise<LocationAccess>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

const deviceTracking: Tracking = {
  access: locationAccess,
  start: async () => {
    await setOnlineFlag(true);
    await startTracking();
  },
  // Updates stop first, so that nothing is sent once the courier is offline.
  stop: async () => {
    await stopTracking();
    await setOnlineFlag(false);
  },
};

interface AppServices {
  readonly api: CourierApi;
  readonly clock: Clock;
  readonly tracking: Tracking;
  readonly outbox: Outbox;
}

interface SessionState {
  readonly ready: boolean;
  readonly session: CourierSession | null;
  readonly signIn: (input: SignInInput) => Promise<void>;
  readonly signOut: () => Promise<void>;
}

/** Where the session is kept; the default is the secure store, tests pass a fake. */
export interface SessionStorage {
  load(): Promise<CourierSession | null>;
  save(session: CourierSession): Promise<void>;
  clear(): Promise<void>;
}

const secureSessionStorage: SessionStorage = {
  load: loadStoredSession,
  save: saveStoredSession,
  clear: clearStoredSession,
};

const ServicesContext = createContext<AppServices | null>(null);
const SessionContext = createContext<SessionState | null>(null);

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // A rejected session is final; anything else is tried once more.
        retry: (failures, error) =>
          !(error instanceof ApiError && error.status === 401) && failures < 1,
        staleTime: 5_000,
      },
      mutations: { retry: false },
    },
  });
}

interface Props {
  readonly api: CourierApi;
  readonly clock: Clock;
  readonly queryClient: QueryClient;
  readonly storage?: SessionStorage;
  readonly tracking?: Tracking;
  /** Where job updates wait for signal; the keystore by default, tests pass one in memory. */
  readonly outboxStorage?: OutboxStorage;
  /** The courier's app preferences; the keystore by default, tests pass one in memory. */
  readonly prefsStorage?: PrefsStorage;
  readonly children: ReactNode;
}

export function AppProviders({
  api,
  clock,
  queryClient,
  storage,
  tracking,
  outboxStorage,
  prefsStorage,
  children,
}: Props) {
  const store = storage ?? secureSessionStorage;
  const location = tracking ?? deviceTracking;
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<CourierSession | null>(null);
  // The outbox calls sign-out when the server rejects the session; sign-out is defined below.
  const signOutRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const [outbox] = useState(() =>
    createOutbox({
      api,
      clock,
      storage: outboxStorage ?? deviceOutboxStorage,
      onSessionRejected: () => void signOutRef.current(),
    }),
  );

  useEffect(() => {
    let active = true;
    void store
      .load()
      .catch(() => null)
      .then(async (loaded) => {
        // Updates left waiting by the last run belong to this session only.
        if (loaded) {
          await outbox.restore();
          if (outbox.snapshot().entries.length === 0) purgeOutboxPhotos();
        } else await outbox.clear().then(purgeOutboxPhotos, () => undefined);
        if (!active) return;
        setSession(loaded);
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, [store, outbox]);

  const signIn = useCallback(
    async (input: SignInInput) => {
      const created = await api.signIn(input);
      await store.save(created);
      setSession(created);
    },
    [api, store],
  );

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const signingOut = useRef<Promise<void> | null>(null);
  const signOut = useCallback(() => {
    // One sign-out at a time: every screen's 401 lands here at once, and a screen still showing
    // after the session is gone would otherwise sign out again on each refetch.
    signingOut.current ??= (async () => {
      await location.stop().catch(() => undefined);
      await api.signOut().catch(() => undefined);
      // Waiting updates and their photos go with the session (security review L2).
      await outbox.clear().catch(() => undefined);
      await store.clear();
      queryClient.clear();
      sessionRef.current = null;
      setSession(null);
    })().finally(() => {
      signingOut.current = null;
    });
    return signingOut.current;
  }, [api, store, queryClient, location, outbox]);
  signOutRef.current = signOut;

  useOutboxSender(outbox, clock, session !== null, queryClient);

  // A session the server rejects signs the courier out (and stops tracking) wherever it shows.
  useEffect(() => {
    // A refused sign-in (credentials.invalid) is not a rejected session.
    const rejected = (error: unknown) =>
      error instanceof ApiError && error.status === 401 && error.code !== 'credentials.invalid';
    const onEvent = (event: { type: string; action?: { type: string; error?: unknown } }) => {
      if (
        event.type === 'updated' &&
        event.action?.type === 'error' &&
        rejected(event.action.error) &&
        // Once signed out, a screen still on its way out has nothing left to sign out.
        !(readyRef.current && sessionRef.current === null)
      ) {
        void signOut();
      }
    };
    const unsubscribeQueries = queryClient.getQueryCache().subscribe(onEvent);
    const unsubscribeMutations = queryClient.getMutationCache().subscribe(onEvent);
    return () => {
      unsubscribeQueries();
      unsubscribeMutations();
    };
  }, [queryClient, signOut]);

  const services = useMemo(
    () => ({ api, clock, tracking: location, outbox }),
    [api, clock, location, outbox],
  );
  const sessionState = useMemo(
    () => ({ ready, session, signIn, signOut }),
    [ready, session, signIn, signOut],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ServicesContext.Provider value={services}>
        <SessionContext.Provider value={sessionState}>
          <PrefsProvider {...(prefsStorage ? { storage: prefsStorage } : {})}>
            {children}
          </PrefsProvider>
        </SessionContext.Provider>
      </ServicesContext.Provider>
    </QueryClientProvider>
  );
}

export function useServices(): AppServices {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('useServices outside AppProviders');
  return services;
}

export function useSession(): SessionState {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession outside AppProviders');
  return session;
}

export const queryKeys = {
  settings: ['settings'] as const,
  status: ['status'] as const,
  offer: ['offer'] as const,
  route: ['route'] as const,
  job: (id: string) => ['job', id] as const,
  assignment: (id: string) => ['assignment', id] as const,
  earnings: ['earnings'] as const,
  profile: ['profile'] as const,
  onboardingRules: ['onboarding-rules'] as const,
  referral: ['referral'] as const,
  balance: ['balance'] as const,
  shiftPlan: ['shift-plan'] as const,
  messages: ['messages'] as const,
  seenMessage: ['seen-message'] as const,
};

/** The courier's Market settings (currency, cold-chain limits, support phone) from the API. */
export function useSettings(): CourierSettings | undefined {
  const { api } = useServices();
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => api.settings(),
    staleTime: 60 * 60 * 1000,
  }).data;
}

/**
 * Sends waiting job updates: at start, when the app comes back to the foreground, and on a
 * backoff timer while anything waits. Each update that reaches the server refreshes its job.
 */
function useOutboxSender(
  outbox: Outbox,
  clock: Clock,
  signedIn: boolean,
  queryClient: QueryClient,
): void {
  const { entries, retryAt } = useOutboxSnapshotOf(outbox);
  const waiting = entries.length;
  const previous = useRef(entries);

  // A delivery whose updates all went through is fetched again, so its screen shows the server.
  useEffect(() => {
    const before = new Set(previous.current.map((entry) => entry.deliveryId));
    previous.current = entries;
    const still = new Set(entries.map((entry) => entry.deliveryId));
    for (const deliveryId of before) {
      if (!still.has(deliveryId)) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.job(deliveryId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.status });
        void queryClient.invalidateQueries({ queryKey: queryKeys.earnings });
      }
    }
  }, [entries, queryClient]);

  useEffect(() => {
    if (!signedIn || waiting === 0) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void outbox.drain();
    });
    return () => subscription.remove();
  }, [outbox, signedIn, waiting]);

  useEffect(() => {
    if (!signedIn || waiting === 0 || retryAt === null) return;
    const timer = setTimeout(() => void outbox.drain(), Math.max(retryAt - clock.now(), 0));
    return () => clearTimeout(timer);
  }, [outbox, clock, signedIn, waiting, retryAt]);
}

function useOutboxSnapshotOf(outbox: Outbox): OutboxSnapshot {
  return useSyncExternalStore(outbox.subscribe, outbox.snapshot, outbox.snapshot);
}

/** What waits to be sent, and what the server refused, for the banners and the job screen. */
export function useOutbox(): OutboxSnapshot & { readonly outbox: Outbox } {
  const { outbox } = useServices();
  return { ...useOutboxSnapshotOf(outbox), outbox };
}
