# Deployment

## Container

```bash
docker build -t lastmile .
docker run -d --name lastmile -p 3000:3000 -v lastmile-data:/data \
  -e LM_SECRET="$(openssl rand -hex 32)" -e LM_PUBLIC_URL=https://lastmile.example.pk lastmile
```

- The database and uploaded files live in the `/data` volume. Back it up.
- On first start with an empty database the platform seeds demo data. For a real installation, start from a backup or seed and then remove the demo accounts; create admins with `node scripts/lm-admin.mjs create-user`.
- The container health check calls `/health`.

## Without a container

Node.js 20 or newer:

```bash
npm ci && npx vite build
LM_SECRET=... PORT=3000 node server/index.js
```

Run it under a process manager (systemd, pm2) that restarts it on failure. Only one process may run against a database file: the scheduler would otherwise run jobs twice.

## Backups

```bash
LM_DB=/data/lastmile.db node scripts/lm-admin.mjs backup /backups/lastmile-$(date +%F).db
```

The backup is consistent while the server runs. Keep 30 daily copies. Uploaded files are in the `files/` folder next to the database; copy it too.

## Health checks

| Check | How |
| --- | --- |
| Process up | `GET /health` |
| Backlogs and job failures | Settings → System health, or `GET /api/admin/health` |

## Upgrades

1. Back up.
2. Deploy the new version. Migrations in `server/migrations/` run at start-up, in file-name order, each in a transaction.
3. Check Settings → System health and the job log.

## Security settings to change

- `LM_SECRET`: a long random value; changing it signs everyone out.
- Put the platform behind HTTPS (a reverse proxy). The app trusts `X-Forwarded-For` from the loopback address only.
- Remove the demo accounts if the database was seeded.
