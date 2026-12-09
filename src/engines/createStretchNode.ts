import SignalsmithStretch, { type SignalsmithStretchNode } from 'signalsmith-stretch';

/**
 * Instantiates a SignalsmithStretch AudioWorkletNode using the unminified static
 * worklet file in `public/worklets/SignalsmithStretch.js` (via `import.meta.env.BASE_URL`).
 * Avoids Vite/esbuild minification breaking inline Function.toString() Blob serialization.
 */
export async function createStretchNode(
  ctx: BaseAudioContext,
  options?: AudioWorkletNodeOptions,
): Promise<SignalsmithStretchNode> {
  const baseUrl = import.meta.env.BASE_URL || './';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const stretchFactory = SignalsmithStretch as typeof SignalsmithStretch & {
    moduleUrl?: string;
  };
  stretchFactory.moduleUrl = `${normalizedBase}worklets/SignalsmithStretch.js`;
  return stretchFactory(ctx, options);
}
