/** A personal DICOMweb token for desktop viewers (secret never returned after creation). */
export interface DicomWebToken {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

/** Response to token creation: the secret is shown once only. */
export interface IssuedDicomWebToken {
  token: DicomWebToken;
  secret: string;
  studyUid: string | null;
}

export interface CreateDicomWebTokenPayload {
  name: string;
  expiresInDays: number;
}
