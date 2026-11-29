# Inventory and availability

_Generated: 3 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  inventory_holds {
    uuid id
    uuid booking_id
    uuid service_area_id
    uuid vehicle_category_id
    int2 units
    timestamptz starts_at
    timestamptz ends_at
    tstzrange period
  }
  inventory_pools {
    uuid id
    uuid service_area_id
    uuid vehicle_category_id
    int4 sellable_units
    bool is_active
    timestamptz created_at
    timestamptz updated_at
  }
  inventory_reservations {
    uuid id
    uuid booking_id
    uuid hold_id
    uuid service_area_id
    uuid vehicle_category_id
    int2 units
    timestamptz starts_at
    timestamptz ends_at
  }
  inventory_holds ||--o{ inventory_reservations : "hold_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `inventory_holds` | transactional | Temporary category-capacity holds placed at checkout; expire automatically. |
| `inventory_pools` | configuration | Sellable category capacity per service area. The row lock on a pool serialises category-level allocation. |
| `inventory_reservations` | transactional | Confirmed category reservations, optionally bound to a concrete vehicle (availability block). |

## Cross-domain references

- `inventory_holds` references `booking_change_requests`
- `inventory_holds` references `bookings`
- `inventory_holds` references `service_areas`
- `inventory_holds` references `vehicle_categories`
- `inventory_pools` references `service_areas`
- `inventory_pools` references `vehicle_categories`
- `inventory_reservations` references `availability_blocks`
- `inventory_reservations` references `bookings`
- `inventory_reservations` references `service_areas`
- `inventory_reservations` references `vehicle_categories`
- `inventory_reservations` references `vehicles`

## Database-enforced invariants

_Standard keys, checks and indexes only._
