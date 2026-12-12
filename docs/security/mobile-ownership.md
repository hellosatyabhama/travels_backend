# Mobile ownership

SMS OTP is disabled (`AUTH_SMS_OTP_ENABLED` cannot be true) and no fake verification exists.

| Concept | Meaning |
|---|---|
| Claimed mobile | `users.mobile_e164` supplied at registration/claim. Unique among live users. **Not proof.** |
| Login identifier | A claimed mobile may be used with the password as an identifier (`mobile_password` identity). It authenticates the *account password holder*, not the number's owner. |
| Verified mobile | `mobile_verified_at` set with `mobile_verification_method = admin_verified` (support-verified) - the only method available today (`sms_otp` is reserved). |
| Recovery | Never via mobile (verified or not). Password recovery requires a verified **email**. |

**Squatting:** an attacker registering someone else's number cannot permanently block the owner. The owner contacts support; an administrator with `users:update`, MFA and step-up calls `POST /admin/mobile-ownership/verify` with evidence (≥10 chars, recorded in the audit event). An *unverified* holder's claim is released (their mobile and login identity are revoked) and the number is verified for the owner. A *verified* holder is never displaced by this endpoint. A user cannot change a verified number themselves; they can release an unverified claim if they keep another contact (`DELETE /auth/identities/mobile`).

Restricted functionality while unverified: no recovery, no ownership-based trust decisions; downstream phases must treat `mobileVerified=false` as unproven.
