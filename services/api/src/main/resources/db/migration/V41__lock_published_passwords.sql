-- V41: Lock down accounts that still use a password published in this repository.
--
-- V7 and V8 seeded four accounts and wrote their passwords into the migration comments, and the repository is public:
-- an account whose stored hash is still one of those seeds can be opened by anyone who can reach the sign-in page.
-- Matching on the seeded hash leaves every account whose password has been changed untouched.

-- 1. End the sessions those passwords may already have opened.
DELETE FROM refresh_tokens
WHERE user_id IN (SELECT id FROM users
                  WHERE password_hash IN ('$2b$12$XQu7a.7YF3tLB0Fkt1Z8OeUWabZCx7owqFmjAGTMXjFW3rx5NzMoO',
                  '$2b$12$ecZi5G4xxOixlPveLpDvWuv7RBTDhZh/aZapJrVxneRAK.d20p9tu',
                  '$2b$12$S69MOPY5YPoHz/k/XZn4nu4Cpw/2v8BWcKeEGCi/67YV4v4sI8pBu',
                  '$2b$12$R0TZWLggNFleHHFwwXySMu.vdiP.jdqcgROjsEHWTrcVy5Pqr40Fq'));

-- 2. The administrator can still sign in (there may be no other one) but must replace the password before anything else
--    works.
UPDATE users SET must_change_password = TRUE, updated_at = now()
WHERE password_hash = '$2b$12$XQu7a.7YF3tLB0Fkt1Z8OeUWabZCx7owqFmjAGTMXjFW3rx5NzMoO';

-- 3. The other seeded accounts are switched off. An administrator re-enables one deliberately, and it must then change
--    its password at first sign-in.
UPDATE users SET is_active = FALSE, must_change_password = TRUE, updated_at = now()
WHERE password_hash IN ('$2b$12$ecZi5G4xxOixlPveLpDvWuv7RBTDhZh/aZapJrVxneRAK.d20p9tu',
                  '$2b$12$S69MOPY5YPoHz/k/XZn4nu4Cpw/2v8BWcKeEGCi/67YV4v4sI8pBu',
                  '$2b$12$R0TZWLggNFleHHFwwXySMu.vdiP.jdqcgROjsEHWTrcVy5Pqr40Fq');
