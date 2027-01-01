import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type * as ReactModule from 'react';
import type * as ReactNative from 'react-native';
import { AccountScreen } from '../src/account/AccountScreen';
import { formatMoney } from '../src/domain/format';
import { createHttpIncentivesApi } from '../src/incentives/api';
import {
  areaName,
  conditions,
  deadlineLabel,
  progressLabel,
  ruleSentence,
  share,
  tierName,
  type Wording,
} from '../src/incentives/domain';
import { IncentivesScreen } from '../src/incentives/IncentivesScreen';
import type { CourierCampaign } from '../src/incentives/schemas';
import { HomeScreen } from '../src/screens/HomeScreen';
import { MARKETS } from './markets';
import { createHarness, renderWith } from './render';

// The shared map fake has no areas: this one adds them.
jest.mock('react-native-maps', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  const { View } = jest.requireActual<typeof ReactNative>('react-native');
  const MapView = React.forwardRef(
    (props: { children?: ReactModule.ReactNode }, ref: ReactModule.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({
        fitToCoordinates: jest.fn(),
        animateToRegion: jest.fn(),
      }));
      return React.createElement(View, { testID: 'live-map' }, props.children);
    },
  );
  return {
    __esModule: true,
    default: MapView,
    Marker: (props: { title?: string }) =>
      React.createElement(View, { testID: 'map-pin', accessibilityLabel: props.title }),
    Polygon: () => React.createElement(View, { testID: 'map-area' }),
    PROVIDER_GOOGLE: 'google',
  };
});

const campaign = (
  rule: CourierCampaign['rule'],
  over: Partial<CourierCampaign> = {},
): CourierCampaign => ({
  id: 'c',
  name: 'n',
  rule,
  areas: [],
  liveNow: true,
  schedule: {
    from: '2027-01-01',
    to: '2027-01-03',
    dailyFrom: null,
    dailyTo: null,
    weekdays: [],
  },
  progress: {
    count: 2,
    target: null,
    earned: { amount: '0', currency: 'AUD' },
    completed: false,
  },
  ...over,
});

// 1 January 2027 is a Friday.
const AUD: Wording = { locale: 'en-AU', currency: 'AUD', today: '2027-01-01' };
const JPY: Wording = { locale: 'ja-JP', currency: 'JPY', today: '2027-01-01' };

describe('incentive wording', () => {
  it("formats money with the currency's own digits", () => {
    expect(ruleSentence(campaign({ kind: 'peak', perDelivery: '200' }), AUD)).toBe(
      '$2.00 extra per delivery',
    );
    const yen = ruleSentence(campaign({ kind: 'peak', perDelivery: '200' }), JPY);
    expect(yen).toContain(formatMoney({ amount: '200', currency: 'JPY' }, 'ja-JP'));
    expect(yen).not.toMatch(/2\.00|200\./);
  });

  it('puts the area and the hours into a peak bonus and an hourly minimum', () => {
    const schedule = {
      ...campaign({ kind: 'peak', perDelivery: '1' }).schedule,
      dailyFrom: '17:00',
      dailyTo: '20:00',
    };
    expect(
      ruleSentence(
        campaign({ kind: 'peak', perDelivery: '200' }, { areas: ['city-centre'], schedule }),
        AUD,
      ),
    ).toBe('$2.00 extra per delivery in City Centre, 5 pm – 8 pm');
    expect(
      ruleSentence(
        campaign({ kind: 'guarantee', hourly: '2500', minDeliveries: 1 }, { schedule }),
        AUD,
      ),
    ).toBe('At least $25.00 an hour online, 5 pm – 8 pm');
  });

  it('writes challenges, streaks and the new driver bonus', () => {
    expect(ruleSentence(campaign({ kind: 'challenge', deliveries: 20, reward: '3000' }), AUD)).toBe(
      'Make 20 deliveries by Sunday: $30.00',
    );
    expect(
      ruleSentence(campaign({ kind: 'streak', days: 5, minPerDay: 3, reward: '3000' }), AUD),
    ).toBe('5 days in a row with 3+ deliveries: $30.00');
    expect(
      ruleSentence(
        campaign({ kind: 'referral', deliveries: 20, withinDays: 30, reward: '10000' }),
        AUD,
      ),
    ).toBe('New driver bonus: 20 deliveries within 30 days: $100.00');
  });

  it('lists the other conditions and the dates', () => {
    const lines = conditions(
      campaign(
        { kind: 'guarantee', hourly: '2500', minDeliveries: 2 },
        {
          areas: ['riverside'],
          schedule: {
            from: '2027-01-01',
            to: '2027-01-31',
            dailyFrom: null,
            dailyTo: null,
            weekdays: [6, 5],
          },
        },
      ),
      AUD,
    );
    expect(lines).toEqual([
      'Deliveries needed that day: 2',
      'Areas: Riverside',
      'Only on Fri, Sat',
      '1 January – 31 January',
    ]);
  });

  it('names the deadline, tiers, areas and progress', () => {
    expect(deadlineLabel('2027-01-01', AUD)).toBe('today');
    expect(deadlineLabel('2027-01-20', AUD)).toBe('20 January');
    expect(tierName('gold')).toBe('Gold');
    expect(tierName('platinum')).toBe('platinum');
    expect(areaName('city-centre')).toBe('City Centre');
    expect(share(30, 20)).toBe(1);
    expect(share(5, 20)).toBe(0.25);
    expect(progressLabel(campaign({ kind: 'peak', perDelivery: '1' }))).toBe(
      'Deliveries with this bonus: 2',
    );
  });

  it('calls the incentive courier routes', async () => {
    const call = jest.fn((_m: string, route: () => string): Promise<string> =>
      Promise.resolve(route()),
    );
    const api = createHttpIncentivesApi(call as never);
    await api.incentives();
    await api.demandMap();
    expect(call.mock.calls.map(([method, route]) => `${method} ${route()}`)).toEqual([
      'GET /incentives/courier/me',
      'GET /incentives/courier/demand',
    ]);
  });
});

