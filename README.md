# Left Or Right

A simple, mobile-first school-submission voting website.

## Features
- Facebook-inspired blue-and-white responsive interface
- Admin password login
- Admin image upload (JPG, PNG, WEBP; maximum 6 MB)
- Publish, hide, and delete submissions
- Random pairwise voting and ELO-style ratings
- Top-picks leaderboard
- SQLite storage and local uploaded-image storage

## Responsible use
This project is for school artwork, clubs, projects, posters, events, and other school-related submissions. It is not for ranking students or judging anyone's appearance. Only upload images when you have the rights to publish them and explicit permission from anyone identifiable in the image, including guardian permission where required. Do not upload scraped or private student photos.

## Run locally
Requires Node.js 22.5 or newer.

1. Copy `.env.example` to `.env`.
2. Set a strong, unique `ADMIN_PASSWORD`.
3. Set `ADMIN_SESSION_SECRET` to a random secret of at least 32 characters.
4. Run `npm start`.
5. Open `http://localhost:3000`.

No third-party Node packages are required.

## Deploy
Connect this repository to Railway or another Node.js host that supports Node.js 22.5+, environment variables, HTTPS, and persistent writable storage.

Set:
- `ADMIN_PASSWORD`: strong unique password
- `ADMIN_SESSION_SECRET`: long random secret (at least 32 characters)
- `NODE_ENV`: `production`
- `PERSIST_DIR`: persistent volume mount path (for example `/app/persistent`)

Mount a persistent volume at the same `PERSIST_DIR` path. The app stores SQLite data in `data/` and uploaded images in `uploads/`.

Never commit `.env`, passwords, session secrets, real student photos, or database files to this public repository.

## Limitations
Admin access uses one shared password. Vote uniqueness is cookie-based and is not strong identity verification. This is a starter project, not a security audit; moderate uploads and back up persistent data regularly.
