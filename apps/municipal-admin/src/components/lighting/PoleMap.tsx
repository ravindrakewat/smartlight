'use client';

import type { LightStatusName, PoleMapItemDto } from '@smart-light/shared';
import { cn } from '@smart-light/ui';
import type {
  GeoJSONSource,
  Map as MapLibreMap,
  MapGeoJSONFeature,
  MapLayerMouseEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';

/** Free dark vector tiles with no API key (OpenFreeMap), matching the console's midnight theme. Replace with own tiles for production scale. */
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
const INDIA_CENTER: [number, number] = [78.9629, 22.5937];
/** Above this zoom every pole is drawn on its own; below it nearby poles are grouped. */
const CLUSTER_MAX_ZOOM = 15;

/**
 * What the marker colour says: the health of the pole and its controller. Whether the
 * lamp is lit is shown by the marker's fill (filled lit, hollow off), so colour and
 * shape each carry one meaning.
 */
export type MapHealth = 'online' | 'offline' | 'fault' | 'unknown';

export function mapHealth(status: LightStatusName): MapHealth {
  switch (status) {
    case 'FAULT':
      return 'fault';
    case 'OFFLINE':
      return 'offline';
    case 'UNKNOWN':
      return 'unknown';
    default:
      return 'online';
  }
}

/** Map colours come from the design tokens so the map matches the rest of the console. */
export const HEALTH_TOKEN: Record<MapHealth, string> = {
  online: '--color-success',
  offline: '--color-warning',
  fault: '--color-danger',
  unknown: '--color-muted-foreground',
};

function tokenColor(token: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || '#64748b';
}

function toGeoJson(poles: PoleMapItemDto[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: poles.map((pole) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [pole.longitude, pole.latitude] },
      properties: { id: pole.id, code: pole.code, status: pole.lightStatus },
    })),
  };
}

export interface PoleMapProps {
  poles: PoleMapItemDto[];
  label: string;
  statusLabel: (status: LightStatusName) => string;
  openLabel: string;
  onOpen: (poleId: string) => void;
  /** Height and other layout classes; defaults to a large map. */
  className?: string;
  /** Called with the pole's id when a marker is clicked (e.g. to show it in a side panel). */
  onSelect?: (poleId: string) => void;
  /** Pole drawn with a ring (also while its neighbours are grouped). */
  selectedId?: string | null;
  /** Change it (e.g. the zone filter) to zoom to the poles shown again. */
  fitKey?: string;
  /** Fly to this pole whenever `key` changes (e.g. after a search). */
  focus?: { id: string; key: number } | null;
}

/**
 * Every pole as a marker coloured by its health; nearby poles are grouped into a count
 * until you zoom in, and the group's ring shows the worst state inside it. Clicking a
 * pole shows its code and status with a link to the pole page. The same data is
 * available as text (legend counts and the poles list) for screen readers.
 */
