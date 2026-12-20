import type { StoredDesignInputs } from './types.js';

type Configuration = Pick<StoredDesignInputs, 'wireCombination' | 'layerPitchOverridesMm' | 'windingPackingFactor' | 'fluxTriggerT' | 'fluxCapT'>;
export function serializeWindingConfiguration(inputs: StoredDesignInputs): string {
  return JSON.stringify({wireCombination:inputs.wireCombination ?? null,layerPitchOverridesMm:inputs.layerPitchOverridesMm ?? null,windingPackingFactor:inputs.windingPackingFactor ?? null,fluxTriggerT:inputs.fluxTriggerT ?? null,fluxCapT:inputs.fluxCapT ?? null});
}
export function parseWindingConfiguration(value: unknown): Configuration {
  const data = (typeof value === 'string' ? JSON.parse(value) : value) as Configuration | null;
  return {wireCombination:data?.wireCombination ?? null,layerPitchOverridesMm:data?.layerPitchOverridesMm ?? null,windingPackingFactor:data?.windingPackingFactor ?? null,fluxTriggerT:data?.fluxTriggerT ?? null,fluxCapT:data?.fluxCapT ?? null};
}
