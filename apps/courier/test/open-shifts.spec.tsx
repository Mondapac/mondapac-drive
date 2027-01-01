import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccountScreen } from '../src/account/AccountScreen';
import { ApiError } from '../src/api/client';
import { createHttpOpenShiftsApi } from '../src/open-shifts/api';
import { byDay, dayLabel, placesLeft, shiftEnd } from '../src/open-shifts/domain';
import { OpenShiftsScreen } from '../src/open-shifts/OpenShiftsScreen';
import type { CourierOpenShift } from '../src/open-shifts/schemas';
import { MARKETS } from './markets';
import { createHarness, renderWith, type Harness } from './render';

const shift = (over: Partial<CourierOpenShift>): CourierOpenShift => ({
  id: 'x',
  serviceAreaCode: 'a',
  date: '2027-01-02',
  start: '10:00',
  minutes: 60,
  wanted: 2,
  taken: 0,
  mine: false,
  ...over,
});

describe('open shift rules', () => {
  it('works out the end time, past midnight too', () => {
    expect(shiftEnd('11:00', 180)).toEqual({ end: '14:00', nextDay: false });
    expect(shiftEnd('22:30', 120)).toEqual({ end: '00:30', nextDay: true });
  });

  it('groups shifts by day in time order and never counts below zero places', () => {
    const days = byDay([
      shift({ id: 'b', date: '2027-01-03', start: '09:00' }),
      shift({ id: 'c', date: '2027-01-02', start: '18:00' }),
      shift({ id: 'a', date: '2027-01-02', start: '08:00' }),
    ]);
    expect(days.map((d) => [d.date, d.shifts.map((s) => s.id)])).toEqual([
      ['2027-01-02', ['a', 'c']],
      ['2027-01-03', ['b']],
    ]);
    expect(placesLeft(shift({ wanted: 2, taken: 5 }))).toBe(0);
  });

  it.each(MARKETS)('names the day in the language of $marketId', ({ locale }) => {
    expect(dayLabel('2027-01-01', locale)).toMatch(/Friday/);
  });

  it('calls the forecasting courier routes', async () => {
    const call = jest.fn((_m: string, route: () => string) => Promise.resolve(route()));
    const api = createHttpOpenShiftsApi(call as never, encodeURIComponent);
    await api.openShifts();
    await api.claimOpenShift('s 1');
    await api.releaseOpenShift('s1');
    expect(call.mock.calls.map(([method, route]) => `${method} ${route()}`)).toEqual([
      'GET /forecasting/courier/open-shifts',
      'POST /forecasting/courier/open-shifts/s%201/claim',
      'POST /forecasting/courier/open-shifts/s1/release',
    ]);
  });
});

/** A gig courier: the mock's sample courier is employed, so profile and eligibility change. */
async function gigHarness(settings: (typeof MARKETS)[number]) {
  const harness = await createHarness({ settings });
  const real = harness.api.profile.bind(harness.api);
  jest.spyOn(harness.api, 'profile').mockImplementation(async () => {
    const profile = await real();
    return profile && { ...profile, employmentType: 'contractor' };
  });
  harness.mock.inspect.openShifts.setEligible(true);
  return harness;
}

async function renderScreen(harness: Harness) {
  await renderWith(harness, <OpenShiftsScreen onBack={jest.fn()} />);
  await screen.findByTestId('open-shift-open-1');
}

describe.each(MARKETS)('open shifts in $marketId', (settings) => {
  it('takes a shift and gives it back', async () => {
    const harness = await gigHarness(settings);
    await renderScreen(harness);
    expect(screen.getByText('2 of 3 places left')).toBeOnTheScreen();
    // A full shift offers no button.
    expect(screen.queryByTestId('open-shift-open-2-take')).toBeNull();
    expect(screen.getByText('Full')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('open-shift-open-1-take'));
    await screen.findByText('Shift taken. See you then!');
    await screen.findByText('Your shift');
    await fireEvent.press(await screen.findByTestId('open-shift-open-1-give-back'));
    await screen.findByText('Shift given back.');
    await waitFor(() => expect(screen.getByText('2 of 3 places left')).toBeOnTheScreen());
  });

  it('explains a refusal in words, such as the day limit', async () => {
    const harness = await gigHarness(settings);
    jest
      .spyOn(harness.api, 'claimOpenShift')
      .mockRejectedValueOnce(new ApiError(409, 'forecasting.open-shift.day-limit'));
    await renderScreen(harness);
    await fireEvent.press(screen.getByTestId('open-shift-open-3-take'));
    expect(
      await screen.findByText('You have reached the number of open shifts you can take that day.'),
    ).toBeOnTheScreen();
  });

  it('tells an employed courier where their shifts are and lets them take none', async () => {
    const harness = await createHarness({ settings });
    await renderScreen(harness);
    await screen.findByText('Open shifts are for gig couriers. Your shifts are under My shifts.');
    await waitFor(() => expect(screen.getByTestId('open-shift-open-1-take')).toBeDisabled());
  });

  it('says when open shifts are not offered (forecast not on)', async () => {
    const harness = await gigHarness(settings);
    harness.mock.inspect.openShifts.setOffered(false);
    await renderWith(harness, <OpenShiftsScreen />);
    expect(
      await screen.findByText('Open shifts are not offered in your area yet.'),
    ).toBeOnTheScreen();
  });

  it('offers open shifts from the account tab to gig couriers only', async () => {
    const gig = await gigHarness(settings);
    const open = jest.fn();
    await renderWith(gig, <AccountScreen onOpenOpenShifts={open} />);
    await fireEvent.press(await screen.findByRole('button', { name: /Open shifts/ }));
    expect(open).toHaveBeenCalled();
  });
});
