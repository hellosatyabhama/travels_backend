# Pricing, tariffs, promotions and policies

_Generated: 13 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  cancellation_policy_rules {
    uuid id
    uuid policy_version_id
    int4 min_hours_before_pickup
    int4 max_hours_before_pickup
    text charge_type
    int8 charge_amount_minor
    int4 charge_bps
    int4 refundable_bps
  }
  policy_definitions {
    uuid id
    varchar code
    text policy_type
    varchar name
    text description
    timestamptz created_at
    timestamptz updated_at
  }
  policy_versions {
    uuid id
    uuid policy_definition_id
    int4 version_number
    text status
    timestamptz effective_from
    timestamptz effective_until
    text acknowledgement_text
    timestamptz published_at
  }
  pricing_components {
    uuid id
    varchar code
    varchar name
    text component_kind
    text default_charge_status
    int2 display_order
    text status
    timestamptz created_at
  }
  promotion_redemptions {
    uuid id
    uuid promotion_id
    uuid user_id
    uuid booking_id
    int8 discount_minor
    text status
    timestamptz redeemed_at
    timestamptz created_at
  }
  promotion_rules {
    uuid id
    uuid promotion_id
    uuid service_area_id
    uuid vehicle_category_id
    uuid service_type_id
    uuid route_id
    timestamptz created_at
    timestamptz updated_at
  }
  promotions {
    uuid id
    varchar code
    varchar name
    text description
    text discount_type
    int4 discount_bps
    int8 discount_amount_minor
    int8 max_discount_minor
  }
  rescheduling_policy_rules {
    uuid id
    uuid policy_version_id
    int4 min_hours_before_pickup
    int4 max_hours_before_pickup
    bool is_allowed
    text fee_type
    int8 fee_amount_minor
    int4 fee_bps
  }
  surcharge_rules {
    uuid id
    varchar code
    varchar name
    uuid pricing_component_id
    uuid service_area_id
    uuid service_type_id
    uuid vehicle_category_id
    text adjustment_type
  }
  tariff_plans {
    uuid id
    varchar code
    varchar name
    uuid service_type_id
    uuid service_area_id
    uuid vehicle_category_id
    uuid route_id
    uuid package_id
  }
  tariff_rules {
    uuid id
    uuid tariff_version_id
    varchar name
    text rule_type
    uuid pricing_component_id
    text adjustment_type
    int8 flat_amount_minor
    int4 rate_bps
  }
  tariff_versions {
    uuid id
    uuid tariff_plan_id
    int4 version_number
    text status
    timestamptz effective_from
    timestamptz effective_until
    bpchar currency
    int8 base_fare_minor
  }
  tax_rates {
    uuid id
    varchar code
    varchar name
    text tax_type
    int4 rate_bps
    varchar hsn_sac_code
    date effective_from
    date effective_until
  }
  policy_versions ||--o{ cancellation_policy_rules : "policy_version_id"
  policy_definitions ||--o{ policy_versions : "policy_definition_id"
  promotions ||--o{ promotion_redemptions : "promotion_id"
  promotions ||--o{ promotion_rules : "promotion_id"
  policy_versions ||--o{ rescheduling_policy_rules : "policy_version_id"
  pricing_components ||--o{ surcharge_rules : "pricing_component_id"
  pricing_components ||--o{ tariff_rules : "pricing_component_id"
  tariff_versions ||--o{ tariff_rules : "tariff_version_id"
  tariff_plans ||--o{ tariff_versions : "tariff_plan_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `cancellation_policy_rules` | configuration | Time-before-pickup tiers: fee and refundable share. Non-overlapping tiers per version. |
| `policy_definitions` | configuration | Policy families (cancellation, rescheduling, no-show). |
| `policy_versions` | configuration | Immutable-once-published policy versions. Bookings snapshot the version accepted. |
| `pricing_components` | configuration | Catalogue of fare component types (base fare, distance, night, toll, tax, discount ...). Seeded reference data. |
| `promotion_redemptions` | transactional | Redemption of a promotion by a user for a booking (one per booking). |
| `promotion_rules` | configuration | Eligibility rules; exactly one explicit target FK per row (no polymorphism). |
| `promotions` | configuration | Promo codes with validity and redemption limits. |
| `rescheduling_policy_rules` | configuration | Time-before-pickup tiers for rescheduling: allowed flag, fee, max reschedules. |
| `surcharge_rules` | configuration | Cross-tariff surcharges (airport fee, peak periods, permits) with scope and effective dating. |
| `tariff_plans` | configuration | Applicability envelope of a tariff (service type x area x category x route x package). |
| `tariff_rules` | configuration | Conditional adjustments attached to a tariff version (peak, time-of-day, date-range, slabs). |
| `tariff_versions` | configuration | Immutable-once-published tariff parameters. Quotes/bookings keep the version they accepted. |
| `tax_rates` | configuration | Configurable tax rates with effective dating. No rates are seeded (tax treatment requires accounting confirmation). |

## Cross-domain references

- `policy_versions` references `users`
- `promotion_redemptions` references `bookings`
- `promotion_redemptions` references `users`
- `promotion_rules` references `routes`
- `promotion_rules` references `service_areas`
- `promotion_rules` references `service_types`
- `promotion_rules` references `vehicle_categories`
- `surcharge_rules` references `service_areas`
- `surcharge_rules` references `service_types`
- `surcharge_rules` references `vehicle_categories`
- `tariff_plans` references `routes`
- `tariff_plans` references `service_areas`
- `tariff_plans` references `service_types`
- `tariff_plans` references `travel_packages`
- `tariff_plans` references `vehicle_categories`
- `tariff_versions` references `users`

## Database-enforced invariants

- `cancellation_policy_rules`: exclusion `ex_cancellation_policy_rules_no_overlapping_tiers`
- `cancellation_policy_rules`: trigger `trg_cancellation_policy_rules_parent_locked`
- `policy_versions`: exclusion `ex_policy_versions_no_overlap_published`
- `policy_versions`: trigger `trg_policy_versions_locked`
- `promotion_redemptions`: trigger `trg_promotion_redemptions_limits`
- `rescheduling_policy_rules`: exclusion `ex_rescheduling_policy_rules_no_overlapping_tiers`
- `rescheduling_policy_rules`: trigger `trg_rescheduling_policy_rules_parent_locked`
- `tariff_plans`: trigger `trg_tariff_plans_code_immutable`
- `tariff_rules`: trigger `trg_tariff_rules_parent_locked`
- `tariff_versions`: exclusion `ex_tariff_versions_no_overlap_published`
- `tariff_versions`: trigger `trg_tariff_versions_locked`
- `tax_rates`: exclusion `ex_tax_rates_no_overlap_active`
