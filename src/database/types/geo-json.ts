/** Minimal GeoJSON shapes used by PostGIS geography columns (SRID 4326, [lng, lat]). */
export type GeoJson =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] };
