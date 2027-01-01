// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { ScanOverridesEditor } from './scanning-editor.tsx';

const SHOP = '0190a000-0000-7000-8000-0000000000e1';

afterEach(cleanup);

const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

describe('scan override editor', () => {
  it('sets one stage of an area and leaves the other to the wider rule', () => {
    const onChange = vi.fn();
    show(
      <ScanOverridesEditor
        kind="areas"
        value={{}}
        onChange={onChange}
        disabled={false}
        keys={['cbd']}
        nameOf={(key) => key}
      />,
    );
    fireEvent.change(screen.getByLabelText('Pickup, cbd'), { target: { value: 'required' } });
    expect(onChange).toHaveBeenCalledWith({ cbd: { pickup: 'required' } });
  });

  it('adds a merchant only once one is chosen', () => {
    const onChange = vi.fn();
    show(
      <ScanOverridesEditor
        kind="merchants"
        value={{}}
        onChange={onChange}
        disabled={false}
        keys={[SHOP]}
        nameOf={() => 'Butcher'}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add merchant rule' }));
    expect(screen.getByText('Choose a merchant first.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Merchant'), { target: { value: SHOP } });
    fireEvent.click(screen.getByRole('button', { name: 'Add merchant rule' }));
    expect(onChange).toHaveBeenCalledWith({ [SHOP]: {} });
  });
});
