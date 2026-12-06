import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@mondapac-drive/ui', '@mondapac-drive/panel-server'],
  poweredByHeader: false,
  // `next dev` writes an AGENTS.md into the app folder; the repository keeps its agent rules elsewhere.
  agentRules: false,
};

export default config;
