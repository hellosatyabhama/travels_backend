# Address management

Table `customer_addresses` (Phase 8): label (`home|work|airport|hotel|custom`), `custom_label` (required iff custom), `line1`, `line2`, `landmark`, `city`, `state_name`, `postal_code`, `country_code` (upper-case ISO 2), `location geometry(Point,4326)`, `contact_name/phone`, `is_default`, soft delete.

* **Coordinates.** `latitude` −90..90, `longitude` −180..180, stored with `ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)` (x = longitude, y = latitude) and read with `ST_Y`/`ST_X`. `0,0` is rejected as a placeholder. They are client supplied; responses carry `coordinatesVerified: false`. No geocoder or maps provider is called; `place_ref` is reserved for the future places service.
* **Ownership.** Every statement filters by the token's customer id; another customer's address returns 404.
* **Limits / duplicates.** 20 live addresses per customer; same normalised `line1` + city + postal code is a 409 duplicate.
* **Default.** The first live address becomes the default. `isDefault: true` on create, or `PATCH …/:id/default`, moves the default in one transaction under the customer lock (unset-then-set; partial unique index `uq_customer_addresses_one_default_per_customer` is the backstop). The default flag cannot be changed by `PATCH /:id`. Deleting the default promotes the most recently created remaining address; if none remain the customer has no default and the next address becomes it. There are no separate pickup/drop defaults (not in the requirements).
* **History is immutable.** Nothing references `customer_addresses` (verified by a test over `information_schema`); bookings and quotes store address text snapshots, so edits/deletes cannot rewrite them. Deletion is soft.
* **Audit.** `customer.address.created|updated|removed|default_changed` with ids and field names only.
