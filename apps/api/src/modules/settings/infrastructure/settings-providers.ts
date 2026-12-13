import type { Provider } from '@nestjs/common';
import { MarketOverrides } from '../../../platform/market-config/market-overrides';
import { MarketOverridesRefresher } from '../../../platform/market-config/market-overrides.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { SETTING_CHANGES, SETTINGS_VIEW_PORT } from '../application/tokens';
import type { SettingChangeRepository } from '../application/ports';
import {
  PlatformMarketSettingsView,
  SettingChangeOverrideSource,
} from './platform-market-settings.view';
import { PrismaSettingChangeRepository } from './prisma-setting-change.repository';

/**
 * The implementations of the settings ports. Building the view also hands the platform's
 * refresher this module's store, so every process applies the approved changes.
 */
export const settingsProviders: Provider[] = [
  {
    provide: SETTING_CHANGES,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaSettingChangeRepository(prisma),
  },
  {
    provide: SETTINGS_VIEW_PORT,
    inject: [
      MarketRegistry,
      ServiceAreaDirectory,
      MarketOverrides,
      MarketOverridesRefresher,
      SETTING_CHANGES,
      UNIT_OF_WORK,
    ],
    useFactory: (
      markets: MarketRegistry,
      areas: ServiceAreaDirectory,
      overrides: MarketOverrides,
      refresher: MarketOverridesRefresher,
      changes: SettingChangeRepository,
      unitOfWork: UnitOfWork,
    ) => {
      refresher.useSource(new SettingChangeOverrideSource(changes, unitOfWork));
      return new PlatformMarketSettingsView(markets, areas, overrides, refresher);
    },
  },
];
