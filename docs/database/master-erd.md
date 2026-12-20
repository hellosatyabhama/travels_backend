# Master ERD

_Generated from the live schema: 179 tables, 440 foreign keys. Column lists are abbreviated; each domain document has its own diagram._

## Domain dependency overview

```mermaid
flowchart LR
  administration --> bookings
  administration --> catalogue
  administration --> customers
  administration --> fleet
  administration --> identity
  administration --> support
  billing --> administration
  billing --> bookings
  billing --> catalogue
  billing --> customers
  billing --> fleet
  billing --> identity
  billing --> payments
  billing --> trips
  bookings --> catalogue
  bookings --> customers
  bookings --> identity
  bookings --> inventory
  bookings --> pricing
  bookings --> quotations
  catalogue --> administration
  customers --> administration
  customers --> identity
  fleet --> administration
  fleet --> bookings
  fleet --> catalogue
  fleet --> identity
  identity --> fleet
  inventory --> bookings
  inventory --> catalogue
  inventory --> fleet
  notifications --> bookings
  notifications --> identity
  notifications --> platform
  notifications --> trips
  payments --> bookings
  payments --> identity
  payments --> trips
  platform --> identity
  pricing --> bookings
  pricing --> catalogue
  pricing --> identity
  quotations --> catalogue
  quotations --> identity
  quotations --> pricing
  support --> administration
  support --> bookings
  support --> fleet
  support --> identity
  support --> payments
  support --> trips
  trips --> administration
  trips --> bookings
  trips --> customers
  trips --> fleet
  trips --> identity
```

## Per-domain diagrams

- [Identity and access](domains/identity.md)
- [Customers, addresses and consent](domains/customers.md)
- [Geography and catalogue](domains/catalogue.md)
- [Fleet, drivers and vehicles](domains/fleet.md)
- [Pricing, tariffs, promotions and policies](domains/pricing.md)
- [Search and quotations](domains/quotations.md)
- [Bookings, changes and cancellations](domains/bookings.md)
- [Inventory and availability](domains/inventory.md)
- [Payments, refunds and reconciliation](domains/payments.md)
- [Dispatch, trips and tracking](domains/trips.md)
- [Billing, earnings and payouts](domains/billing.md)
- [Support, safety and reviews](domains/support.md)
- [Notifications](domains/notifications.md)
- [Administration, audit, CMS and settings](domains/administration.md)
