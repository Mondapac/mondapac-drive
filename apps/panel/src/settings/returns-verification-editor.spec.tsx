// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import {
  CategoriesEditor,
  MethodsEditor,
  ReturnTypesEditor,
  categoriesFrom,
  returnTypesFrom,
  sortedMethods,
  sortedRows,
} from './returns-verification-editor.tsx';

afterEach(cleanup);

const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

describe('returns and ID check editors', () => {
  it('reads malformed rows as safe defaults and sorts keys', () => {
    expect(returnTypesFrom({ a: { enabled: 'yes', fee: '9' } })).toEqual({
      a: { enabled: false, fee: 0 },
    });
    expect(categoriesFrom({ b: { idRequired: true, minimumAge: 18 } })).toEqual({
      b: { idRequired: true, minimumAge: 18 },
    });
    expect(Object.keys(sortedRows({ z: 1, a: 2 }))).toEqual(['a', 'z']);
    expect(sortedMethods(['visual', 'id-photo'])).toEqual(['id-photo', 'visual']);
  });

  it('changes a return fee in minor units', () => {
    const onChange = vi.fn();
    show(
      <ReturnTypesEditor
        value={{ 'customer-return': { enabled: true, fee: 900 } }}
        onChange={onChange}
        disabled={false}
        currency="AUD"
      />,
    );
    fireEvent.change(screen.getByLabelText('customer-return fee (AUD)'), {
      target: { value: '12.50' },
    });
    expect(onChange).toHaveBeenCalledWith({ 'customer-return': { enabled: true, fee: 1250 } });
  });

  it('refuses a bad category code and adds a good one', () => {
    const onChange = vi.fn();
    show(<CategoriesEditor value={{}} onChange={onChange} disabled={false} />);
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Bad Code' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'tobacco' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onChange).toHaveBeenCalledWith({ tobacco: { idRequired: true, minimumAge: 18 } });
  });

  it('keeps at least one method', () => {
    const onChange = vi.fn();
    show(<MethodsEditor value={['visual']} onChange={onChange} disabled={false} />);
    fireEvent.click(screen.getByLabelText('Visual check only (no document)'));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Scan the ID'));
    expect(onChange).toHaveBeenCalledWith(['id-scan', 'visual']);
  });
});
