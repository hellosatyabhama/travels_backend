# Domain dependencies

The authoritative picture is generated into [master-erd.md](../database/master-erd.md) from the real foreign keys. Rules the schema follows:

1. **Dependencies point from later flows to earlier ones**: identity → customers/catalogue → fleet → pricing → quotations → bookings → payments → trips → billing → support/notifications → administration.
2. **Modules own their tables.** Each module's entities live in `src/modules/<module>/entities` and are registered by its own module through `TypeOrmModule.forFeature`, which each module re-exports. Other modules inject repositories only through the exporting module.
3. **Cross-domain foreign keys are allowed, cross-domain writes are not.** A module may reference another domain's primary key but must call that module's service to change its data.
4. **Cycles are broken with late foreign keys.** Four references would otherwise create circular migration order: `user_roles.partner_id`, `availability_blocks.booking_id`, `promotion_redemptions.booking_id`, `inventory_holds.change_request_id`. They are added in migration 16.
5. **A booking points at its quote, never the reverse** (`bookings.quote_id` is unique), so quotes do not depend on bookings.
6. **Notifications depend on the outbox, not the reverse**: the foreign key from notifications is `ON DELETE SET NULL`, so outbox cleanup never blocks.
7. **Shared infrastructure** (`outbox_events`, `idempotency_records`) lives in `src/infrastructure` and is referenced by many domains without depending on any.
