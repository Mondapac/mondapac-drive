import { Linking } from 'react-native';

/** Opens the phone's dialler on the number the API gave for this Market. */
export function dial(number: string): void {
  const digits = number.replace(/[^0-9+*#]/g, '');
  if (digits) void Linking.openURL(`tel:${digits}`).catch(() => undefined);
}
