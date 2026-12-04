# My Budget

A personal budgeting website: it imports TD statements, logs TD purchase alert emails on its own, and tracks goals and savings. It works on a computer and a phone, and both always show the same numbers.

## How it works and what's private

| Part | Where it lives | Who can see it |
|---|---|---|
| The screens: this code | GitHub Pages, at `https://burchjr76-max.github.io/budget/` | Anyone. It's only code, with **no money data**. |
| Your data: transactions, goals, income | A Google Sheet in your budget Google account | Only you |
| Reading TD alert emails | A script attached to that Google Sheet (`google/Code.gs`) | It can only *read* that account's email |

- **Password:** the app won't show or change anything until you enter your password. After 5 wrong tries, logins are blocked for 15 minutes.
- **Storage:** the password is stored only as a scrambled hash. Nothing about your money is ever saved on GitHub.

---

## Setup (one time, about 25 minutes, on your Mac)

### Step 1: Make a Google account for your budget

Go to **accounts.google.com/signup** and make a new Gmail, for example `yourname.budget@gmail.com`. Turn on **2-Step Verification** for it: myaccount.google.com → Security.

> **Tip:** if your browser is signed in to your personal Google account, do Steps 1–3 in a **private window** (Safari: File → New Private Window) so nothing ends up in the wrong account.

### Step 2: Make the Google Sheet and add the script

1. Signed in as the budget account, go to **sheets.new**. Name the sheet **My Budget**.
2. Click **Extensions → Apps Script**. Name the project **My Budget**.
3. Add **`Code.gs`**:
   - In another tab, open **this GitHub page → `google` folder → `Code.gs`**.
   - Click the **Copy raw file** button (two overlapping squares, top right of the code).
   - Back in Apps Script, click in `Code.gs`, press **Cmd+A**, then paste with **Cmd+V**, and save with **Cmd+S**.
4. Add **`appsscript.json`** (the script's settings):
   - In Apps Script, click the **gear ⚙ (Project Settings)** and tick **Show "appsscript.json" manifest file in editor**.
   - Go back to the **< > Editor** and click `appsscript.json`.
   - Replace everything in it with **`google/appsscript.json`** from this page, copied the same way. Press **Cmd+S**.

### Step 3: Give permission, get your setup code, and deploy

1. Click `Code.gs`. In the toolbar's function drop-down, choose **`setup`**, then click **▶ Run**.
2. Click **Review permissions** and choose the budget account.
3. You'll see **"Google hasn't verified this app"**. That's normal for an app you made yourself. Click **Advanced → Go to My Budget (unsafe) → Allow**.
4. The log at the bottom shows **"Your setup code is: XXXXXXXX"**. **Write it down.** You'll need it once in Step 5.
5. Click **Deploy → New deployment**. Click the gear ⚙ next to *Select type* and choose **Web app**.
6. Set **Execute as: Me** and **Who has access: Anyone**.
   "Anyone" is needed so the website can reach the sheet. Your password is still required for everything.
7. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

### Step 4: Connect the website to your sheet

1. On this GitHub page, click **`config.js`**, then the **pencil ✏ (Edit)** button.
2. Replace `PASTE-YOUR-WEB-APP-URL-HERE` with your Web app URL. Keep the quotes around it.
3. Click **Commit changes → Commit changes**.
4. Turn on the website:
   - Go to **Settings** (top of this GitHub page) → **Pages**.
   - Under *Source*, choose **Deploy from a branch**. Under *Branch*, choose **main** and **/ (root)**, then click **Save**.
5. Wait about 2 minutes. Your website is at **https://burchjr76-max.github.io/budget/**.

### Step 5: Open it on your Mac

1. Go to **https://burchjr76-max.github.io/budget/**.
2. Type the **setup code** from Step 3, then choose your **app password** (10 or more characters).
3. Bookmark the page.

### Step 6: Add it to your phone

1. On your phone, open the same address and log in with your password.
2. Add it to your home screen:
   - **iPhone (Safari):** tap **Share → Add to Home Screen**.
   - **Android (Chrome):** tap **⋮ → Add to Home screen**.

### Step 7: Fill in your budget

Use the tabs, in this order:
1. **Income**
2. **Import CSV:** from TD EasyWeb, choose *Download → Spreadsheet (.csv)*.
3. **Transactions:** fix any categories.
4. **Categories & goals**
5. **Savings**
6. **Gmail alerts:**
   - In TD's alert settings, send purchase alerts to the budget Gmail address.
   - Then tick **Check automatically**, tap **Save**, and tap **Check now**.

---

## Updates

- **Screen changes** (`index.html`, `app.js`, `style.css`): once they're on GitHub, the website updates by itself within a couple of minutes.
- **Changes to `google/Code.gs`:**
  1. Copy the new file into Apps Script and save.
  2. Click **Deploy → Manage deployments → ✏ pencil**.
  3. Set *Version* to **New version** and click **Deploy**.

  This keeps the same Web app URL, so `config.js` doesn't need changing.

## Backups

Open the **My Budget** Google Sheet and choose **File → Download → Microsoft Excel**. Make changes in the app, not by editing the sheet's tabs.

## If something goes wrong

| Problem | Fix |
|---|---|
| "This app isn't connected to your Google sheet yet" | Do Step 4: paste the Web app URL into `config.js`. |
| "Can't reach your Google sheet" | Check the URL in `config.js`. It must end in `/exec`. |
| "Google sent back something unexpected" | In Apps Script, check the deployment is a **Web app** with access **Anyone**. |
| Forgot your password | In Apps Script, run **`forgotPassword`**, then run **`setup`** for a new setup code. Your data isn't touched. |
| Lost your phone | On your Mac: **Settings → Log out everywhere**, then change your password. |
| "Gmail service isn't turned on" | Step 2.4 wasn't finished. Replace `appsscript.json`, run `setup`, and deploy a new version. |
| A TD alert wasn't read right | On the Gmail alerts page, open **Recent emails → show text** and send it to me (hide your card number). |

## Files

| File | What it is |
|---|---|
| `index.html`, `app.js`, `style.css` | The website's screens |
| `config.js` | The address of your Google script |
| `google/Code.gs`, `google/appsscript.json` | The part that runs in your Google account |
