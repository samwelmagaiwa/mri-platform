/**
 * The public half of the key that signs application updates (Ed25519, PEM). Only an update signed with the matching
 * private key is ever installed. The private key is created by `scripts/update-keygen.mjs`, lives outside the
 * repository on the publisher's machine, and must never be committed.
 */
export const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEALjqRHpgeK84HYfU6PaZjfLsSGahB3SLiq3bWupwFIQ0=
-----END PUBLIC KEY-----
`;
