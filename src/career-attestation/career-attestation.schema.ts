import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  AttestationActorType,
  AttestationAssessment,
  AttestationReasonCode,
  AttestationRelationship,
  AttestationReuse,
  AttestationStatus,
} from './career-attestation.domain';

export type CareerAttestationDocument = HydratedDocument<CareerAttestation>;

@Schema({ _id: false })
export class AttestationClaim {
  @Prop({ required: true, maxlength: 120 }) claim!: string;
  @Prop({ required: true, type: String, enum: AttestationAssessment })
  assessment!: AttestationAssessment;
  /** Keyed digest of the private statement; the text itself is encrypted. */
  @Prop({ type: String, default: null }) statementDigest!: string | null;
}
const AttestationClaimSchema = SchemaFactory.createForClass(AttestationClaim);

@Schema({ _id: false })
export class AttestationShare {
  @Prop({ required: true }) organizationId!: string;
  @Prop({ required: true, type: Date }) sharedAt!: Date;
  /** Withdrawn shares still count against the referee's employer cap. */
  @Prop({ type: Date, default: null }) removedAt!: Date | null;
}
const AttestationShareSchema = SchemaFactory.createForClass(AttestationShare);

/** Append-only: a revoked or expired attestation keeps its full history. */
@Schema({ _id: false })
export class AttestationHistoryEntry {
  @Prop({ required: true }) revision!: number;
  @Prop({ type: String, default: null }) from!: AttestationStatus | null;
  @Prop({ required: true, type: String }) to!: AttestationStatus;
  @Prop({ required: true, type: String }) actorType!: AttestationActorType;
  @Prop({ type: String, default: null })
  reasonCode!: AttestationReasonCode | null;
  @Prop({ required: true, type: Date }) at!: Date;
}
const AttestationHistoryEntrySchema = SchemaFactory.createForClass(
  AttestationHistoryEntry,
);

@Schema({ timestamps: true, collection: 'career_reference_attestations' })
export class CareerAttestation {
  /** The accepted CAREER-132 request this attestation answers. */
  @Prop({ required: true, unique: true }) referenceId!: string;

  @Prop({ required: true, index: true }) candidateId!: string;

  /** Referee's keyed contact fingerprint; never returned by the API. */
  @Prop({ required: true, select: false }) refereeFingerprint!: string;

  /** Pseudonymous issuer and subject identifiers bound into the digest. */
  @Prop({ required: true }) issuerRef!: string;
  @Prop({ required: true }) subjectRef!: string;

  @Prop({ required: true }) purposeType!: string;
  @Prop({ required: true }) purposeDigest!: string;
  @Prop({ type: String, default: null })
  employerOrganizationId!: string | null;
  @Prop({ type: String, default: null }) opportunityId!: string | null;

  @Prop({ required: true, type: String, enum: AttestationRelationship })
  relationship!: AttestationRelationship;
  @Prop({ required: true }) relationshipStartYear!: number;
  @Prop({ type: Number, default: null })
  relationshipEndYear!: number | null;

  @Prop({ required: true, type: [AttestationClaimSchema] })
  claims!: AttestationClaim[];

  /** AES-256-GCM ciphertext of the private statements, bound to id+version. */
  @Prop({ type: String, default: null, select: false })
  encryptedStatements!: string | null;
  @Prop({ required: true, default: false })
  candidateMayReadStatements!: boolean;

  @Prop({ required: true, type: String, enum: AttestationReuse })
  reuse!: AttestationReuse;
  @Prop({ required: true }) maxEmployers!: number;
  @Prop({ required: true }) validForDays!: number;

  /** Content version: +1 whenever the draft content changes. */
  @Prop({ required: true }) version!: number;
  @Prop({ required: true, select: false }) contentFingerprint!: string;
  /** SHA-256 of the canonical content the referee signs. */
  @Prop({ required: true }) digest!: string;

  @Prop({ type: String, default: null }) consentVersion!: string | null;
  @Prop({ type: Date, default: null }) issuedAt!: Date | null;
  @Prop({ type: Date, default: null }) expiresAt!: Date | null;
  /** Platform seal over digest, version, issue time and expiry. */
  @Prop({ type: String, default: null }) seal!: string | null;

  @Prop({ required: true, type: String, enum: AttestationStatus })
  status!: AttestationStatus;
  /** Lifecycle revision: +1 per status change. */
  @Prop({ required: true, default: 1 }) revision!: number;
  /** Highest revision whose event has been claimed for publishing. */
  @Prop({ required: true, default: 1 }) publishedRevision!: number;

  @Prop({ type: Date, default: null }) revokedAt!: Date | null;
  @Prop({ type: Date, default: null }) purgeStatementsAt!: Date | null;
  @Prop({ required: true, type: Date }) draftExpiresAt!: Date;

  @Prop({ type: [AttestationShareSchema], default: [] })
  shares!: AttestationShare[];
  @Prop({ type: [AttestationHistoryEntrySchema], default: [] })
  history!: AttestationHistoryEntry[];

  createdAt?: Date;
  updatedAt?: Date;
}

export const CareerAttestationSchema =
  SchemaFactory.createForClass(CareerAttestation);
CareerAttestationSchema.index({ status: 1, expiresAt: 1 });
CareerAttestationSchema.index({ status: 1, draftExpiresAt: 1 });
CareerAttestationSchema.index({ purgeStatementsAt: 1 });
