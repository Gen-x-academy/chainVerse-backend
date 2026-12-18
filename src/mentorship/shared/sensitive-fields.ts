/** Current storage classifications for the MENTOR-110 privacy boundary. */
export const MENTORSHIP_SENSITIVE_FIELDS = {
  providerTokens: ['remoteJoinInstructions'],
  identityReferences: [
    'verifiedRelationshipRef',
    'trustedContacts.name',
    'trustedContacts.email',
  ],
  privateNotes: [
    'privateNote',
    'privateNotes',
    'reason',
    'decisionNote',
    'description',
    'internalNotes',
    'response',
  ],
  preciseLocations: ['location.venueLabel'],
  evidenceKeys: ['evidenceRefs', 'completionEvidence'],
  payoutDetails: ['providerRef', 'transferId'],
} as const;

/** Exact location inputs remain rejected rather than being persisted. */
export const FORBIDDEN_PRECISE_LOCATION_FIELDS = [
  'address',
  'street',
  'latitude',
  'longitude',
  'coordinates',
  'accessCode',
] as const;
