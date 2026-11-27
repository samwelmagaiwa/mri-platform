import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dcmjs from 'dcmjs';
import { metaData, Enums } from '@cornerstonejs/core';
import { buildTagRows, filterRows, patientInfoRows } from './tagRows';
import { browserStorage, currentUser, loadFavorites, saveFavorites, toggleFavorite } from './favorites';
import { PANEL_CSS } from './panelStyles';

const { nameMap } = dcmjs.data.DicomMetaDictionary;
const IMAGE_EVENTS = [Enums.Events.STACK_NEW_IMAGE, Enums.Events.VOLUME_NEW_IMAGE];
const TABS = [
  { id: 'patient', label: 'Patient info' },
  { id: 'all', label: 'All tags' },
  { id: 'favorites', label: 'Favorites' },
];

/**
 * The image the active viewport shows: its own instance where the view is a source image, otherwise
 * (3D, or a plane reformatted from a volume) the first image of the series it shows, with a note.
 */
function readActiveImage(services) {
  const { viewportGridService, cornerstoneViewportService, displaySetService } = services;
  const viewportId = viewportGridService.getActiveViewportId();
  if (!viewportId) {
    return { element: null, instance: null, note: null };
  }

  const viewport = cornerstoneViewportService.getCornerstoneViewport(viewportId);
  const element = viewport?.element ?? null;
  let imageId;
  try {
    imageId = viewport?.getCurrentImageId?.();
  } catch {
    imageId = undefined; // e.g. a 3D view, which has no current image
  }
  const instance = imageId ? metaData.get('instance', imageId) : null;
  if (instance) {
    return { element, instance, note: null };
  }

  const uids = viewportGridService.getState().viewports.get(viewportId)?.displaySetInstanceUIDs ?? [];
  const displaySet = uids.length ? displaySetService.getDisplaySetByUID(uids[0]) : null;
  const seriesInstance = displaySet?.instance ?? displaySet?.instances?.[0] ?? displaySet?.images?.[0] ?? null;
  return {
    element,
    instance: seriesInstance,
    note: seriesInstance ? 'This view is not a single source image: showing the first image of its series.' : null,
  };
}

