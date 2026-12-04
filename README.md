# My Budget

A personal budgeting website. It imports TD statements, tracks goals and savings, and shows where your money goes.

**Open it:** https://burchjr76-max.github.io/budget/

## Two ways to use it

| | **Without Google** (start here) | **With Google** (optional, later) |
|---|---|---|
| Setup | None. Open the website and choose a password. | About 25 minutes, one time ([steps below](#connect-google-later)) |
| Where your data is saved | In your browser, locked with your password | In a Google Sheet in your own Google account, behind your password |
| TD purchase alert emails | Not read. Import statements or type purchases in. | Logged automatically every few minutes |
| Computer + phone | Each keeps its own copy. Move data with a backup file. | Always the same budget on every device |

This GitHub page holds **only the app's code**, never your money data.

## Using it without Google

1. Open **https://burchjr76-max.github.io/budget/** and choose a password (10 or more characters). **Write it down.** It can't be recovered.
2. Use the tabs in this order:
   1. **Income**
   2. **Import CSV:** in TD EasyWeb, choose *Download → Spreadsheet (.csv)*.
   3. **Transactions:** fix categories.
   4. **Categories & goals**
   5. **Savings**
3. **Scan** receipts, pay stubs and statements:
   - Open the **Scan** tab and take a photo, or choose a photo or PDF.
   - The app reads it on your device and fills in the numbers. You check them and save.
   - QuickBooks Workforce pay stubs and TD statements (chequing/debit and Visa) read best as downloaded PDFs. A statement shows a list of its transactions to check, then imports them all.
   - If the same purchase or paycheque later appears in a TD statement you import, the two are matched, so it isn't counted twice.
4. **Back up often:** go to **Settings → Download a backup**. The app reminds you after 2 weeks.

**Important:**
- If you clear your browser's history or website data, the budget saved in that browser is deleted. Keep a recent backup.
- On a Mac, **use Chrome**, or in Safari choose **File → Add to Dock**. Plain Safari tabs erase a website's saved data after 7 days of not visiting it.

**Moving to your phone:**
1. On the computer: **Settings → Download a backup**.
2. Send the file to your phone (AirDrop, or email it to yourself).
3. On the phone, open the website and choose **Restore from a backup**. Enter the password you had when you made the backup.
4. Add the site to your home screen:
   - **iPhone (Safari):** tap **Share → Add to Home Screen**.
   - **Android (Chrome):** tap **⋮ → Add to Home screen**.

The two copies don't sync. Use one device as your main one, or connect Google.

---

## Connect Google later

Doing this gives you automatic TD alert emails and the same budget on every device. **Your data comes with you** (see Step 6 at the end).

### Steps

#### Step 1: Make a Google account for your budget

Go to **accounts.google.com/signup** and make a new Gmail, for example `yourname.budget@gmail.com`. Turn on **2-Step Verification** for it: myaccount.google.com → Security.

> **Tip:** if your browser is signed in to your personal Google account, do Steps 1–3 in a **private window** (Safari: File → New Private Window) so nothing ends up in the wrong account.

#### Step 2: Make the Google Sheet and add the script

1. Signed in as the budget account, go to **sheets.new**. Name the sheet **My Budget**.
2. Click **Extensions → Apps Script**. Name the project **My Budget**.
3. Add the code to **`Code.gs`** (the file Apps Script already shows):
   - In another tab, open **this GitHub page → `google` folder → `Code.js`**.
   - Click the **Copy raw file** button (two overlapping squares, top right of the code).
   - Back in Apps Script, click in `Code.gs`, press **Cmd+A**, then paste with **Cmd+V**, and save with **Cmd+S**.
4. Add **`appsscript.json`** (the script's settings):
   - In Apps Script, click the **gear ⚙ (Project Settings)** and tick **Show "appsscript.json" manifest file in editor**.
   - Go back to the **< > Editor** and click `appsscript.json`.
   - Replace everything in it with **`google/appsscript.json`** from this page, copied the same way. Press **Cmd+S**.

#### Step 3: Give permission, get your setup code, and deploy

1. Click `Code.gs`. In the toolbar's function drop-down, choose **`setup`**, then click **▶ Run**.
2. Click **Review permissions** and choose the budget account.
3. You'll see **"Google hasn't verified this app"**. That's normal for an app you made yourself. Click **Advanced → Go to My Budget (unsafe) → Allow**.
4. The log at the bottom shows **"Your setup code is: XXXXXXXX"**. **Write it down.** You'll need it once in Step 5.
5. Click **Deploy → New deployment**. Click the gear ⚙ next to *Select type* and choose **Web app**.
6. Set **Execute as: Me** and **Who has access: Anyone**.
   "Anyone" is needed so the website can reach the sheet. Your password is still required for everything.
7. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

#### Step 4: Connect the website to your sheet

1. On this GitHub page, click **`config.js`**, then the **pencil ✏ (Edit)** button.
2. Replace `PASTE-YOUR-WEB-APP-URL-HERE` with your Web app URL. Keep the quotes around it.
3. Click **Commit changes → Commit changes**.
4. If you haven't already, turn on the website:
   - Go to **Settings** (top of this GitHub page) → **Pages**.
   - Under *Source*, choose **Deploy from a branch**. Under *Branch*, choose **main** and **/ (root)**, then click **Save**.
5. Wait about 2 minutes. Your website is at **https://burchjr76-max.github.io/budget/**.

#### Step 5: Open it and choose your Google password

1. Reload **https://burchjr76-max.github.io/budget/**.
2. Type the **setup code** from Step 3, then choose your password.
3. Log in with that password on your phone too.

#### Step 6: Bring your data along

On the computer where you used the app without Google:
1. Go to **Settings → Bring in data saved in this browser**.
2. Enter your old password.

Or use **Settings → Restore from a backup file**. Either way, **this replaces what's in the sheet**.

#### Step 7: Gmail alerts

1. In TD's alert settings (TD app or EasyWeb → **Profile → Alerts**), turn on purchase alerts and send them to the budget Gmail address.
2. In My Budget, open **Gmail alerts**, tick **Check automatically**, tap **Save**, then tap **Check now**.

---

## Updates

- **Screen changes** (`index.html`, `app.js`, `style.css`): once they're on GitHub, the website updates by itself within a couple of minutes.
- **Changes to `google/Code.js`** (Google only):
  1. Copy the new file into `Code.gs` in Apps Script and save.
  2. Click **Deploy → Manage deployments → ✏ pencil**.
  3. Set *Version* to **New version** and click **Deploy**.

  This keeps the same Web app URL, so `config.js` doesn't need changing.

## Backups

Open the **My Budget** Google Sheet and choose **File → Download → Microsoft Excel**. Make changes in the app, not by editing the sheet's tabs.

## If something goes wrong

| Problem | Fix |
|---|---|
| Forgot your password (without Google) | It can't be recovered. Restore your latest backup with the password you had when you made it. |
| "Can't reach your Google sheet" | Check the URL in `config.js`. It must end in `/exec`. |
| "Google sent back something unexpected" | In Apps Script, check the deployment is a **Web app** with access **Anyone**. |
| Forgot your password (with Google) | In Apps Script, run **`forgotPassword`**, then run **`setup`** for a new setup code. Your data isn't touched. |
| Lost your phone | On your Mac: **Settings → Log out everywhere**, then change your password. |
| "Gmail service isn't turned on" | Step 2.4 wasn't finished. Replace `appsscript.json`, run `setup`, and deploy a new version. |
| A TD alert wasn't read right | On the Gmail alerts page, open **Recent emails → show text** and send it to me (hide your card number). |

## Files

| File | What it is |
|---|---|
| `index.html`, `app.js`, `style.css` | The website's screens |
| `config.js` | Empty means "no Google". With Google, it holds your script's address. |
| `scan.js`, `vendor/` | Reads photos and PDFs on your device ([Tesseract](https://github.com/naptha/tesseract.js) and [PDF.js](https://mozilla.github.io/pdf.js/), both free and open source) |
| `local.js`, `local-worker.js` | Keep your budget in the browser (no Google), encrypted with your password |
| `google/Code.js`, `google/appsscript.json` | The budget's logic. The browser uses it without Google; with Google, it runs in your Google account |
