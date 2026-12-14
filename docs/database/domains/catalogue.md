# Geography and catalogue

_Generated: 14 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  cities {
    uuid id
    uuid state_id
    varchar name
    geometry location
    varchar timezone
    bool is_active
    timestamptz created_at
    timestamptz updated_at
  }
  countries {
    uuid id
    bpchar iso2
    bpchar iso3
    varchar name
    bpchar currency_code
    varchar phone_code
    bool is_active
    timestamptz created_at
  }
  package_exclusions {
    uuid id
    uuid package_id
    varchar description
    int2 display_order
    timestamptz created_at
    timestamptz updated_at
  }
  package_inclusions {
    uuid id
    uuid package_id
    varchar description
    int2 display_order
    timestamptz created_at
    timestamptz updated_at
  }
  package_routes {
    uuid package_id
    uuid route_id
    int2 display_order
    timestamptz created_at
  }
  places {
    uuid id
    uuid city_id
    text place_type
    varchar name
    varchar code
    text address
    geometry location
    varchar provider_place_id
  }
  route_stops {
    uuid id
    uuid route_id
    uuid place_id
    int2 stop_sequence
    numeric distance_from_origin_km
    int4 duration_from_origin_minutes
    timestamptz created_at
    timestamptz updated_at
  }
  routes {
    uuid id
    uuid origin_place_id
    uuid destination_place_id
    uuid service_type_id
    numeric distance_km
    int4 estimated_duration_minutes
    geometry geometry
    bool is_available
  }
  service_areas {
    uuid id
    uuid city_id
    varchar code
    varchar name
    geometry boundary
    varchar timezone
    int4 min_lead_time_minutes
    int4 pre_buffer_minutes
  }
  service_types {
    uuid id
    varchar code
    varchar name
    text trip_type
    text billing_basis
    bool requires_return
    text description
    int2 display_order
  }
  states {
    uuid id
    uuid country_id
    varchar name
    varchar code
    bpchar gst_state_code
    bool is_active
    timestamptz created_at
    timestamptz updated_at
  }
  travel_packages {
    uuid id
    varchar code
    varchar name
    uuid service_type_id
    uuid service_area_id
    uuid vehicle_category_id
    int2 included_hours
    int4 included_km
  }
  vehicle_categories {
    uuid id
    varchar code
    varchar name
    text vehicle_class
    int2 passenger_capacity
    int2 large_luggage_capacity
    int2 small_luggage_capacity
    bool ac_available
  }
  vehicle_category_features {
    uuid id
    uuid vehicle_category_id
    varchar feature_code
    varchar label
    int2 display_order
    timestamptz created_at
    timestamptz updated_at
  }
  states ||--o{ cities : "state_id"
  travel_packages ||--o{ package_exclusions : "package_id"
  travel_packages ||--o{ package_inclusions : "package_id"
  travel_packages ||--o{ package_routes : "package_id"
  routes ||--o{ package_routes : "route_id"
  cities ||--o{ places : "city_id"
  places ||--o{ route_stops : "place_id"
  routes ||--o{ route_stops : "route_id"
  places ||--o{ routes : "destination_place_id"
  places ||--o{ routes : "origin_place_id"
  service_types ||--o{ routes : "service_type_id"
  cities ||--o{ service_areas : "city_id"
  countries ||--o{ states : "country_id"
  service_areas ||--o{ travel_packages : "service_area_id"
  service_types ||--o{ travel_packages : "service_type_id"
  vehicle_categories ||--o{ travel_packages : "vehicle_category_id"
  vehicle_categories ||--o{ vehicle_category_features : "vehicle_category_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `cities` | master | Cities in which the platform may operate. |
| `countries` | master | ISO 3166 countries (India-first). |
| `package_exclusions` | master | What a package excludes. |
| `package_inclusions` | master | What a package includes. |
| `package_routes` | association | Routes included in a package. |
| `places` | master | Airports, railway stations, hotels, landmarks and other pick-up / drop-off locations. |
| `route_stops` | association | Ordered intermediate stops on a route. |
| `routes` | master | Priced/available place-to-place route legs with distance and duration. |
| `service_areas` | master | Operating zones with PostGIS boundaries and operational lead/buffer settings. |
| `service_types` | master | Travel service types (local, airport transfer, outstation, ...). Seeded reference data. |
| `states` | master | States / union territories. |
| `travel_packages` | master | Configurable travel packages (e.g. hourly rental, multi-day). No price: pricing lives in tariffs. |
| `vehicle_categories` | master | Configurable vehicle categories (1-16 passengers, driver or rider excluded). Carries no pricing. |
| `vehicle_category_features` | association | Amenities / features offered by a vehicle category. |

## Cross-domain references

- `vehicle_categories` references `stored_files`

## Database-enforced invariants

- `service_areas`: trigger `trg_service_areas_no_overlap`
- `service_types`: trigger `trg_service_types_code_immutable`
- `travel_packages`: trigger `trg_travel_packages_code_immutable`
