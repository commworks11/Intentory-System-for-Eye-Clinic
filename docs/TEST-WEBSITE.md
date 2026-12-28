# Free test website

A temporary website for trying the app on phones and iPads before the clinic has paid hosting. [Render](https://render.com) runs the app and [Supabase](https://supabase.com) holds the database and staff sign-in, both on free plans.

**Use made-up data only.** This website is not approved for real patients, staff or sales. See the [pilot checklist](PILOT.md) for what real use needs.

[render.yaml](../render.yaml) describes the two Render services: the screens at `iloilo-optical-test` and the server at `iloilo-optical-test-api`.

## 1. Create the Supabase project

1. Create a **new** project on the free plan in the Singapore region. Do not reuse a project that holds anything else. Save its database password in a password manager.
2. Under **Authentication → Users**, choose **Add user → Create new user** three times: owner, counter staff and optometrist. Use three different email addresses, set strong passwords, and tick **Auto Confirm User**.
3. In the Authentication sign-in settings, turn off new user signups. Strangers could not open the app either way, but this keeps the request list empty.
4. In the database settings, find **SSL Configuration** and download the certificate.
5. Choose **Connect → Session pooler** and copy the connection string. Leave `[YOUR-PASSWORD]` as it is.

## 2. Load the made-up data

Run these on a computer that already [runs the app](RUNNING.md).

```powershell
npm run db:local:start
```
```powershell
npm run test-website:prepare
```
```powershell
npm run test-website:load
```

`prepare` builds fresh sample data ending today. `load` asks for the connection string, the certificate's path, the three emails and, last, the database password. It creates the tables with [supabase-bootstrap.sql](../db/supabase-bootstrap.sql), adds the data and links the three accounts. It is safe to run again if it stops partway.

The values for Render are then in `.local/test-website/render-values.txt`. Git ignores that folder. Do not share the file or paste it into a chat.

## 3. Create the Render services

1. Sign in to Render with GitHub and give it access to the clinic repository only.
2. Choose **New → Blueprint**, pick the repository and the branch that has `render.yaml`.
3. Paste `DATABASE_URL`, `DATA_ENCRYPTION_KEYS` and `SUPABASE_URL` from `render-values.txt`. For `SUPABASE_PUBLISHABLE_KEY`, use the key that starts with `sb_publishable_` from the Supabase API key settings. Never use the secret key here.
4. Open `iloilo-optical-test-api`, then **Environment → Secret Files**. Add a file named `supabase-ca.crt`, paste the certificate's contents, then save and deploy.
5. Compare both web addresses with `render.yaml`. If Render added a suffix, correct `WEB_ORIGIN` on the server and `VITE_API_ORIGIN` on the screens, then redeploy both.

Open `https://iloilo-optical-test-api.onrender.com/api/health/ready`. It should say `ready`.

## 4. Add it to an iPad

Open `https://iloilo-optical-test.onrender.com` in Safari, then **Share → Add to Home Screen**. Sign in with one of the three test accounts.

## What to expect

| What you see | Why |
| --- | --- |
| The first sign-in takes about a minute or asks you to retry | Render's free server sleeps after 15 minutes without use |
| Nothing loads after about a week away | Supabase pauses unused free projects. Resume it from the Supabase dashboard |
| You are asked to sign in again after an hour | That is how long a Supabase session lasts by default |

If `/api/health/ready` says `unavailable`, check `DATABASE_URL` and the certificate in Render, and that the Supabase project is not paused.

Changes pushed to the connected branch go live by themselves. A change with a new file in `db/migrations` also needs the [migration steps](SUPABASE.md#keep-the-file-in-sync).

## Remove it

Delete both services and the Blueprint in Render, delete the Supabase project, then delete `.local/test-website`. The clinic repository and your local data are not affected.
