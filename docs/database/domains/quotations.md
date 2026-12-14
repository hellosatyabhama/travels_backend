# Search and quotations

_Generated: 7 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  quote_fare_components {
    uuid id
    uuid quote_id
    uuid quote_item_id
    uuid pricing_component_id
    text line_kind
    text charge_status
    bool counts_toward_total
    varchar description
  }
  quote_items {
    uuid id
    uuid quote_id
    int2 item_sequence
    text item_type
    varchar description
    numeric distance_km
    int4 duration_minutes
    int8 amount_minor
  }
  quote_stops {
    uuid id
    uuid quote_id
    int2 stop_sequence
    text stop_type
    uuid place_id
    text address
    geometry location
    timestamptz planned_at
  }
  quotes {
    uuid id
    uuid user_id
    uuid search_request_id
    uuid service_type_id
    uuid service_area_id
    uuid vehicle_category_id
    uuid package_id
    uuid route_id
  }
  search_request_stops {
    uuid id
    uuid search_request_id
    int2 stop_sequence
    uuid place_id
    text address
    geometry location
    timestamptz created_at
  }
  search_requests {
    uuid id
    uuid search_session_id
    uuid service_type_id
    uuid service_area_id
    uuid pickup_place_id
    text pickup_address
    geometry pickup_location
    uuid drop_place_id
  }
  search_sessions {
    uuid id
    uuid user_id
    varchar device_id
    text channel
    timestamptz expires_at
    timestamptz created_at
  }
  quotes ||--o{ quote_fare_components : "quote_id"
  quote_items ||--o{ quote_fare_components : "quote_item_id"
  quotes ||--o{ quote_items : "quote_id"
  quotes ||--o{ quote_stops : "quote_id"
  search_requests ||--o{ quotes : "search_request_id"
  search_requests ||--o{ search_request_stops : "search_request_id"
  search_sessions ||--o{ search_requests : "search_session_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `quote_fare_components` | transactional | Itemised fare lines of a quote (discounts negative). Sum is verified against quote totals at commit. |
| `quote_items` | transactional | Trip legs / days priced inside a quote. |
| `quote_stops` | transactional | Pick-up, intermediate, drop and return stops frozen with the quote. |
| `quotes` | transactional | Immutable priced offer. Reproducible from tariff/policy versions and the pricing snapshot. |
| `search_request_stops` | transactional | Intermediate stops of a search request. |
| `search_requests` | transactional | Search parameters submitted by a customer (retention-limited). |
| `search_sessions` | transactional | A customer (or anonymous device) search session. |

## Cross-domain references

- `quote_fare_components` references `pricing_components`
- `quote_fare_components` references `tax_rates`
- `quote_stops` references `places`
- `quotes` references `policy_versions`
- `quotes` references `promotions`
- `quotes` references `routes`
- `quotes` references `service_areas`
- `quotes` references `service_types`
- `quotes` references `tariff_versions`
- `quotes` references `travel_packages`
- `quotes` references `users`
- `quotes` references `vehicle_categories`
- `search_request_stops` references `places`
- `search_requests` references `places`
- `search_requests` references `service_areas`
- `search_requests` references `service_types`
- `search_requests` references `vehicle_categories`
- `search_sessions` references `users`

## Database-enforced invariants

- `quote_fare_components`: trigger `trg_quote_fare_components_append_only`
- `quote_items`: trigger `trg_quote_items_append_only`
- `quote_stops`: trigger `trg_quote_stops_append_only`
- `quotes`: trigger `trg_quotes_capacity`
- `quotes`: trigger `trg_quotes_fare_totals`
- `quotes`: trigger `trg_quotes_immutable`
- `quotes`: trigger `trg_quotes_no_delete`
- `quotes`: trigger `trg_quotes_offerable`