function Star({ on, onToggle, label }) {
  return (
    <button
      type="button"
      className={`mnh-tags__star${on ? ' is-on' : ''}`}
      aria-pressed={on}
      aria-label={on ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
      title={on ? 'Remove from favorites' : 'Add to favorites'}
      onClick={onToggle}
    >
      {on ? '★' : '☆'}
    </button>
  );
}

function TagTable({ rows, favorites, onToggle, emptyText }) {
  if (!rows.length) {
    return <p className="mnh-tags__empty">{emptyText}</p>;
  }
  return (
    <table className="mnh-tags__table">
      <thead>
        <tr>
          <th aria-label="Favorite" />
          <th>Tag</th>
          <th>VR</th>
          <th>Keyword</th>
          <th>Value</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.id} className={`mnh-tags__row is-${row.kind}`}>
            <td>
              {row.kind !== 'item' && (
                <Star on={favorites.includes(row.tag)} label={row.keyword} onToggle={() => onToggle(row.tag)} />
              )}
            </td>
            <td className="mnh-tags__mono">{row.kind === 'item' ? '' : row.tag}</td>
            <td className="mnh-tags__mono">{row.vr}</td>
            <td style={{ paddingLeft: `${0.5 + row.depth * 0.75}rem` }}>{row.keyword}</td>
            <td className="mnh-tags__value" title={row.value}>
              {row.value}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PatientInfo({ rows }) {
  if (!rows.length) {
    return <p className="mnh-tags__empty">No patient details in this image.</p>;
  }
  const groups = [...new Set(rows.map(row => row.group))];
  return groups.map(group => (
    <section key={group} className="mnh-tags__group">
      <h3>{group}</h3>
      <dl>
        {rows
          .filter(row => row.group === group)
          .map(row => (
            <div key={row.keyword} className="mnh-tags__field" title={`${row.tag} ${row.keyword}`}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
      </dl>
    </section>
  ));
}

/**
 * DICOM Tags side panel (read-only): the tags of the image in the active viewport, following it as
 * the reader scrolls or changes viewport. Patient info / all tags / per-user starred favorites.
 */
export default function DicomTagsPanel({ servicesManager }) {
  const { services } = servicesManager;
  const [active, setActive] = useState(() => readActiveImage(services));
  const [tab, setTab] = useState('patient');
  const [query, setQuery] = useState('');
  const user = useMemo(() => currentUser(document.cookie), []);
  const [favorites, setFavorites] = useState(() => loadFavorites(browserStorage(), user));

  const refresh = useCallback(() => setActive(readActiveImage(services)), [services]);

  // Follow the active viewport, its contents and the grid.
  useEffect(() => {
    const { viewportGridService, cornerstoneViewportService } = services;
    const subscriptions = [
      viewportGridService.subscribe(viewportGridService.EVENTS.ACTIVE_VIEWPORT_ID_CHANGED, refresh),
      viewportGridService.subscribe(viewportGridService.EVENTS.GRID_STATE_CHANGED, refresh),
      viewportGridService.subscribe(viewportGridService.EVENTS.VIEWPORTS_READY, refresh),
      cornerstoneViewportService.subscribe(cornerstoneViewportService.EVENTS.VIEWPORT_DATA_CHANGED, refresh),
    ];
    refresh();
    return () => subscriptions.forEach(subscription => subscription.unsubscribe());
  }, [services, refresh]);

  // Follow the image as the active viewport scrolls (once per frame at most).
  const { element } = active;
  useEffect(() => {
    if (!element) {
      return undefined;
    }
    let frame = 0;
    const onNewImage = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          refresh();
        });
      }
    };
    IMAGE_EVENTS.forEach(event => element.addEventListener(event, onNewImage));
    return () => {
      cancelAnimationFrame(frame);
      IMAGE_EVENTS.forEach(event => element.removeEventListener(event, onNewImage));
    };
  }, [element, refresh]);

  const { instance, note } = active;
  const allRows = useMemo(() => (instance ? buildTagRows(instance, nameMap) : []), [instance]);
  const patientRows = useMemo(() => patientInfoRows(instance, nameMap), [instance]);
  const shownRows = useMemo(() => {
    if (tab === 'favorites') {
      // Each starred tag once (its first occurrence, nested ones included), shown flat.
      const firstByTag = new Map();
      for (const row of allRows) {
        if (row.kind !== 'item' && favorites.includes(row.tag) && !firstByTag.has(row.tag)) {
          firstByTag.set(row.tag, { ...row, depth: 0, parentId: null });
        }
      }
      return filterRows([...firstByTag.values()], query);
    }
    return filterRows(allRows, query);
  }, [tab, allRows, favorites, query]);

  const onToggle = useCallback(
    tag =>
      setFavorites(previous => {
        const next = toggleFavorite(previous, tag);
        saveFavorites(browserStorage(), user, next);
        return next;
      }),
    [user]
  );

  const position = instance
    ? [instance.SeriesNumber !== undefined && `Series ${instance.SeriesNumber}`, instance.InstanceNumber !== undefined && `Image ${instance.InstanceNumber}`]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <div className="mnh-tags">
      <style>{PANEL_CSS}</style>
      <div className="mnh-tags__head">
        <div className="mnh-tags__tabs" role="tablist" aria-label="DICOM tags">
          {TABS.map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`mnh-tags__tab${tab === t.id ? ' is-active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab !== 'patient' && (
          <input
            type="search"
            className="mnh-tags__search"
            placeholder="Search name, value or tag (0010,0010)"
            aria-label="Search tags"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        )}
        {position && <p className="mnh-tags__position">{position}</p>}
        {note && <p className="mnh-tags__note">{note}</p>}
      </div>
      <div className="mnh-tags__body">
        {!instance ? (
          <p className="mnh-tags__empty">Select a viewport with an image to see its tags.</p>
        ) : tab === 'patient' ? (
          <PatientInfo rows={patientRows} />
        ) : (
          <TagTable
            rows={shownRows}
            favorites={favorites}
            onToggle={onToggle}
            emptyText={
              query.trim()
                ? 'No tags match the search.'
                : 'No favorites yet: star a tag in All tags to keep it here.'
            }
          />
        )}
      </div>
    </div>
  );
}
