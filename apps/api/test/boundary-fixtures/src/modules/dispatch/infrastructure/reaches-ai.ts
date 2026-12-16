import { MODEL_PROVIDER } from '../../../platform/ai/model-provider';

// Breaks deterministic-paths-never-reach-ai: dispatch stays deterministic (Drive ADR-0002).
export const provider = MODEL_PROVIDER;
