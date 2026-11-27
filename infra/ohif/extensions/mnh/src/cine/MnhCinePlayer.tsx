import React, { useEffect, useRef, useState } from 'react';
import { utilities as csUtils } from '@cornerstonejs/core';
import { utilities as toolsUtils } from '@cornerstonejs/tools';
import { CinePlayer as OhifCinePlayer } from '@ohif/ui-next';
import { clampFps, MAX_FPS, MIN_FPS } from './cineRules';
import { cineLoop } from './cineLoop';
import { CINE_CSS } from './cineStyles';

const CLIP_STOPPED = toolsUtils.cine.Events.CLIP_STOPPED;

/**
 * The MNH cine player, shown on each viewport while cine is on: play/pause, previous/next frame,
 * frame rate 1–60 (slider and number), loop on/off and close. It takes OHIF's cine-player props
 * (OHIF keeps the play state and frame rate per viewport); 4D (dynamic volume) series keep OHIF's
 * own player, which also steps through time points.
 */
export function createMnhCinePlayer(servicesManager) {
  const { cornerstoneViewportService, cineService } = servicesManager.services;

  function MnhCinePlayer(props) {
    const { isPlaying, frameRate, onPlayPauseChange, onFrameRateChange, onClose, dynamicInfo } = props;
    const rootRef = useRef(null);
    const [loop, setLoop] = useState(cineLoop.enabled);
    // OHIF passes the series' starting rate and keeps later changes itself, so the shown value is local.
    const [fps, setFps] = useState(() => clampFps(frameRate));

    // OHIF renders the player beside its viewport's element (in the same wrapper), not inside it:
    // the viewport is the one in the nearest enclosing element that holds one.
    const viewportOf = () => {
      for (let node = rootRef.current?.parentElement; node; node = node.parentElement) {
        const id = node.querySelector('[data-viewportid]')?.getAttribute('data-viewportid');
        if (id) {
          return cornerstoneViewportService.getCornerstoneViewport(id);
        }
      }
      return null;
    };

    // A new series brings its own rate, which can be above the range: then it plays at the
    // fastest the player offers.
    useEffect(() => {
      const next = clampFps(frameRate);
      setFps(next);
      if (frameRate !== undefined && next !== frameRate) {
        onFrameRateChange(next);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [frameRate]);

    const changeFps = value => {
      const next = clampFps(value);
      setFps(next);
      onFrameRateChange(next);
    };

    // Without loop the clip stops on its last frame: show it as paused.
    useEffect(() => {
      const element = viewportOf()?.element;
      if (!element) {
        return undefined;
      }
      const onStopped = () => onPlayPauseChange(false);
      element.addEventListener(CLIP_STOPPED, onStopped);
      return () => element.removeEventListener(CLIP_STOPPED, onStopped);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [onPlayPauseChange]);

    if (dynamicInfo) {
      return <OhifCinePlayer {...props} />;
    }

    const step = delta => {
      const viewport = viewportOf();
      if (!viewport) {
        return;
      }
      if (isPlaying) {
        onPlayPauseChange(false);
      }
      csUtils.scroll(viewport, { delta, loop: true });
    };

    const toggleLoop = () => {
      cineLoop.enabled = !loop;
      setLoop(cineLoop.enabled);
      // Restart a playing clip so the new setting applies now.
      const viewport = viewportOf();
      if (isPlaying && viewport) {
        cineService.playClip(viewport.element, { framesPerSecond: fps, viewportId: viewport.id });
      }
    };

    return (
      <div ref={rootRef} className="mnh-cine" onMouseDown={event => event.stopPropagation()}>
        <style>{CINE_CSS}</style>
        <button type="button" className="mnh-cine__btn" onClick={() => step(-1)} title="Previous frame" aria-label="Previous frame" data-cy="cine-player-previous">
          ⏮
        </button>
        <button
          type="button"
          className="mnh-cine__btn mnh-cine__play"
          onClick={() => onPlayPauseChange(!isPlaying)}
          title={isPlaying ? 'Pause' : 'Play'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          data-cy="cine-player-play-pause"
        >
          {isPlaying ? '⏸' : '▶'}
        </button>
        <button type="button" className="mnh-cine__btn" onClick={() => step(1)} title="Next frame" aria-label="Next frame" data-cy="cine-player-next">
          ⏭
        </button>
        <label className="mnh-cine__fps" title="Frames per second">
          <input
            type="range"
            min={MIN_FPS}
            max={MAX_FPS}
            step={1}
            value={fps}
            aria-label="Frames per second"
            onChange={event => changeFps(event.target.value)}
          />
          <input
            type="number"
            min={MIN_FPS}
            max={MAX_FPS}
            value={fps}
            aria-label="Frames per second value"
            onChange={event => changeFps(event.target.value)}
          />
          <span>FPS</span>
        </label>
        <button
          type="button"
          className={`mnh-cine__btn mnh-cine__loop${loop ? ' is-on' : ''}`}
          onClick={toggleLoop}
          aria-pressed={loop}
          title={loop ? 'Loop on: the clip repeats' : 'Loop off: the clip stops at the last frame'}
          aria-label="Loop"
          data-cy="cine-player-loop"
        >
          ⟲
        </button>
        <button type="button" className="mnh-cine__btn" onClick={onClose} title="Close cine" aria-label="Close cine" data-cy="cine-player-close">
          ✕
        </button>
      </div>
    );
  }

  return MnhCinePlayer;
}
