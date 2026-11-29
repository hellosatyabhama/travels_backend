// @generated-by db-gen — do not edit by hand
export const SafetyIncidentIncidentType = {
  SOS: 'sos',
  ACCIDENT: 'accident',
  HARASSMENT: 'harassment',
  BREAKDOWN: 'breakdown',
  ROUTE_DEVIATION: 'route_deviation',
  MEDICAL: 'medical',
  OTHER: 'other',
} as const;
export type SafetyIncidentIncidentType = (typeof SafetyIncidentIncidentType)[keyof typeof SafetyIncidentIncidentType];

export const SafetyIncidentSeverity = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  CRITICAL: 'critical',
} as const;
export type SafetyIncidentSeverity = (typeof SafetyIncidentSeverity)[keyof typeof SafetyIncidentSeverity];

export const SafetyIncidentStatus = {
  OPEN: 'open',
  ACKNOWLEDGED: 'acknowledged',
  IN_PROGRESS: 'in_progress',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
} as const;
export type SafetyIncidentStatus = (typeof SafetyIncidentStatus)[keyof typeof SafetyIncidentStatus];

export const SafetyIncidentEventEventType = {
  REPORTED: 'reported',
  ACKNOWLEDGED: 'acknowledged',
  ESCALATED: 'escalated',
  CONTACTED_USER: 'contacted_user',
  CONTACTED_AUTHORITIES: 'contacted_authorities',
  NOTE: 'note',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
} as const;
export type SafetyIncidentEventEventType = (typeof SafetyIncidentEventEventType)[keyof typeof SafetyIncidentEventEventType];

export const SosAlertStatus = {
  TRIGGERED: 'triggered',
  ACKNOWLEDGED: 'acknowledged',
  RESOLVED: 'resolved',
  FALSE_ALARM: 'false_alarm',
} as const;
export type SosAlertStatus = (typeof SosAlertStatus)[keyof typeof SosAlertStatus];
