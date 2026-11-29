// @generated-by db-gen — do not edit by hand
export const CmsPagePageType = {
  STATIC: 'static',
  FAQ: 'faq',
  POLICY: 'policy',
  LANDING: 'landing',
  SERVICE: 'service',
  FLEET: 'fleet',
} as const;
export type CmsPagePageType = (typeof CmsPagePageType)[keyof typeof CmsPagePageType];

export const CmsPageStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  ARCHIVED: 'archived',
} as const;
export type CmsPageStatus = (typeof CmsPageStatus)[keyof typeof CmsPageStatus];

export const CmsPageVersionStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  RETIRED: 'retired',
} as const;
export type CmsPageVersionStatus = (typeof CmsPageVersionStatus)[keyof typeof CmsPageVersionStatus];
