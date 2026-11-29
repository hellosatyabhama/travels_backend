// @generated-by db-gen — do not edit by hand
export const SystemSettingScope = {
  GLOBAL: 'global',
  SERVICE_AREA: 'service_area',
} as const;
export type SystemSettingScope = (typeof SystemSettingScope)[keyof typeof SystemSettingScope];

export const SystemSettingValueType = {
  STRING: 'string',
  INTEGER: 'integer',
  BOOLEAN: 'boolean',
  DECIMAL: 'decimal',
  JSON: 'json',
} as const;
export type SystemSettingValueType = (typeof SystemSettingValueType)[keyof typeof SystemSettingValueType];
