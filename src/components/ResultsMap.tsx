import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { PuntoGeo } from '../lib/geo';

// Mapa de puntos geolocalizados. Usa canvas + circleMarkers para soportar
// miles de puntos sin degradar el rendimiento del navegador.
export function ResultsMap({ puntos }: { puntos: PuntoGeo[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current || puntos.length === 0) return;
    const map = L.map(ref.current, { preferCanvas: true });
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '© OpenStreetMap · © CARTO',
      subdomains: 'abcd',
      maxZoom: 19,
    }).addTo(map);

    const renderer = L.canvas({ padding: 0.5 });
    const bounds: [number, number][] = [];
    for (const p of puntos) {
      L.circleMarker([p.lat, p.lng], {
        renderer,
        radius: 4,
        color: '#60a5fa',
        weight: 1,
        fillColor: '#3b82f6',
        fillOpacity: 0.65,
      })
        .addTo(map)
        .bindPopup(
          `<strong>${p.calle} ${p.altura}</strong><br>${[p.ciudad, p.provincia].filter(Boolean).join(', ')}`
        );
      bounds.push([p.lat, p.lng]);
    }
    map.fitBounds(L.latLngBounds(bounds), { padding: [30, 30] });

    return () => { map.remove(); };
  }, [puntos]);

  return (
    <div
      ref={ref}
      style={{ height: '440px', width: '100%', borderRadius: '0.75rem', overflow: 'hidden', zIndex: 0 }}
    />
  );
}
