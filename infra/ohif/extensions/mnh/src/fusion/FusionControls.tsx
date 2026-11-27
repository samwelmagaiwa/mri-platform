import React, { useCallback, useEffect, useState } from 'react';
import { utilities as csUtils } from '@cornerstonejs/core';
import { getViewportAdapter } from '@ohif/extension-cornerstone';
import {
  FUSION_COLORMAPS,
  applyOpacityLevel,
  fusionLayer,
  opacityLevel,
  opacityShape,
  opacityToSlider,
  sliderToOpacity,
} from './fusionRules';
import { FUSION_CSS } from './fusionStyles';

/** The fused (top) layer of a viewport: its display set, and the volume it is drawn from. */
export function findFusedLayer(services, viewportId) {
  const { viewportGridService, displaySetService, cornerstoneViewportService } = services;
  const uids = viewportGridService.getDisplaySetsUIDsForViewport(viewportId) ?? [];
  const layer = fusionLayer(uids.map(uid => displaySetService.getDisplaySetByUID(uid)));
  if (!layer) {
    return null;
  }
  const viewport = cornerstoneViewportService.getCornerstoneViewport(viewportId);
  const actor = viewport?.getActors?.().find(a => String(a.referencedId).includes(layer.displaySetInstanceUID));
  return { layer, viewport, volumeId: actor?.referencedId ?? null };
}

/**
 * Fusion controls for one viewport (OHIF renders it in the viewport's top-middle corner): the fused
 * layer's colormap and opacity, applied live to that layer only. The CT underneath and the other
 * viewports are untouched. Shown only on viewports with two image layers (see the evaluator).
 */
export function createFusionControls(servicesManager) {
  const { services } = servicesManager;

  function FusionControls({ viewportId }) {
    const [version, setVersion] = useState(0);
    const [colormap, setColormap] = useState(null);
    const [position, setPosition] = useState(1); // slider, 0–1
    const [shape, setShape] = useState(null);

    // Re-read when the viewport's data changes (layers load after the controls first render).
    useEffect(() => {
      const { cornerstoneViewportService } = services;
      const subscription = cornerstoneViewportService.subscribe(
        cornerstoneViewportService.EVENTS.VIEWPORT_DATA_CHANGED,
        () => setVersion(v => v + 1)
      );
      return () => subscription.unsubscribe();
    }, []);

    const fused = findFusedLayer(services, viewportId);
    const volumeId = fused?.volumeId;
    let gamma = 1;
    try {
      gamma = fused?.viewport ? getViewportAdapter(fused.viewport).getOpacityGamma() : 1;
    } catch {
      gamma = 1;
    }

    useEffect(() => {
      if (!fused?.viewport || !volumeId) {
        return;
      }
      try {
        const current = fused.viewport.getProperties(volumeId)?.colormap;
        setColormap(current?.name ?? null);
        setPosition(opacityToSlider(opacityLevel(current?.opacity), gamma));
        setShape(opacityShape(current?.opacity));
      } catch {
        // The layer is not ready yet; the next data change re-reads it.
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [volumeId, version]);

    const apply = useCallback(
      (name, nextPosition) => {
        if (!fused?.viewport || !volumeId) {
          return;
        }
        const opacity = applyOpacityLevel(shape, sliderToOpacity(nextPosition, gamma));
        fused.viewport.setProperties({ colormap: { name, opacity } }, volumeId);
        fused.viewport.render();
      },
      [fused, volumeId, shape, gamma]
    );

    if (!fused || !volumeId) {
      return null;
    }

    const registered = new Set(csUtils.colormap.getColormapNames?.() ?? FUSION_COLORMAPS.map(([name]) => name));
    const options = FUSION_COLORMAPS.filter(([name]) => registered.has(name));
    if (colormap && !options.some(([name]) => name === colormap)) {
      options.unshift([colormap, colormap]);
    }
    const label = fused.layer.Modality || 'Overlay';
    const percent = Math.round(position * 100);

    return (
      <div className="mnh-fusion" onMouseDown={event => event.stopPropagation()} data-cy="mnh-fusion-controls">
        <style>{FUSION_CSS}</style>
        <span className="mnh-fusion__label" title={fused.layer.SeriesDescription || label}>
          {label}
        </span>
        <select
          className="mnh-fusion__select"
          aria-label={`${label} colormap`}
          value={colormap ?? ''}
          onChange={event => {
            setColormap(event.target.value);
            apply(event.target.value, position);
          }}
        >
          {options.map(([name, text]) => (
            <option key={name} value={name}>
              {text}
            </option>
          ))}
        </select>
        <input
          type="range"
          className="mnh-fusion__range"
          min={0}
          max={100}
          step={1}
          value={percent}
          aria-label={`${label} opacity`}
          title={`${label} opacity`}
          onChange={event => {
            const next = Number(event.target.value) / 100;
            setPosition(next);
            apply(colormap, next);
          }}
        />
        <span className="mnh-fusion__value">{percent}%</span>
      </div>
    );
  }

  return FusionControls;
}
