import { cornerstoneStreamingImageVolumeLoader, getWebWorkerManager, init as coreInit, registerImageLoader, volumeLoader } from '@cornerstonejs/core';
import * as tools from '@cornerstonejs/tools';
import dicomImageLoader from '@cornerstonejs/dicom-image-loader';
import * as dicomParser from 'dicom-parser';
import { LoadFn, retryingLoader } from './slice-retry';

let initPromise: Promise<void> | null = null;

/**
 * Starts Cornerstone3D once per window: core, tools and the DICOM image loader.
 *
 * The loader's own `init()` would create its decode worker through a bundler-specific URL that the
 * Angular builder does not emit, so the loaders are registered here and the worker is the one built
 * by `tools/build-assets.mjs` (`/workers/decode.js`, with its codecs under `/wasm/`).
 *
 * `authHeader` supplies a bearer token when the renderer is not inside Electron (there the main
 * process adds credentials to every API request, so no token ever reaches this window).
 */
export function initCornerstone(authHeader: () => string | null): Promise<void> {
  initPromise ??= (async () => {
    await coreInit();
    (dicomImageLoader as unknown as { external?: unknown }).external = { dicomParser };
    const maxWorkers = Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
    const options = {
      maxWebWorkers: maxWorkers,
      decodeConfig: { wasmBasePath: new URL('wasm/', document.baseURI).toString() },
      beforeSend: () => {
        const token = authHeader();
        return token ? { Authorization: `Bearer ${token}` } : undefined;
      },
    };
    dicomImageLoader.internal.setOptions(options as never);
    dicomImageLoader.wadors.register(options as never);
    dicomImageLoader.wadouri.register(options as never);
    // A throttled or briefly unreachable server must not leave holes in a stack or a reformatted volume.
    registerImageLoader('wadors', retryingLoader((dicomImageLoader.wadors as unknown as { loadImage: LoadFn<unknown> }).loadImage) as never);
    getWebWorkerManager().registerWorker(
      'dicomImageLoader',
      () => new Worker(new URL('workers/decode.js', document.baseURI), { type: 'module' }),
      { maxWorkerInstances: maxWorkers },
    );
    // Reformatted (MPR / 3D) views stream a volume from the same slice images the stacks use.
    volumeLoader.registerVolumeLoader('cornerstoneStreamingImageVolume', cornerstoneStreamingImageVolumeLoader as never);
    tools.init();
  })();
  return initPromise;
}