export function PoleMap({
  poles,
  label,
  statusLabel,
  openLabel,
  onOpen,
  className,
  onSelect,
  selectedId = null,
  fitKey,
  focus = null,
}: PoleMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const fitted = useRef(false);
  const latest = useRef({ poles, statusLabel, openLabel, onOpen, onSelect, selectedId });
  latest.current = { poles, statusLabel, openLabel, onOpen, onSelect, selectedId };

  useEffect(() => {
    let cancelled = false;
    void import('maplibre-gl').then(({ Map, NavigationControl, Popup }) => {
      if (cancelled || !container.current) return;
      const instance = new Map({
        container: container.current,
        style: STYLE_URL,
        center: INDIA_CENTER,
        zoom: 4,
        attributionControl: { compact: true },
      });
      map.current = instance;
      instance.addControl(new NavigationControl({ showCompass: false }), 'top-right');

      instance.on('load', () => {
        const color = {
          online: tokenColor(HEALTH_TOKEN.online),
          offline: tokenColor(HEALTH_TOKEN.offline),
          fault: tokenColor(HEALTH_TOKEN.fault),
          unknown: tokenColor(HEALTH_TOKEN.unknown),
          ground: tokenColor('--color-background'),
          card: tokenColor('--color-surface'),
          text: tokenColor('--color-foreground'),
          ring: tokenColor('--color-ring'),
        };
        const healthColor = [
          'match',
          ['get', 'status'],
          'FAULT',
          color.fault,
          'OFFLINE',
          color.offline,
          'UNKNOWN',
          color.unknown,
          color.online,
        ];

        instance.addSource('poles', {
          type: 'geojson',
          data: toGeoJson(latest.current.poles),
          cluster: true,
          clusterMaxZoom: CLUSTER_MAX_ZOOM,
          clusterRadius: 38,
          clusterProperties: {
            fault: ['+', ['case', ['==', ['get', 'status'], 'FAULT'], 1, 0]],
            offline: ['+', ['case', ['==', ['get', 'status'], 'OFFLINE'], 1, 0]],
          },
        });
        instance.addSource('selected', { type: 'geojson', data: selectedFeature() });

        // Groups: a dark disc with the count, ringed in the worst state inside.
        instance.addLayer({
          id: 'clusters',
          type: 'circle',
          source: 'poles',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': color.card,
            'circle-opacity': 0.92,
            'circle-radius': ['step', ['get', 'point_count'], 14, 10, 17, 50, 21, 200, 26],
            'circle-stroke-width': 2.5,
            'circle-stroke-color': [
              'case',
              ['>', ['get', 'fault'], 0],
              color.fault,
              ['>', ['get', 'offline'], 0],
              color.offline,
              color.online,
            ] as never,
          },
        });
        instance.addLayer({
          id: 'cluster-count',
          type: 'symbol',
          source: 'poles',
          filter: ['has', 'point_count'],
          layout: {
            'text-field': ['get', 'point_count_abbreviated'],
            'text-font': ['Noto Sans Bold'],
            'text-size': 12,
            'text-allow-overlap': true,
          },
          paint: { 'text-color': color.text },
        });

        // Single poles: filled when lit, a hollow ring when switched off.
        instance.addLayer({
          id: 'poles',
          type: 'circle',
          source: 'poles',
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 6.5, 18, 9],
            'circle-color': ['match', ['get', 'status'], 'OFF', color.ground, healthColor] as never,
            'circle-stroke-width': ['match', ['get', 'status'], 'OFF', 2, 1.5] as never,
            'circle-stroke-color': [
              'match',
              ['get', 'status'],
              'OFF',
              color.online,
              color.ground,
            ] as never,
          },
        });

        // The selected pole, drawn on top even while its neighbours are grouped.
        instance.addLayer({
          id: 'pole-selected',
          type: 'circle',
          source: 'selected',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 9, 15, 12, 18, 15],
            'circle-color': 'rgba(0,0,0,0)',
            'circle-stroke-width': 2.5,
            'circle-stroke-color': color.ring,
          },
        });
        instance.addLayer({
          id: 'pole-selected-dot',
          type: 'circle',
          source: 'selected',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 6.5, 18, 9],
            'circle-color': ['match', ['get', 'status'], 'OFF', color.ground, healthColor] as never,
            'circle-stroke-width': ['match', ['get', 'status'], 'OFF', 2, 1.5] as never,
            'circle-stroke-color': [
              'match',
              ['get', 'status'],
              'OFF',
              color.online,
              color.ground,
            ] as never,
          },
        });

        const openPopup = (feature: MapGeoJSONFeature) => {
          if (feature.geometry.type !== 'Point') return;
          const { id, code, status } = feature.properties as {
            id: string;
            code: string;
            status: LightStatusName;
          };
          latest.current.onSelect?.(id);
          // Built with DOM APIs (no HTML strings): codes come from the database.
          const content = document.createElement('div');
          content.className = 'grid gap-1 text-sm';
          const title = document.createElement('strong');
          title.className = 'font-mono';
          title.textContent = code;
          const state = document.createElement('span');
          state.textContent = latest.current.statusLabel(status);
          const open = document.createElement('button');
          open.type = 'button';
          open.className = 'text-left font-semibold text-primary underline';
          open.textContent = latest.current.openLabel;
          open.addEventListener('click', () => latest.current.onOpen(id));
          content.append(title, state, open);
          new Popup({ closeButton: true, offset: 10 })
            .setLngLat(feature.geometry.coordinates as [number, number])
            .setDOMContent(content)
            .addTo(instance);
        };

        instance.on('click', 'poles', (event: MapLayerMouseEvent) => {
          const feature = event.features?.[0];
          if (feature) openPopup(feature);
        });
        instance.on('click', 'clusters', (event: MapLayerMouseEvent) => {
          const feature = event.features?.[0];
          if (!feature || feature.geometry.type !== 'Point') return;
          const clusterId = feature.properties.cluster_id as number;
          const center = feature.geometry.coordinates as [number, number];
          const source = instance.getSource('poles') as GeoJSONSource;
          void source
            .getClusterExpansionZoom(clusterId)
            .then((zoom) => instance.easeTo({ center, zoom: Math.min(zoom, CLUSTER_MAX_ZOOM + 1) }))
            .catch(() => undefined);
        });
        for (const layer of ['poles', 'clusters']) {
          instance.on('mouseenter', layer, () => (instance.getCanvas().style.cursor = 'pointer'));
          instance.on('mouseleave', layer, () => (instance.getCanvas().style.cursor = ''));
        }
        fitToPoles();
      });
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  function selectedFeature(): GeoJSON.FeatureCollection<GeoJSON.Point> {
    const { poles: current, selectedId: id } = latest.current;
    const pole = id ? current.find((item) => item.id === id) : undefined;
    return toGeoJson(pole ? [pole] : []);
  }

  function fitToPoles() {
    const instance = map.current;
    const current = latest.current.poles;
    if (!instance || fitted.current || current.length === 0) return;
    let [west, south, east, north] = [180, 90, -180, -90];
    for (const pole of current) {
      west = Math.min(west, pole.longitude);
      east = Math.max(east, pole.longitude);
      south = Math.min(south, pole.latitude);
      north = Math.max(north, pole.latitude);
    }
    instance.fitBounds(
      [
        [west, south],
        [east, north],
      ],
      { padding: 48, maxZoom: 16, duration: 0 },
    );
    fitted.current = true;
  }

  useEffect(() => {
    const source = map.current?.getSource('selected') as GeoJSONSource | undefined;
    source?.setData(selectedFeature());
  }, [selectedId, poles]);

  useEffect(() => {
    fitted.current = false;
  }, [fitKey]);

  useEffect(() => {
    const source = map.current?.getSource('poles') as GeoJSONSource | undefined;
    if (source) {
      source.setData(toGeoJson(poles));
      fitToPoles();
    }
  }, [poles]);

  useEffect(() => {
    if (!focus) return;
    const pole = latest.current.poles.find((item) => item.id === focus.id);
    if (pole && map.current) {
      map.current.flyTo({
        center: [pole.longitude, pole.latitude],
        zoom: Math.max(map.current.getZoom(), CLUSTER_MAX_ZOOM + 1.5),
        essential: false,
      });
    }
  }, [focus]);

  return (
    <div
      ref={container}
      role="region"
      aria-label={label}
      className={cn(
        'h-[65vh] min-h-96 w-full overflow-hidden rounded-lg border border-border',
        className,
      )}
    />
  );
}