describe.each(MARKETS)('incentives in $marketId', (settings) => {
  const amount = (minor: string) =>
    formatMoney({ amount: minor, currency: settings.currency }, settings.locale);

  it('shows the week, the tier and its progress, and each campaign', async () => {
    const harness = await createHarness({ settings });
    await renderWith(harness, <IncentivesScreen onBack={jest.fn()} />);
    await screen.findByTestId('incentives-tier');
    expect(await screen.findByText(amount('4050'))).toBeOnTheScreen();
    expect(screen.getByText('Silver level')).toBeOnTheScreen();
    expect(screen.getByText('96 deliveries completed in the last 28 days')).toBeOnTheScreen();
    expect(screen.getByText('54 more to reach Gold')).toBeOnTheScreen();
    expect(screen.getByTestId('incentives-tier-progress').props.accessibilityValue).toEqual({
      min: 0,
      max: 150,
      now: 96,
    });
    expect(screen.getByText('You can take new open shifts 60 minutes earlier.')).toBeOnTheScreen();
    expect(screen.getByText('12 of 20 deliveries')).toBeOnTheScreen();
    expect(screen.getByText(`Earned ${amount('600')}`)).toBeOnTheScreen();
    expect(screen.getAllByText('On now').length).toBe(3);
    expect(screen.getByText('Coming up')).toBeOnTheScreen();
  });

  it('lists the areas busiest first, with the map and where the levels come from', async () => {
    const harness = await createHarness({ settings });
    await renderWith(harness, <IncentivesScreen />);
    await fireEvent.press(await screen.findByTestId('incentives-tab-demand'));
    await screen.findByText('Bookings in the last 30 minutes');
    const rows = screen.getAllByTestId(/^demand-area-/).map((row) => String(row.props.testID));
    expect(rows).toEqual([
      'demand-area-city-centre',
      'demand-area-riverside',
      'demand-area-hillside',
      'demand-area-outer-district',
    ]);
    expect(screen.getByLabelText('City Centre: Busy, bonus now')).toBeOnTheScreen();
    // An area without a boundary is in the list only.
    expect(screen.getAllByTestId('map-area')).toHaveLength(3);
    expect(screen.getByLabelText('Bonus now: City Centre')).toBeOnTheScreen();
  });

  it('says calmly when incentives are not offered', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.incentives.setOffered(false);
    await renderWith(harness, <IncentivesScreen />);
    expect(
      await screen.findByText('Incentives are not offered in your area yet.'),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('incentives-tab-demand')).toBeNull();
  });

  it('is reached from home when offered, and from the account tab', async () => {
    const harness = await createHarness({ settings });
    const open = jest.fn();
    const home = await renderWith(
      harness,
      <HomeScreen
        onOpenJob={jest.fn()}
        onOpenEarnings={jest.fn()}
        onNeedLocation={jest.fn()}
        onOpenIncentives={open}
      />,
    );
    await fireEvent.press(await screen.findByTestId('home-incentives'));
    await home.unmount();
    await renderWith(harness, <AccountScreen onOpenIncentives={open} />);
    await fireEvent.press(await screen.findByTestId('account-incentives'));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  });
});
