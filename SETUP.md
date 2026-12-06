# Wedding Photo Archive — backend setup

The existing HTML/CSS mockup is intentionally retained. This commit adds the first backend foundation; it is not ready for guest use until the Cloudflare and Supabase settings below are completed and the remaining photo/admin endpoints and UI wiring are added.

## 1. Supabase

1. Create a Supabase project in your account.
2. Open **SQL Editor** and run `supabase/migrations/001_initial_schema.sql`.
3. In **Project Settings → API**, copy the Project URL and a Supabase secret key (`sb_secret_...`). Store it only as the Cloudflare Pages secret `SUPABASE_SECRET_KEY`; never put it in frontend code or GitHub.

## 2. Cloudflare R2

1. Create a private R2 bucket (do not enable public access).
2. Copy the bucket name. It will replace `SET_R2_BUCKET_NAME` in `wrangler.toml` before deployment.
3. Bind it to the Pages project as binding name `PHOTO_BUCKET`.

## 3. Password hashes

Password hashes use PBKDF2-HMAC-SHA256. Generate each value locally with a trusted password-hashing utility; the format expected by the Worker is:

`pbkdf2$210000$BASE64_SALT$BASE64_DERIVED_KEY`

Use a cryptographically random salt of at least 16 bytes and a 32-byte derived key. Do not send passwords or keys in ChatGPT.

Required Cloudflare Pages secrets:
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `GUEST_SHARED_PASSWORD_HASH`
- `ADMIN_LOGIN_ID`
- `ADMIN_PASSWORD_HASH`
- `CAMERAMAN_LOGIN_ID`
- `CAMERAMAN_PASSWORD_HASH`

The current backend foundation supports guest, admin, and photographer credentials, but the login form still needs its role/account controls wired to the API.

## 4. Deployment notes

- Configure `PHOTO_BUCKET` as an R2 bucket binding in the Pages project settings. After changing bindings, trigger or wait for a new deployment.
- Set secrets as Pages environment variables (Production and Preview separately as appropriate).
- Ensure HTTPS is enabled. Do not expose the R2 bucket publicly.
- Use a private Preview environment for testing. Do not share credentials in the repository.
