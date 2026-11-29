// @generated-by db-gen — do not edit by hand
export const ReviewReviewTarget = {
  DRIVER: 'driver',
  TRIP_EXPERIENCE: 'trip_experience',
  CUSTOMER: 'customer',
} as const;
export type ReviewReviewTarget = (typeof ReviewReviewTarget)[keyof typeof ReviewReviewTarget];

export const ReviewStatus = {
  PENDING: 'pending',
  PUBLISHED: 'published',
  REJECTED: 'rejected',
  HIDDEN: 'hidden',
} as const;
export type ReviewStatus = (typeof ReviewStatus)[keyof typeof ReviewStatus];
