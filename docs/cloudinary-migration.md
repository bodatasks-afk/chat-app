# Cloudinary migration report

Date: 2026-12-23
Environment: live app (chat-app), product environment `jqx6rf3f`, Free plan.

## Step 1 - additive schema change

| item | before | after |
| --- | --- | --- |
| users | 3 | 3 |
| chats (groups) | 9 (4) | 9 (4) |
| messages | 150 | 150 |
| files | 4 (1,231,426 bytes) | 4 (1,231,426 bytes) |

Added (nullable, no backfill, no table rewrite):

- `messages.file_public_id TEXT`
- `messages.file_secure_url TEXT`
- `uploads.public_id TEXT`
- `uploads.resource_type TEXT`
- indexes: `idx_messages_file` (partial, files only), `idx_games_chat`, `idx_games_updated`

## Step 2 - existing attachments copied to Cloudinary

4 files, all JPEG. Originals left in place (`/uploads` disk copy and the Postgres `media/<name>` blob are untouched, `messages.file_url` unchanged).

| message | original bytes | cloud stored bytes | dimensions (orig / cloud) | mean abs pixel diff (0-255) | CDN status |
| --- | --- | --- | --- | --- | --- |
| 813 | 359,407 | 359,407 | 720x1612 / 720x1612 | 1.17 / 1.06 / 1.26 (R/G/B) | 200 |
| 821 | 359,407 | 359,407 | 720x1612 / 720x1612 | 1.17 / 1.06 / 1.26 | 200 |
| 849 | 292,399 | 292,399 | 720x1612 / 720x1612 | 0.90 / 0.84 / 0.96 | 200 |
| 895 | 220,213 | 220,213 | 1080x2388 / 1080x2388 | 0.45 / 0.43 / 0.39 | 200 |

Method: the CDN file and the original (fetched through the app's own `/uploads/<name>` route with an auth token) were decoded and compared pixel by pixel (PIL). Byte-for-byte sha256 does not match because Cloudinary strips metadata and re-encodes images on delivery; the stored byte count is identical to the original in all four, the pixel dimensions are identical, and the per-channel mean difference is under 1.3 out of 255.

## Step 3 - new uploads

- New uploads are sent to Cloudinary under `chatapp/<random>`; the local disk copy and the Postgres blob are still written as a fallback.
- Images over 10 MB are rejected before upload (Arabic message to the user). The multipart limit stays 25 MB.
- `/uploads/<name>` still runs the membership check first (401 without a session), then redirects to a signed Cloudinary URL with `f_auto,q_auto`.
- Verified live: upload returned `/uploads/my00lo4j-f9ae139bda6149b3.png`, fetch with a session returned 302 to a signed CDN URL, that URL returned 200 image/png, and the same fetch without a session returned 401.

## Free plan limits (cloudinary.com/pricing, fetched 2026-12-23)

- 25 monthly credits, 3 users / 1 account, no card.
- 1 credit = 1,000 transformations, or 1 GB managed storage, or 1 GB image bandwidth.
- The 2 GB-per-credit video bandwidth boost is paid plans only, so free-plan video delivery costs 1 GB per credit.
