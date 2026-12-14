# Fleet lock order

Every transaction that touches more than one of these rows takes the locks in this order, in the application **and** in the database triggers. Two operations on the same objects then queue instead of deadlocking, and a check always sees every decision that committed while it waited (READ COMMITTED re-evaluates each statement after a lock wait).

1. `vehicle_categories` (`FOR SHARE`)
2. `fleet_partners` (`FOR SHARE`; `FOR UPDATE` for partner status changes)
3. `vehicles` (`FOR SHARE` to assign or document; `FOR UPDATE` to change status, schedule maintenance or block)
4. `vehicle_documents` of the vehicle (`FOR SHARE` on the approved rows)
5. `driver_profiles` (`FOR UPDATE` for approval, eligibility, availability and assignment changes; `FOR SHARE` inside guards)
6. `driver_documents` of the driver (`FOR SHARE` on the approved rows)
7. `bookings` (`FOR SHARE`, only inside the booking-assignment guard)

Where each writer sits:

| Writer | Locks taken (in order) |
|---|---|
| `fn_check_assignment_eligibility` (booking assignments) | 1, 2, 3, 4, 5, 6, 7, then the evaluation |
| `fn_check_standing_assignment` (standing assignments) | 1, 2, 3, 4, 5, 6, then the evaluation |
| Standing assignment API | the same, taken by the application first, then the trigger repeats the checks |
| Vehicle status, maintenance, vehicle blocks | 2 (when partner-owned, share), 3 (`FOR UPDATE`) |
| Vehicle document review | 3 (`FOR SHARE`), 4 (the document row) |
| Driver approval / eligibility recompute | 2 (share), 5 (`FOR UPDATE`) |
| Driver document review | 5 (`FOR UPDATE`), then the document row |
| Expiry sweeper | owner (5 for drivers, 3 for vehicles), then the document row (`SKIP LOCKED`) |
| Driver availability, driver blocks | 5 (`FOR UPDATE`) |

Rules that follow from it:

- The assignment guards re-read the vehicle after locking it and raise `serialization_failure` (409 `ASSIGNMENT_CHANGED_RETRY`) if its category or partner changed while the caller waited.
- Block and maintenance creation take the resource row `FOR UPDATE` **before** checking for overlapping commitments, and the booking-assignment guard takes the same row `FOR SHARE` **before** checking for overlapping blocks. Whichever commits first is seen by the other, so a block can never slip past an assignment, nor the reverse.
- The expiry sweeper uses `FOR UPDATE SKIP LOCKED` on the document row: a reviewer holding it simply makes the sweeper skip that document until the next run.
- No transaction takes a lock out of this order. A new writer must be added to the table above in the same change.
