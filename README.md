# Left Or Right

A mobile-first school-submission voting website with a blue-and-white interface.

## Features

- Admin password login
- Admin image upload, publish, hide, and delete
- Pairwise voting and ELO-style ratings
- Top-picks leaderboard
- Responsive design for phones
- Cloudflare Workers + D1 deployment option
- Original Node.js server retained for local development

## Responsible use

This project is for school artwork, clubs, projects, posters, events, and other school-related submissions. It is not for ranking students or judging anyone's appearance. Only upload images when you have the rights to publish them and explicit permission from anyone identifiable in the image, including guardian permission where required. Do not upload scraped or private student photos.

## Free Cloudflare deployment

The Cloudflare version uses a Workers Free plan Worker and one D1 database. Pictures are stored as database BLOBs, so no separate image-storage service or paid storage account is required.

The Cloudflare version has conservative storage limits to stay below D1's Free plan limits:
- Maximum image size: 1.4 MB each
- Maximum total picture storage: 400 MiB
- The Free D1 database limit is 500 MB; keep other data in this database small
- Free-plan requests and database quotas can pause requests after their daily limits are reached

### Set up from an Android phone

1. Create or sign in to a Cloudflare account at https://dash.cloudflare.com/.
2. Open **Workers & Pages** and choose **Create application**.
3. Choose **Import a repository** / **Connect to Git**, then connect GitHub and select \`kdrryan/LeftorRight\` on the \`main\` branch.
4. Use the repository's \`wrangler.jsonc\` configuration and deploy the Worker. Its D1 binding is named \`DB\`; Wrangler can automatically provision the database when deploying from the dashboard.
5. In the Worker, open **Settings / Bindings** and confirm a D1 database binding named \`DB\` is attached. If it was not created automatically, add a D1 database binding with variable name \`DB\`.
6. Open **Settings / Variables and Secrets**. Add these as **Secrets**, not public variables:
   - \`ADMIN_PASSWORD\`: choose a new, unique admin password. Do not reuse a password shared in chat.
   - \`ADMIN_SESSION_SECRET\`: a random secret of at least 32 characters.
7. Save the settings and redeploy the Worker. Open its \`workers.dev\` address.

The Worker creates its database tables automatically the first time it receives an API request. No command line or SQL editor is required.

### Free-plan cost guardrails

Stay on **Workers Free**. Do not choose a Paid plan or enable paid add-ons. The app limits total stored pictures to 400 MiB and each picture to 1.4 MB. Cloudflare Free can reject requests once the daily Free usage limits are reached instead of requiring an upgrade. Do not upgrade if the site reaches a Free limit; the site can pause until the quota resets.

## Run locally

Requires Node.js 22.5 or newer.

1. Copy \`.env.example\` to \`.env\`.
2. Set \`ADMIN_PASSWORD\` and a unique \`ADMIN_SESSION_SECRET\` of at least 32 characters.
3. Run \`npm start\`.
4. Open \`http://localhost:3000\`.

## Security notes

Admin access uses one shared password. Voter uniqueness is cookie-based and is not strong identity verification. This starter project has not had an independent security audit. Do not commit passwords, session secrets, private photographs, or database files to this public repository.
