# Deploying PrepBoard (free tiers)

```
 Student's browser ──► Vercel (the website)  ── /api/* forwarded ──► Render (the server) ──► MongoDB Atlas (the data)
                                                                          └─► Gmail (sends the verification codes)
```

The browser only ever talks to the website's own address. Vercel forwards `/api/...` to the server, so the
login cookies belong to the website itself (first-party, `SameSite=Lax`), and no CORS or third-party cookie
problems exist.

Do the parts **in order**. Each part ends with a check so you know it worked before moving on.

---

## Part A: the sender Gmail account

1. Create a new Google account for PrepBoard (for example `prepboard.rvce@gmail.com`).
2. Open https://myaccount.google.com/security and turn on **2-Step Verification** (it asks for a phone number).
3. Open https://myaccount.google.com/apppasswords (this page only appears after step 2). Name it `PrepBoard`
   and press **Create**. Google shows a 16-letter code. Copy it and **remove the spaces**. This is `SMTP_PASS`.
   It is shown once. Never use the normal Gmail password.

Check: you have the Gmail address and a 16-letter code saved somewhere private (not in the project folder).

## Part B: MongoDB Atlas (the database)

1. Atlas → your project → **Database Access** → **Add New Database User**.
   - Username `prepboard_app`, authentication **Password**, press **Autogenerate Secure Password** and **Copy** it.
   - Under *Database User Privileges* choose **Specific Privileges** → role `readWrite`, database `prepboard`.
   - Add User.
2. **Network Access** → **Add IP Address** → **Allow Access From Anywhere** (`0.0.0.0/0`) → Confirm.
   Render's free servers have no fixed address, so a fixed allow-list is not possible. The protection is the
   long random password and the encrypted connection.
3. **Database** → your cluster → **Connect** → **Drivers** → copy the connection string. It looks like
   `mongodb+srv://prepboard_app:<password>@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority`
4. Edit it into your `MONGO_URI`: replace `<password>` with the real password, and put `/prepboard` right
   before the `?`:
   `mongodb+srv://prepboard_app:THE-PASSWORD@cluster0.abcde.mongodb.net/prepboard?retryWrites=true&w=majority`
   If the password contains characters like `@ : / ? # %`, ask Atlas for a new password with only letters
   and numbers instead (simplest).

Check: you have one line starting with `mongodb+srv://` that contains `/prepboard?`.
(The posts you made with `dev:local` live on your laptop only. The live site starts empty.)

## Part C: put the code on GitHub

In PowerShell:
```powershell
cd $HOME\Downloads\prepboard-step4\prepboard
git --version
git init -b main
git add .
git ls-files | Select-String "\.env"
```
The last command must list **only** `server/.env.example` and `client/.env.example`. If it lists `server/.env`,
stop and tell me. Then:
```powershell
git commit -m "PrepBoard"
git remote add origin https://github.com/YOUR-GITHUB-NAME/prepboard.git
git push -u origin main
```
(First create an empty **private** repository named `prepboard` on github.com: no README, no .gitignore.)

Check: the repository page shows the `client`, `server`, `render.yaml` files, and the green tick of the CI
checks appears after a minute or two.

## Part D: Render (the server)

1. https://render.com → sign in with GitHub.
2. **New +** → **Blueprint** → pick the `prepboard` repository → Render reads `render.yaml`.
3. It asks for the values marked secret. Fill in:

| Name | Value |
|---|---|
| `MONGO_URI` | the line from Part B |
| `CLIENT_ORIGIN` | `https://prepboard.vercel.app` for now (corrected in Part F if Vercel gives a different address) |
| `ADMIN_EMAILS` | your college email |
| `MODERATOR_EMAILS` | the SPC's and the placement coordinator's college emails, separated by commas (leave empty for now if unsure) |
| `SMTP_USER` | the sender Gmail address |
| `SMTP_PASS` | the 16-letter App Password from Part A |
| `MAIL_FROM` | `PrepBoard <the sender Gmail address>` |

4. **Apply**. The first build takes a few minutes.
5. Copy the server's address from the top of the service page (like `https://prepboard-api-xxxx.onrender.com`).

Check (in PowerShell, with your address):
```powershell
curl.exe https://prepboard-api-xxxx.onrender.com/api/ready
```
It must answer `{"status":"ready","db":"up"}`. The first call after a quiet period can take about a minute.

## Part E: Vercel (the website)

1. Put the server address into `client/vercel.json` (replace the placeholder, keep everything else):
```powershell
cd $HOME\Downloads\prepboard-step4\prepboard
(Get-Content .\client\vercel.json -Raw).Replace("REPLACE-WITH-YOUR-RENDER-ADDRESS.onrender.com","prepboard-api-xxxx.onrender.com") | Set-Content .\client\vercel.json
git add .; git commit -m "Point the website at the server"; git push
```
2. https://vercel.com → sign in with GitHub → **Add New… → Project** → import `prepboard`.
   - **Root Directory**: `client` (press Edit and choose it).
   - Framework Preset: Vite (detected). Build command `npm run build`, output `dist`.
3. **Deploy**. Copy the website address (like `https://prepboard.vercel.app`).

Check: open the website address. The login page appears. In PowerShell:
```powershell
curl.exe https://YOUR-SITE.vercel.app/api/ready
```
It must show the same `ready` answer: the website is forwarding to the server.

## Part F: tie the two together

1. Render → the service → **Environment** → set `CLIENT_ORIGIN` to the exact website address (no trailing `/`) → Save (it restarts).
2. **Confirm the proxy count.** In PowerShell:
```powershell
curl.exe https://YOUR-SITE.vercel.app/api/ip-check
```
The `ip` shown must be **your own public address** (compare with https://api.ipify.org). If it is a different
address (a Vercel or Render address), change `TRUST_PROXY_HOPS` on Render (try `3`, or `1`), wait for the
restart, and ask again until `ip` is yours. This matters because the rate limits count per address.
3. Then set `EXPOSE_IP_CHECK` to `false` on Render and save.

## Part G: first real use

1. Open the website, sign up with your college email: the code arrives by email from the sender Gmail
   (check spam the first time). Verify, log in.
2. Because your email is in `ADMIN_EMAILS`, you become admin: the **Moderation** link appears.
3. Write a post, ask a question, check the bell, report something from a second account.

## Keeping the free server awake (optional but recommended)

Render's free server goes to sleep after 15 minutes without visits; the next visitor waits about a minute.
A free pinger prevents it: https://uptimerobot.com → **Add New Monitor** → HTTP(s) →
URL `https://prepboard-api-xxxx.onrender.com/api/health` → interval 10 minutes. (One always-on free service
fits inside Render's monthly free hours.)

## Changing something later

Push to GitHub: Render and Vercel redeploy by themselves. Secrets live only in Render's **Environment** page;
never in the repository.

## If something is wrong

| What you see | Likely cause |
|---|---|
| Render build fails | open the build log; send me the last 20 lines |
| Render says "Invalid environment configuration" | a secret is missing or mistyped in **Environment** (the log names it) |
| `/api/ready` says `db: down` | the Atlas password/connection line is wrong, or `0.0.0.0/0` is not Active yet |
| Website shows "Can't reach PrepBoard" | the server is asleep (wait a minute and press Try again) or `vercel.json` has the wrong server address |
| Sign-up says it could not send the code | `SMTP_USER`/`SMTP_PASS` wrong, or 2-Step Verification is off on the Gmail account |
| Everyone gets "too many requests" | `TRUST_PROXY_HOPS` is wrong (Part F step 2) |
