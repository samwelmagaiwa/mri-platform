import { utilities as toolsUtils } from '@cornerstonejs/tools';
import { CINE_MODALITIES, isCineSeries } from './cineRules';
import { cineLoop } from './cineLoop';
import { createMnhCinePlayer } from './MnhCinePlayer';

/**
 * Cine in MNH Reading, started by the mode on entry; returns the function that undoes it on exit.
 *  - the MNH cine player (frame stepping, 1–60 FPS, loop) replaces OHIF's, for this mode only
 *    (mode-scope customizations are reset when the mode is left);
 *  - clips play with the player's loop setting;
 *  - the player opens by itself for cine modalities (OHIF's own rule, given the MNH list) and for
 *    multi-frame clips (a frame time and more than one frame), unless the reader closed it there.
 *    Other series open without it; the toolbar's Cine button and the C key still show it anywhere.
 */
export function startMnhCine(servicesManager) {
  const { customizationService, cineService, viewportGridService, displaySetService, cornerstoneViewportService } =
    servicesManager.services;

  customizationService.setCustomizations({
    cinePlayer: { $set: createMnhCinePlayer(servicesManager) },
    autoCineModalities: { $set: CINE_MODALITIES },
  });

  cineService.setServiceImplementation({
    playClip: (element, options) => toolsUtils.cine.playClip(element, { ...options, loop: cineLoop.enabled }),
  });

  const openForClips = () => {
    const viewportId = viewportGridService.getActiveViewportId();
    if (!viewportId || cineService.getState().isCineEnabled || cineService.isViewportCineClosed(viewportId)) {
      return;
    }
    const uids = viewportGridService.getDisplaySetsUIDsForViewport(viewportId) ?? [];
    if (uids.some(uid => isCineSeries(displaySetService.getDisplaySetByUID(uid)))) {
      cineService.setIsCineEnabled(true);
    }
  };

  const subscriptions = [
    viewportGridService.subscribe(viewportGridService.EVENTS.ACTIVE_VIEWPORT_ID_CHANGED, openForClips),
    cornerstoneViewportService.subscribe(cornerstoneViewportService.EVENTS.VIEWPORT_DATA_CHANGED, openForClips),
  ];

  return () => {
    subscriptions.forEach(subscription => subscription.unsubscribe());
    cineLoop.enabled = true;
    // Back to plain looping playback for the other modes.
    cineService.setServiceImplementation({
      playClip: (element, options) => toolsUtils.cine.playClip(element, options),
    });
  };
}
